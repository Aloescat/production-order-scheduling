import json
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
import unittest

from server import Handler


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.worker = Thread(target=cls.server.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.worker.join()

    def request(self, method, path, payload=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            if payload is None:
                connection.request(method, path)
            else:
                connection.request(method, path, json.dumps(payload), {"Content-Type": "application/json"})
            with connection.getresponse() as response:
                return response.status, response.read()
        finally:
            connection.close()

    def test_python_interface_excludes_legacy_engine(self):
        status, html = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b'app.js', html)
        self.assertNotIn(b'engine.js', html)

    def test_replan_endpoint(self):
        payload = {"kind": 1, "initial_method": "hybrid",
                   "urgent": {"product": "C", "release": 70, "duration": 23, "due": 125}}
        status, body = self.request("POST", "/api/schedule", payload)
        self.assertEqual(status, 200)
        result = json.loads(body)
        self.assertEqual(len(result["jobs"]), 18)
        self.assertEqual(len(result["locked"]), 10)
        self.assertEqual(result["comparison"]["hybrid"]["metrics"]["tardiness"], 8)

    def test_reject_bad_input(self):
        status, _ = self.request("POST", "/api/schedule", {"kind": 8, "initial_method": "hybrid"})
        self.assertEqual(status, 400)


if __name__ == "__main__":
    unittest.main()
