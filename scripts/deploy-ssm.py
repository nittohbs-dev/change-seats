"""Deploy the current run's verified artifact without sending a GitHub token to EC2."""
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

INSTANCE = 'i-0c161373b9f5a8fb3'
ROOT = '/home/ec2-user/change-seats/releases'
FILES = ['image.tar.gz', 'compose.production.yml', 'deploy-release.sh', 'check-http.sh']
FAILURES = {'Failed', 'Cancelled', 'TimedOut'}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def github(path, redirect=False):
    request = Request('https://api.github.com/' + path, headers={
        'Authorization': 'Bearer ' + os.environ['GH_TOKEN'],
        'Accept': 'application/vnd.github+json',
    })
    try:
        with build_opener(NoRedirect).open(request, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        if redirect and error.code == 302:
            location = error.headers['Location']
            if not location.startswith('https://'):
                raise ValueError('Artifact redirect must use HTTPS') from None
            print('::add-mask::' + location, flush=True)
            return location
        raise RuntimeError(f'GitHub API returned {error.code}') from None


def validate_artifact(artifact, sha, run_id, artifact_id, digest):
    if (artifact['id'] != int(artifact_id) or artifact.get('expired')
            or artifact.get('digest') != 'sha256:' + digest
            or artifact['workflow_run']['id'] != int(run_id)
            or artifact['workflow_run']['head_sha'] != sha
            or artifact['workflow_run']['head_branch'] != 'main'):
        raise ValueError('Artifact does not match the verified main workflow run')


def aws(*args):
    result = subprocess.run(['aws', 'ssm', *args, '--region', 'ap-northeast-1',
                             '--output', 'json', '--no-cli-pager'],
                            capture_output=True, text=True, timeout=60)
    if result.returncode:
        # Avoid echoing command parameters (they contain a short-lived download URL).
        raise RuntimeError('SSM API failed: ' + result.stderr[:500])
    return json.loads(result.stdout)


def wait(command_id, timeout=1080):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            result = aws('get-command-invocation', '--instance-id', INSTANCE,
                         '--command-id', command_id)
        except RuntimeError as error:
            if 'InvocationDoesNotExist' not in str(error):
                raise
        else:
            status = result['Status']
            if status == 'Success' or status in FAILURES:
                print(result.get('StandardOutputContent', ''), flush=True)
                print(result.get('StandardErrorContent', ''), flush=True)
                if status != 'Success':
                    raise RuntimeError(f'SSM command {command_id}: {status}')
                return
        time.sleep(5)
    raise TimeoutError(f'SSM command {command_id} may still be running; inspect before retrying')


def commands(url, digest, sha, run_id, attempt):
    if not re.fullmatch(r'[0-9a-f]{40}', sha) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise ValueError('Invalid commit or digest')
    if not run_id.isdigit() or not attempt.isdigit():
        raise ValueError('Invalid workflow run or attempt')
    directory = f'{ROOT}/{sha}-{run_id}-{attempt}'
    # Extract only the expected filenames, never arbitrary paths from a ZIP.
    extract = ('import zipfile; z=zipfile.ZipFile("artifact.zip"); '
               f'assert sorted(z.namelist()) == sorted({FILES!r}); '
               f'[z.extract(name, ".") for name in {FILES!r}]')
    return [
        'set -eu', 'umask 077',
        f'test ! -e {directory}', f'mkdir -p {directory}', f'cd {directory}',
        # Download immediately; GitHub artifact redirects expire in one minute.
        f'curl -fsSL --connect-timeout 10 --max-time 180 -o artifact.zip {shlex.quote(url)}',
        f'printf "%s\\n" "{digest}  artifact.zip" | sha256sum -c -',
        'python3 -c ' + shlex.quote(extract),
        f'bash deploy-release.sh {sha}',
    ]


def deploy():
    if os.environ.get('GITHUB_REF') != 'refs/heads/main' or os.environ.get('GITHUB_EVENT_NAME') not in {'push', 'workflow_dispatch'}:
        raise ValueError('Production deployment requires a main push or manual main run')
    repo = os.environ['GITHUB_REPOSITORY']
    sha = os.environ['GITHUB_SHA']
    run_id = os.environ['GITHUB_RUN_ID']
    artifact_id = os.environ['ARTIFACT_ID']
    digest = os.environ['ARTIFACT_DIGEST'].removeprefix('sha256:')
    artifact = github(f'repos/{repo}/actions/artifacts/{artifact_id}')
    validate_artifact(artifact, sha, run_id, artifact_id, digest)
    # This happens inside the production concurrency lock, immediately before SSM.
    if github(f'repos/{repo}/git/ref/heads/main')['object']['sha'] != sha:
        raise ValueError('Refusing to deploy an outdated main commit')
    url = github(f'repos/{repo}/actions/artifacts/{artifact_id}/zip', redirect=True)
    payload = commands(url, digest, sha, run_id, os.environ['GITHUB_RUN_ATTEMPT'])
    with tempfile.TemporaryDirectory() as directory:
        parameters = Path(directory) / 'parameters.json'
        parameters.write_text(json.dumps({'commands': payload, 'executionTimeout': ['900']}))
        result = aws('send-command', '--instance-ids', INSTANCE,
                     '--document-name', 'AWS-RunShellScript', '--timeout-seconds', '30',
                     '--comment', f'Virtual office {sha}', '--parameters', f'file://{parameters}')
    command_id = result['Command']['CommandId']
    print(f'SSM deployment command: {command_id}', flush=True)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            summary.write(f'- Commit: `{sha}`\n- SSM command: `{command_id}`\n')
    wait(command_id)


if __name__ == '__main__':
    deploy()
