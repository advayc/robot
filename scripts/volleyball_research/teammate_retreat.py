"""Keep the original retreat entry point and a fresh teacher for each run."""

import runpy
from pathlib import Path

_sweep = runpy.run_path(str(Path(__file__).with_name("teammate_safe.py")), run_name=__name__)
p, t = _sweep["p"], _sweep["t"]
np, mj = _sweep["np"], _sweep["mj"]
make_pair, prepare = _sweep["make_pair"], _sweep["prepare"]
hand_side, execute = _sweep["hand_side"], _sweep["execute"]
