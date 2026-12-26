"""Serve only the compiled simulator, on IPv4 loopback. Needs Python 3.9+."""

import argparse
import errno
import functools
import http.client
import os
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DIST = Path(__file__).resolve().parents[1] / "dist"
HOST = "127.0.0.1"


class Simulator(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".js": "text/javascript",
        ".glb": "model/gltf-binary",
        ".onnx": "application/octet-stream",
        ".woff2": "font/woff2",
        ".txt": "text/plain; charset=utf-8",
    }

    def translate_path(self, path):
        # Match the hosted site's clean URLs, so /learn serves learn.html.
        resolved = super().translate_path(path)
        if not os.path.exists(resolved) and os.path.isfile(resolved + ".html"):
            return resolved + ".html"
        return resolved

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Robot-Lab", "local")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def log_message(self, format, *args):
        if args and str(args[0]).startswith(("GET ", "HEAD ")) and str(args[1]) in ("200", "304"):
            return
        super().log_message(format, *args)


def already_running(port):
    conn = http.client.HTTPConnection(HOST, port, timeout=1)
    try:
        conn.request("HEAD", "/")
        response = conn.getresponse()
        return response.status == 200 and response.getheader("X-Robot-Lab") == "local"
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5193)
    parser.add_argument("--no-open", action="store_true", default=os.getenv("ROBOT_NO_OPEN") == "1")
    opts = parser.parse_args()
    if not (DIST / "index.html").is_file():
        parser.error("Missing dist/index.html. Build first with npm run build.")
    if not 0 <= opts.port <= 65535:
        parser.error("Use a port from 0 to 65535.")
    handler = functools.partial(Simulator, directory=str(DIST))
    try:
        server = ThreadingHTTPServer((HOST, opts.port), handler)
    except OSError as e:
        if e.errno != errno.EADDRINUSE:
            raise
        if already_running(opts.port):
            url = f"http://{HOST}:{opts.port}/"
            print(f"Robot is already running at {url}", flush=True)
            if not opts.no_open:
                webbrowser.open(url)
            return
        # Avoid taking over unrelated local servers. Print the chosen URL.
        server = ThreadingHTTPServer((HOST, 0), handler)
    with server:
        url = f"http://{HOST}:{server.server_port}/"
        print(f"Robot is running at {url}\nKeep this window open. Press Ctrl+C to stop.", flush=True)
        if not opts.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
