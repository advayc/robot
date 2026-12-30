"""Bilateral contact triggers shoulder closing after a passive foam release."""

from pathlib import Path
from runpy import run_path
from types import SimpleNamespace

# Resolve beside this file because run_path may start in a different directory.
_catch = SimpleNamespace(**run_path(str(Path(__file__).resolve().with_name("_foam_catch.py"))))
ROOT, OUT, SPEC = _catch.ROOT, _catch.OUT, _catch.SPEC
R, M, model_from = _catch.R, _catch.M, _catch.model_from


def probe(source):
    m, xml = model_from(source)
    trial, _ = _catch.make_trial(m, protocol="active")
    params = (-0.85, 1.5, 0, 0.6, 0.15, -0.30, -0.18)
    closing = [
        (0.025, 0.12),
        (0.05, 0.12),
        (0.075, 0.12),
        (0.10, 0.12),
        (0.125, 0.12),
        (0.05, 0.20),
        (0.075, 0.20),
        (0.10, 0.20),
    ]
    cases = ((params, 0.025, control) for control in closing)
    _catch.search(
        source,
        xml,
        trial,
        cases,
        OUT,
        "foam-passive-catch-active",
        "foam-passive-catch-active-report.json",
    )


if __name__ == "__main__":
    parser = _catch.parser_for("active")
    args = parser.parse_args()
    probe(args.source)
