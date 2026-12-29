"""Run Swarm View on loopback. No installation, telemetry or model calls."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import time
import webbrowser

from activity import Monitor

UI = Path(__file__).resolve().parent / "docs"
FILES = {
    "/": "index.html",
    "/style.css": "style.css",
    "/app.js": "app.js",
    "/render.js": "render.js",
    "/demo.js": "demo.js",
}
TYPES = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        host = "%s:%d" % self.server.server_address
        if self.headers.get("Host") != host or self.headers.get("Origin") not in (
            None,
            "http://" + host,
        ):
            return self.send_error(403)
        if self.path in FILES:
            path = UI / FILES[self.path]
            data = path.read_bytes()
            if self.path == "/":
                marker = b'<meta name="swarm" content="demo">'
                if marker not in data:
                    return self.send_error(500, "Missing app marker")
                data = data.replace(
                    marker, marker.replace(b"demo", self.server.key.encode()), 1
                )
            mime = TYPES[path.suffix] + "; charset=utf-8"
        elif self.path in ("/feed", "/awake"):
            if self.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
                return self.send_error(403)
            if not secrets.compare_digest(
                self.headers.get("X-Swarm-Key", "").encode(), self.server.key.encode()
            ):
                return self.send_error(403)
            data = self.server.monitor.snapshot() if self.path == "/feed" else b"{}"
            mime = "application/json"
            self.server.last_poll = time.monotonic()
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; img-src data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass


def create_server(private=False, port=0):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.monitor = Monitor(private)
    server.key = secrets.token_urlsafe(32)
    server.timeout = 2
    server.last_poll = time.monotonic()
    return server


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--private", action="store_true", help="Mask project, session and agent names"
    )
    ap.add_argument(
        "--port",
        type=int,
        default=0,
        help="Use a particular local port instead of an available one",
    )
    ap.add_argument(
        "--no-browser",
        action="store_true",
        help="Print the address without opening the browser",
    )
    args = ap.parse_args()
    with create_server(args.private, args.port) as s:
        url = "http://%s:%d/" % s.server_address
        print(f"Swarm View is running at {url}", flush=True)
        print(
            "Press Ctrl+C to stop. The server also stops 10 minutes after the last view closes.",
            flush=True,
        )
        if not args.no_browser:
            webbrowser.open_new(url)
        try:
            while time.monotonic() - s.last_poll < 600:
                s.handle_request()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
