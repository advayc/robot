"""Actual isolated planar marker RGB via native MuJoCo orthographic rendering.
Segmentation ID render is used only to generate supervised training labels.
No object coordinates or segmentation labels enter learned inference.
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from marker_scenes import Split, render

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quick", action="store_true")
    quick = parser.parse_args().quick
    splits = {
        "train": Split(73111, 32 if quick else 320, (-1.05, 1.05), (0.40, 1.03), (0, 0.20)),
        "val": Split(73112, 16 if quick else 96, (1.1, 1.6), (0.43, 1.0), (0, 0.16)),
        "heldout": Split(73113, 24 if quick else 160, (1.65, 3.10), (0.37, 0.87), (0.03, 0.21)),
    }
    render(ROOT / ".cache/visual-grounder", splits, overlap=False)


if __name__ == "__main__":
    main()
