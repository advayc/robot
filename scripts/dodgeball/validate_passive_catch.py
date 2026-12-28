"""Passive foam release with palm-only, wrist and wrist-feedback protocols."""

from pathlib import Path
from runpy import run_path
from types import SimpleNamespace

# Resolve beside this file because run_path may start in a different directory.
_catch = SimpleNamespace(**run_path(str(Path(__file__).resolve().with_name("_foam_catch.py"))))
ROOT, OUT, SPEC = _catch.ROOT, _catch.OUT, _catch.SPEC
R, M, model_from = _catch.R, _catch.M, _catch.model_from


def probe(source, mode="refinement"):
    model, xml = model_from(source)
    _catch.passive_probe(source, mode, OUT, model, xml, aligned=False)


if __name__ == "__main__":
    parser = _catch.parser_for("passive")
    args = parser.parse_args()
    probe(args.source, args.mode)
