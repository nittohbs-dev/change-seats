"""A startup connection reset must not trigger an immediate failed deployment."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import socket
import subprocess
import threading
import unittest


class ReadinessTests(unittest.TestCase):
    def test_waits_after_startup_connection_reset_and_checks_auth(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                calls.append(self.path)
                if len(calls) == 1:
                    self.connection.shutdown(socket.SHUT_RDWR)
                    self.connection.close()
                    return
                self.send_response(401 if self.path in ['/api/me', '/api/admin/data'] else 200)
                self.end_headers()
                self.wfile.write(b'{"ok":true}')

            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                script = Path(__file__).resolve().parents[1] / 'scripts/check-http.sh'
                result = subprocess.run(['bash', str(script), f'http://127.0.0.1:{server.server_port}'],
                                        capture_output=True, text=True, timeout=20)
            finally:
                server.shutdown()
                thread.join()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(calls.count('/api/ping'), 2)
        self.assertIn('/api/me', calls)
        self.assertIn('/api/admin/data', calls)


if __name__ == '__main__':
    unittest.main()
