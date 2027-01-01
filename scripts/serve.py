"""Serve only the compiled simulator, on IPv4 loopback. Needs Python 3.9+."""

import argparse
import errno
import functools
import gzip
import http.client
import os
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

DIST = Path(__file__).resolve().parents[1] / "dist"
HOST = "127.0.0.1"


class Simulator(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".glb": "model/gltf-binary",
        ".onnx": "application/octet-stream",
        ".woff2": "font/woff2",
        ".txt": "text/plain; charset=utf-8",
    }

    def translate_path(self, path):
        # Match the hosted site's clean URLs, so /learn serves learn.html.
        resolved = super().translate_path(path)
        # Next static exports can emit an /about/ directory containing RSC
        # assets alongside about.html. Prefer the document, not a directory index.
        html = resolved.rstrip(os.sep) + ".html"
        if not os.path.isfile(resolved) and os.path.isfile(html):
            return html
        return resolved

    def send_head(self):
        request = urlsplit(self.path)
        if request.path.endswith(".wasm"):
            raw = self.translate_path(self.path)
            if not os.path.isfile(raw) and os.path.isfile(raw + ".gz"):
                return self.send_packed_wasm(raw + ".gz")
        if request.path != "/" and request.path.endswith("/") and self.translate_path(self.path).endswith(".html"):
            # Keep relative links rooted consistently on all clean URLs.
            location = urlunsplit(("", "", request.path.rstrip("/"), request.query, ""))
            self.send_response(301)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        return super().send_head()

    def send_packed_wasm(self, path):
        # Only the portable ZIP omits the raw file. Direct .gz requests still
        # go through the normal static handler as application/gzip.
        quality = {}
        for item in self.headers.get("Accept-Encoding", "").lower().split(","):
            coding, _, weight = item.partition(";")
            try:
                quality[coding.strip()] = float(weight.strip().removeprefix("q=")) if weight else 1
            except ValueError:
                continue
        gzip_q = quality.get("gzip", quality.get("*", 0))
        identity_q = quality.get("identity", 0 if quality.get("*") == 0 else 1)
        if gzip_q <= 0 and identity_q <= 0:
            self.send_error(406)
            return None
        encoded = gzip_q >= identity_q
        if encoded:
            size = os.path.getsize(path)
        else:
            # build-browser writes a single gzip member under 4 GiB. Its last
            # four bytes give the decoded length, including for HEAD requests.
            with open(path, "rb") as packed:
                packed.seek(-4, os.SEEK_END)
                size = int.from_bytes(packed.read(4), "little")
        self.send_response(200)
        self.send_header("Content-Type", "application/wasm")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(size))
        if encoded:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        return open(path, "rb") if encoded else gzip.open(path, "rb")

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Robot-Lab", "local")
        # Optional hosted-mode verification; portable defaults stay unchanged.
        if os.getenv("ROBOT_ISOLATED_HEADERS") == "1":
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def copyfile(self, source, outputfile):
        # A failed model request cancels the worker's other asset downloads.
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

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
