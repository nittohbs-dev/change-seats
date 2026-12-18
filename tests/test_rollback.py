"""Execute the real release shell with fake Docker/HTTP boundaries, never a real DB."""
import json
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
            host_settings = 'DB_PASSWORD=fixture\n'
            (root / '.env').write_text(host_settings)
            credentials = 'CLIENT_ID CLIENT_SECRET SERVICE_ACCOUNT PRIVATE_KEY'.split()
            directory = 'DOMAIN_ID TENANT_ID'.split()
            portal = {'PORTAL_LW_' + field: 'portal-only' for field in credentials + directory}
            if failure in ('health', 'missing-admin'):
                portal.update(PORTAL_LW_EMPLOYEE_LEVEL_ID='old-nbs', PORTAL_LW_BP_LEVEL_ID='old-bp')
            portal.update(PORTAL_SESSION_KEY='portal-only', PORTAL_LW_BOT_ID='portal-only',
                          DB_PASSWORD='portal-only', SEAT_ORIGIN='https://invalid.test')
            if failure != 'missing-admin':
                portal['PORTAL_LW_ADMIN_IDS'] = 'test-admin'
            prefix = 'PORTAL_LW_' if failure == 'seat-only' else 'SEAT_LW_'
            seats = {prefix + field: 'mocked-value' for field in credentials}
            if failure in ('shared', 'missing-client'):
                seats.clear()
            if failure == 'missing-client':
                del portal['PORTAL_LW_CLIENT_ID']
            if failure == 'incomplete-dedicated':
                del seats['SEAT_LW_PRIVATE_KEY']
            if failure == 'mixed':
                seats['PORTAL_LW_CLIENT_SECRET'] = seats.pop('SEAT_LW_CLIENT_SECRET')
            services = {'seats': {'environment': seats}}
            if failure == 'seat-only':
                seats.update({'PORTAL_LW_' + field: 'shared-id' for field in directory})
                seats['PORTAL_LW_ADMIN_IDS'] = 'test-admin'
            else:
                services['portal'] = {'environment': portal}
                (root / 'portal.env').touch()
            (root / 'settings.json').write_text(json.dumps({'services': services}))
            script = SOURCE.read_text().replace('/home/ec2-user/change-seats', str(root))
            script = script.replace('/home/ec2-user/nbs-portal/shared/portal.env', str(root) + '/portal.env')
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
  'compose -p seats-login -f - config '*)
    config=$(cat)
    [[ "$config" == *"$MOCK_ROOT/.env"* ]] || exit 1
    if [ "$FAILURE" != seat-only ]; then [[ "$config" == *"$MOCK_ROOT/portal.env"* ]] || exit 1; fi
    cat "$MOCK_ROOT/settings.json" ;;
  'compose --env-file '*)
    expected=mocked-value
    if [ "$FAILURE" = shared ]; then expected=portal-only; fi
    [ "$PORTAL_LW_ADMIN_IDS" = test-admin ] && [ "$PORTAL_LW_CLIENT_SECRET" = "$expected" ] || exit 1
    if [ "$SEAT_IMAGE" = sha256:previous ]; then
      [ "$PORTAL_LW_EMPLOYEE_LEVEL_ID:$PORTAL_LW_BP_LEVEL_ID" = old-nbs:old-bp ] || exit 1
      touch "$MOCK_ROOT/legacy-restored"
    fi
    [ "$PORTAL_LW_CLIENT_ID:$PORTAL_LW_SERVICE_ACCOUNT:$PORTAL_LW_PRIVATE_KEY" = "$expected:$expected:$expected" ] || exit 1
    [ "$PORTAL_SESSION_KEY$PORTAL_LW_BOT_ID$DB_PASSWORD" = "" ] || exit 1
    [ "$SEAT_ORIGIN" != https://invalid.test ] || exit 1 ;;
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
            for key in ('PORTAL_SESSION_KEY', 'PORTAL_LW_BOT_ID', 'DB_PASSWORD', 'SEAT_ORIGIN'):
                env.pop(key, None)
            result = subprocess.run(['bash', 'deploy-release.sh', SHA], cwd=release,
                                    env=env, text=True, capture_output=True)
            self.assertEqual((root / '.env').read_text(), host_settings)
            log = (root / 'docker.log').read_text()
            current = (root / 'current').is_symlink()
            if failure == 'health':
                self.assertTrue((root / 'legacy-restored').is_file(), result.stdout + result.stderr)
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
        self.assertIn('seats-login', log)
        self.assertNotIn('mocked-value', result.stdout + result.stderr + log)

    def test_complete_seat_env_works_without_portal_or_level_ids(self):
        result, log, current = self.scenario('seat-only')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(current)
        self.assertNotIn('mocked-value', result.stdout + result.stderr + log)

    def test_never_combines_two_apps_credentials(self):
        result, log, current = self.scenario('mixed')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('CLIENT_SECRET', result.stderr)
        self.assertNotIn(' up -d ', log)
        self.assertFalse(current)

    def test_no_seat_credentials_uses_complete_portal_client(self):
        result, log, current = self.scenario('shared')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(current)
        self.assertNotIn('portal-only', result.stdout + result.stderr + log)

    def test_incomplete_dedicated_client_never_uses_portal_key(self):
        result, log, current = self.scenario('incomplete-dedicated')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('PRIVATE_KEY', result.stderr)
        self.assertNotIn(' up -d ', log)
        self.assertFalse(current)

    def test_incomplete_shared_client_stops_before_app_is_replaced(self):
        result, log, current = self.scenario('missing-client')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('CLIENT_ID', result.stderr)
        self.assertNotIn('portal-only', result.stdout + result.stderr + log)
        self.assertNotIn(' up -d ', log)
        self.assertFalse(current)

    def test_missing_lineworks_admin_stops_before_app_is_replaced(self):
        result, log, current = self.scenario('missing-admin')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('LINE WORKS', result.stderr)
        self.assertNotIn(' up -d ', log)
        self.assertFalse(current)


if __name__ == '__main__':
    unittest.main()
