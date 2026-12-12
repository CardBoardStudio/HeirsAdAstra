"""Exercise deployment requests against a server that rejects anonymous library clients."""
import http.server
import json
import pathlib
import subprocess
import sys
import threading
import unittest
import urllib.error
import urllib.request

from lib.deployment_http import USER_AGENT, deployment_request

CHECK = pathlib.Path(__file__).with_name("check-deployment-health.py")
COMMIT = "5f4f98c908d03d4b5ade0a162981338bac8de8f2"


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get("User-Agent") != USER_AGENT:
            status, content_type, body = 403, "text/plain", b"error code: 1010\n"
        elif self.command == "POST":
            status, content_type = 200, "application/json"
            body = json.dumps({"headers": dict(self.headers), "body": self.rfile.read(int(self.headers["Content-Length"])).decode()}).encode()
        else:
            status, content_type = self.server.response_status, self.server.content_type
            body = json.dumps(self.server.health).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_GET


class DeploymentHealthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.origin = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.server.health = {"ok": True, "channel": "dev", "commit": COMMIT[:7]}
        self.server.response_status = 200
        self.server.content_type = "application/json"

    def check(self, *args):
        return subprocess.run([sys.executable, str(CHECK), self.origin, *args], capture_output=True, text=True, timeout=10)

    def test_checker_reaches_health_when_default_urllib_is_rejected(self):
        with self.assertRaises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(self.origin + "/api/health", timeout=5)
        self.assertEqual(refused.exception.code, 403)
        self.assertEqual(refused.exception.read(), b"error code: 1010\n")
        refused.exception.close()
        result = self.check("--expected-commit", COMMIT)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), self.server.health)

    def test_smoke_request_identity_preserves_post_body_and_auth_headers(self):
        headers = {"Origin": "https://preview.example", "Cookie": "test-session=fixture", "Content-Type": "application/json", "x-drawing-board": "1"}
        request = deployment_request(self.origin + "/echo", data=b'{"fixture":true}', headers=headers)
        with urllib.request.urlopen(request, timeout=5) as response:
            echoed = json.load(response)
        actual = {key.lower(): value for key, value in echoed["headers"].items()}
        for key, value in headers.items():
            self.assertEqual(actual[key.lower()], value)
        self.assertEqual(actual["user-agent"], USER_AGENT)
        self.assertEqual(echoed["body"], '{"fixture":true}')

    def test_wrong_or_missing_running_commit_fails(self):
        for commit in ["abcdef0", "", "5f4"]:
            with self.subTest(commit=commit):
                self.server.health["commit"] = commit
                result = self.check("--expected-commit", COMMIT)
                self.assertEqual(result.returncode, 1)
                self.assertIn("does not match", result.stderr)

    def test_full_running_commit_matches_expected_short_commit(self):
        self.server.health["commit"] = COMMIT
        result = self.check("--expected-commit", COMMIT[:7])
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_readiness_needs_no_commit_but_requires_healthy_json_and_http_200(self):
        self.server.health["commit"] = ""
        self.assertEqual(self.check().returncode, 0)
        for status, content_type, health in [
            (503, "application/json", {"ok": True}),
            (200, "text/html", {"ok": True}),
            (200, "application/json", {"ok": False}),
            (200, "application/json", {"ok": 1}),
        ]:
            with self.subTest(status=status, content_type=content_type, health=health):
                self.server.response_status, self.server.content_type, self.server.health = status, content_type, health
                result = self.check()
                self.assertEqual(result.returncode, 1)
                self.assertIn("Health check failed:", result.stderr)


if __name__ == "__main__":
    unittest.main()
