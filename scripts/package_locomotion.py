"""Build a small Colab kit from only the simulation source and public assets."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts" / "Robot-locomotion-training.zip"


def main():
    files = {
        *ROOT.glob("training/locomotion/*.py"),
        *ROOT.glob("public/robots/biped.*"),
        *ROOT.glob("public/robots/quad.*"),
        *ROOT.glob("public/robots/quad4.*"),
        ROOT / "public/robots/spot.xml",
        *ROOT.glob("public/licenses/*.txt"),
        ROOT / "requirements-locomotion.txt",
        ROOT / "requirements-locomotion-warp.txt",
        ROOT / "docs/locomotion.md",
        ROOT / "notebooks/Learned_locomotion.ipynb",
    }
    if not all(p.is_file() and not p.is_symlink() for p in files):
        raise FileNotFoundError("Missing expected locomotion kit inputs")
    OUT.parent.mkdir(exist_ok=True)
    with ZipFile(OUT, "w", ZIP_DEFLATED, compresslevel=6) as archive:
        for p in sorted(files):
            archive.write(p, Path("Robot") / p.relative_to(ROOT))
    with ZipFile(OUT) as archive:
        assert archive.testzip() is None
    print(f"{OUT} ({OUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
