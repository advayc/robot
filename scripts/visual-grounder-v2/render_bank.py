"""Independent V2 actual native planar RGB bank with visibility supervision.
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
    splits = {
        "train": Split(85131, 416, (-1.35, 1.35), (0.32, 1.04), (0, 0.25)),
        "val": Split(85132, 120, (1.36, 2.00), (0.34, 0.99), (0, 0.22)),
        "heldout": Split(85133, 192, (2.02, 3.12), (0.32, 0.95), (0, 0.24)),
    }
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=splits, required=True)
    group = parser.parse_args().split
    render(ROOT / ".cache/visual-grounder-v2", {group: splits[group]}, overlap=True)


if __name__ == "__main__":
    main()
