"""Execute the real release shell with fake Docker/HTTP boundaries, never a real DB."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[1] / 'infra/deploy-release.sh'
SHA = 'a' * 40


class RollbackTests(unittest.TestCase):
    def scenario(self, failure):
        with tempfile.TemporaryDirectory(prefix='seat-release-') as temporary:
            root = Path(temporary)
            release = root / 'releases' / (SHA + '-20-1')
            release.mkdir(parents=True)
            binary = root / 'bin'
            binary.mkdir()
            (root / '.env').write_text('DB_PASSWORD=fixture\n')
            script = SOURCE.read_text().replace('/home/ec2-user/change-seats', str(root))
            # BSD mv has no -T; keep production's atomic GNU mv in the real script.
            script = script.replace('mv -Tf ', 'mv -f ')
            (release / 'deploy-release.sh').write_text(script)
            (release / 'check-http.sh').write_text('''#!/bin/bash
if [ "$FAILURE" = health ] && [ ! -e "$MOCK_ROOT/http-failed" ]; then
  touch "$MOCK_ROOT/http-failed"
  exit 1
fi
''')
            programs = {
                'timeout': '#!/bin/bash\nshift\nexec "$@"\n',
                'uname': '#!/bin/bash\necho aarch64\n',
                'flock': '#!/bin/bash\nexit 0\n',
                'df': '#!/bin/bash\nprintf "Avail\\n4194304\\n"\n',
                'docker': '''#!/bin/bash
printf '%s|%s\n' "${SEAT_IMAGE:-}" "$*" >> "$MOCK_ROOT/docker.log"
case "$*" in
  'inspect seat-app-db-1'*) echo healthy ;;
  'inspect seat-app-app-1'*) echo sha256:previous ;;
  'image inspect change-seats:'*Architecture*) echo arm64 ;;
  'image inspect change-seats:'*revision*) printf '%s\n' "$MOCK_SHA" ;;
  'exec seat-app-db-1 pg_dump'*)
    if [ "$FAILURE" = backup ]; then exit 1; fi
    echo 'mock database snapshot' ;;
esac
''',
            }
            for name, content in programs.items():
                path = binary / name
                path.write_text(content)
                path.chmod(0o755)
            env = dict(os.environ, PATH=str(binary) + os.pathsep + os.environ['PATH'],
                       MOCK_ROOT=str(root), MOCK_SHA=SHA, FAILURE=failure)
            result = subprocess.run(['bash', 'deploy-release.sh', SHA], cwd=release,
                                    env=env, text=True, capture_output=True)
            log = (root / 'docker.log').read_text()
            current = (root / 'current').is_symlink()
            return result, log, current

    def test_health_failure_restores_previous_image_and_reports_failure(self):
        result, log, current = self.scenario('health')
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('restoring the previous application image', result.stderr)
        updates = [line for line in log.splitlines() if ' up -d ' in line]
        self.assertEqual(len(updates), 2, log)
        self.assertTrue(updates[0].startswith('change-seats:' + SHA + '|'))
        self.assertTrue(updates[1].startswith('sha256:previous|'))
        self.assertFalse(current)

    def test_backup_failure_never_replaces_running_application(self):
        result, log, current = self.scenario('backup')
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn(' up -d ', log)
        self.assertFalse(current)

    def test_success_updates_only_application_and_current(self):
        result, log, current = self.scenario('none')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(current)
        updates = [line for line in log.splitlines() if ' up -d ' in line]
        self.assertEqual(len(updates), 1, log)
        self.assertTrue(updates[0].endswith('up -d --no-deps --no-build --pull never app'))
        self.assertNotIn(' down', log)
        self.assertNotIn('--remove-orphans', log)


if __name__ == '__main__':
    unittest.main()
