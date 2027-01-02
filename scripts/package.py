"""Build portable simulator and training archives from explicit allowlists."""

import argparse
import gzip
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts"
INSTRUCTIONS = """Robot motion lab

On a Mac, double-click Robot.command. Leave its terminal open while you use the
site. For another OS, run python3 scripts/serve.py from this folder. Python
3.9+ and a WebGL 2 browser with WebAssembly SIMD support are needed. All models,
fonts, scripts and meshes are included. No package manager or account is needed.

Press Run for the first walk, or Live demo to see all four robots. Browse all
searches the selected robot's commands. Try the quadruped with "Follow blue
from 15 cm away, then bow". Drag blue in the scene or on the overhead map.
Ask "Which is closer, red or green?" and then "Face the other one".

Select Move beside the examples. Tap a direction or press its key to take
one step. With the arms, pick a cube and then a pad.

Choose Unitree G1 and select a sport. Try "Drive and kick for a three" in
basketball or "Serve deep to the left" in volleyball. Use "pause", "resume"
or "replay" to control a game. Typed instructions work offline. Browser
speech recognition may use an online service.

Learn shows how the neural network sees the scene and chooses a skill.
Experiments includes training notes and older trials. The question mark
opens the simulator guide.

Use Teach a routine to save phrases or new joint motions. Export all saves
them in a portable JSONL file. Export before changing browser, host or port
if you want to keep your training.

To try a fine-tuned example, choose Teach a routine, then Import file. Select
examples/tuned.onnx in this folder. Ask the biped to "take the oath" or the
arms to "conduct the orchestra". Choose Restore original to switch back.

On the keyboard use Enter to run, Space to pause, Esc to stop, and R to reset.
This is an estimated simulation. No commands are sent to physical robots.
"""
TRAINING = """Robot training kit

For local training, extract the archive. Start in docs/training.md with Python
3.11 or open notebooks/Fine_tune.ipynb in your local Jupyter environment.
The notebook also accepts this entire ZIP in an optional Google Colab session.
Only use Colab if you want to upload the training materials to Google.

The training kit is an offline subset of https://github.com/advayc/vla-sim.
Links to simulator source, media and browser tests refer to the full checkout.
The kit includes the frozen encoder, policy, starter examples, public replay
data and licenses. It does not include any private browser history or lessons.
"""


def pack(name, patterns, message=None):
    files = set()
    for pattern in patterns:
        found = {
            p for p in ROOT.glob(pattern) if p.is_file() and not p.is_symlink() and p.name != ".DS_Store"
        }
        if not found:
            raise FileNotFoundError(pattern)
        files.update(found)
    if name == "Robot-local":
        # Only the film notes link to the launch edit. About uses the tour.
        files.discard(ROOT / "dist/media/robot-launch.mp4")
        files.discard(ROOT / "dist/media/launch-poster.jpg")
        # The launcher can serve both URLs from each verified gzip file.
        for packed in (ROOT / "dist/runtime/assets").glob("*.wasm.gz"):
            raw = packed.with_suffix("")
            if packed not in files or raw not in files:
                continue
            data = packed.read_bytes()
            # serve.py uses the gzip trailer for the uncompressed Content-Length.
            size = int.from_bytes(data[-4:], "little")
            if size != raw.stat().st_size or gzip.decompress(data) != raw.read_bytes():
                raise ValueError(f"{packed.name} does not match {raw.name}")
            files.remove(raw)
    if any(f.suffix in (".log", ".pyc") or f.name.startswith(".") for f in files):
        raise ValueError("Unexpected hidden file or cache in output.")
    dest = OUT / f"{name}.zip"
    with ZipFile(dest, "w", ZIP_DEFLATED, compresslevel=6) as bundle:
        if message:
            bundle.writestr("Robot/START HERE.txt", message)
        for path in sorted(files):
            bundle.write(path, Path("Robot") / path.relative_to(ROOT))
    with ZipFile(dest) as bundle:
        if bundle.testzip() is not None:
            raise ValueError("Invalid archive")
        print(
            dest.relative_to(ROOT),
            len(bundle.namelist()),
            "files",
            round(dest.stat().st_size / 1e6, 2),
            "MB",
        )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("target", choices=["all", "site", "training"], nargs="?", default="all")
    opts = p.parse_args()
    OUT.mkdir(exist_ok=True)
    if opts.target != "training":
        if not (ROOT / "dist/index.html").is_file() or not (ROOT / "dist/runtime/index.js").is_file():
            raise FileNotFoundError("Build the complete Next site with npm run build first.")
        pack(
            "Robot-local",
            [
                "Robot.command",
                "scripts/serve.py",
                "examples/tuned.onnx",
                # Next exports static HTML, browser chunks, fonts, models,
                # route payloads and all other public assets into dist/.
                "dist/**/*",
            ],
            INSTRUCTIONS,
        )
    if opts.target != "site":
        pack(
            "Robot-training",
            [
                "training/*.py",
                "training/conversation_holdout.jsonl",
                "training/replay/huric.jsonl",
                "training/replay/panda.npz",
                "training/replay/README.md",
                "examples/teaching.jsonl",
                "examples/poses.jsonl",
                "examples/editor.jsonl",
                "examples/tuned.onnx",
                "notebooks/Fine_tune.ipynb",
                "requirements.txt",
                "checkpoints/policy.safetensors",
                "checkpoints/training.json",
                "checkpoints/gaits/*.json",
                "public/model/*",
                "public/robots/*.xml",
                "public/licenses/*",
                "docs/training.md",
                "docs/research.md",
                "docs/validation.md",
                "docs/phase2-control.md",
                "reports/simulator/*.json",
                "reports/adaptation.json",
                "reports/camera-492611.json",
                "reports/camera-982047.json",
                "reports/development.json",
                "reports/phrases.json",
                "reports/rollouts-601013.json",
            ],
            TRAINING,
        )
