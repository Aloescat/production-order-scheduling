"""Serve the browser interface and run the scheduler on a local Python server."""
import argparse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Timer
import webbrowser

from scheduler import calculate

DEMO = Path(__file__).resolve().parent / "demo"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
}


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, content_type, content):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def send_json(self, status, value):
        self.respond(status, "application/json; charset=utf-8",
                     json.dumps(value, ensure_ascii=False).encode("utf-8"))

    def do_GET(self):
        route = ASSETS.get(self.path)
        if route is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        name, content_type = route
        content = (DEMO / name).read_bytes()
        if name == "index.html":
            content = content.replace(b'<script defer src="engine.js"></script>', b"")
        self.respond(HTTPStatus.OK, content_type, content)

    def do_POST(self):
        if self.path != "/api/schedule":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "Ожидается JSON"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096:
                self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Недопустимый размер запроса"})
                return
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError("Ожидается объект JSON")
            urgent = payload.get("urgent")
            if urgent is not None and not isinstance(urgent, dict):
                raise ValueError("Неверные данные срочного заказа")
            result = calculate(payload.get("kind"), payload.get("initial_method"), urgent)
        except (ValueError, UnicodeError, KeyError, TypeError) as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return
        self.send_json(HTTPStatus.OK, result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="Open the interface in the default browser")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        address = f"http://127.0.0.1:{server.server_port}/"
        print(f"Python scheduler: {address}", flush=True)
        if args.open:
            Timer(0.15, webbrowser.open, args=(address,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == "__main__":
    main()
