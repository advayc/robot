"""Package and serve a miniature static export without Node or a browser."""

import gzip
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.request import Request, urlopen
from zipfile import ZipFile


def test_portable_wasm(tmp_path):
    (tmp_path / "scripts").mkdir()
    for script in ("package.py", "serve.py"):
        shutil.copy(Path(__file__).resolve().parents[1] / "scripts" / script, tmp_path / "scripts")
    url = "runtime/assets/engine.wasm"
    raw = b"\x00asm\x01\x00\x00\x00"
    packed = gzip.compress(raw)
    for name, content in {
        "Robot.command": b"",
        "examples/tuned.onnx": b"",
        "dist/index.html": b"",
        "dist/runtime/index.js": b"",
        "dist/media/robot-launch.mp4": b"",
        "dist/media/launch-poster.jpg": b"",
        "dist/media/robot-tour.mp4": b"",
        "dist/runtime/assets/unpaired.wasm": raw,
        f"dist/{url}": raw,
        f"dist/{url}.gz": packed,
    }.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    subprocess.run([sys.executable, "scripts/package.py", "site"], cwd=tmp_path, check=True)
    with ZipFile(tmp_path / "artifacts/Robot-local.zip") as archive:
        archive.extractall(tmp_path)
    dist = tmp_path / "Robot/dist"
    assert (tmp_path / "dist" / url).read_bytes() == raw
    assert not (dist / url).exists()
    assert (dist / "runtime/assets/unpaired.wasm").is_file()
    assert list((dist / "media").iterdir()) == [dist / "media/robot-tour.mp4"]

    command = [sys.executable, "scripts/serve.py", "--no-open", "--port", "0"]
    with subprocess.Popen(command, cwd=tmp_path / "Robot", stdout=subprocess.PIPE, text=True) as server:
        try:
            base = server.stdout.readline().split()[-1]
            for path, accept, mime, encoding, body in (
                (url + ".gz", "gzip", "application/gzip", None, packed),
                (url, "br, gzip", "application/wasm", "gzip", packed),
                (url, "gzip;q=0.5, identity;q=0", "application/wasm", "gzip", packed),
                (url, "gzip;q=0, *", "application/wasm", None, raw),
                (url, "identity", "application/wasm", None, raw),
            ):
                for method in ("GET", "HEAD"):
                    request = Request(base + path, headers={"Accept-Encoding": accept}, method=method)
                    with urlopen(request, timeout=5) as response:
                        assert response.headers["Content-Type"] == mime
                        assert response.headers["Content-Encoding"] == encoding
                        assert response.headers["Vary"] == ("Accept-Encoding" if path == url else None)
                        assert int(response.headers["Content-Length"]) == len(body)
                        assert response.read() == (body if method == "GET" else b"")
        finally:
            server.terminate()
