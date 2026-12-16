import copy
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('deploy', Path(__file__).resolve().parents[1] / 'scripts/deploy-ssm.py')
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
SHA = 'a' * 40
DIGEST = 'b' * 64


class DeploymentTests(unittest.TestCase):
    def test_artifact_must_belong_to_tested_main_run(self):
        artifact = {'id': 10, 'expired': False, 'digest': 'sha256:' + DIGEST,
                    'workflow_run': {'id': 20, 'head_sha': SHA, 'head_branch': 'main'}}
        deploy.validate_artifact(artifact, SHA, '20', '10', DIGEST)
        for field, value in [('expired', True), ('digest', 'sha256:' + 'c' * 64), ('id', 11)]:
            changed = copy.deepcopy(artifact)
            changed[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                deploy.validate_artifact(changed, SHA, '20', '10', DIGEST)
        for field, value in [('id', 21), ('head_sha', 'c' * 40), ('head_branch', 'feature')]:
            changed = copy.deepcopy(artifact)
            changed['workflow_run'][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                deploy.validate_artifact(changed, SHA, '20', '10', DIGEST)

    def test_only_main_can_send_ssm(self):
        with patch.dict(os.environ, {'GITHUB_REF': 'refs/heads/feature'}), patch.object(deploy, 'aws') as aws:
            with self.assertRaises(ValueError):
                deploy.deploy()
            aws.assert_not_called()

    def test_outdated_main_never_sends_ssm(self):
        env = {'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'push',
               'GITHUB_REPOSITORY': 'org/repo', 'GITHUB_SHA': SHA,
               'GITHUB_RUN_ID': '20', 'ARTIFACT_ID': '10', 'ARTIFACT_DIGEST': DIGEST}
        with patch.dict(os.environ, env), patch.object(deploy, 'validate_artifact'), patch.object(
            deploy, 'github', side_effect=[{}, {'object': {'sha': 'c' * 40}}]
        ), patch.object(deploy, 'aws') as aws:
            with self.assertRaisesRegex(ValueError, 'outdated'):
                deploy.deploy()
            aws.assert_not_called()

    def test_failed_or_timed_out_ssm_never_reports_success(self):
        for status in deploy.FAILURES:
            with self.subTest(status=status), patch.object(deploy, 'aws', return_value={'Status': status}):
                with self.assertRaisesRegex(RuntimeError, status):
                    deploy.wait('command')
        with patch.object(deploy.time, 'monotonic', side_effect=[0, 100]):
            with self.assertRaisesRegex(TimeoutError, 'may still be running'):
                deploy.wait('command', timeout=10)

    def test_eventually_consistent_ssm_is_awaited(self):
        with patch.object(deploy, 'aws', side_effect=[RuntimeError('InvocationDoesNotExist'),
                {'Status': 'InProgress'}, {'Status': 'Success'}]) as aws, patch.object(deploy.time, 'sleep'):
            deploy.wait('command')
            self.assertEqual(aws.call_count, 3)
        with patch.object(deploy, 'aws', side_effect=RuntimeError('AccessDenied')):
            with self.assertRaisesRegex(RuntimeError, 'AccessDenied'):
                deploy.wait('command')

    def test_checksum_precedes_extraction_and_execution(self):
        commands = deploy.commands('https://example.test/file?x=1&y=2', DIGEST, SHA, '20', '1')
        checksum = next(i for i, c in enumerate(commands) if 'sha256sum -c' in c)
        extract = next(i for i, c in enumerate(commands) if 'zipfile.ZipFile' in c)
        self.assertLess(checksum, extract)
        self.assertLess(extract, len(commands) - 1)
        self.assertIn('assert sorted(z.namelist())', commands[extract])
        for sha, digest, run in [('bad;cmd', DIGEST, '20'), (SHA, 'bad', '20'), (SHA, DIGEST, '../x')]:
            with self.assertRaises(ValueError):
                deploy.commands('https://example.test', digest, sha, run, '1')


if __name__ == '__main__':
    unittest.main()
