"""Audit latest honest native sports research: no promoted game controller."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORTS = ROOT / "reports"

def load(path, digest):
    raw = (REPORTS / path).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == digest
    return json.loads(raw)

def test_adaptive_volleyball_intercept_not_sustained():
    r = load("volleyball/adaptive-intercept/summary.json", "9147e5c36cb1075fb672661fd4c8fc3a8033414f0a4e1f026d29859843e548bf")
    assert r["calibrationContexts"] == 9 and r["profiles"] == 7
    assert r["count"] == 16
    results = r["results"]
    assert results["selected"]["strictCount"] == 5
    assert results["staticSecond"]["strictCount"] == 3
    assert results["noSecond"]["strictCount"] == 0
    assert results["selected"]["medianSecondHorizontalMps"] > results["staticSecond"]["medianSecondHorizontalMps"]

def test_audited_passive_foam_wrist_holdout_does_not_qualify():
    x = load("g1-foam-audited-wrist-holdout-failure.json", "7b5fc7948d2cc06754938a4e5f6ad002b980ecb0eccc694e75ac99e8b178067e")
    assert x["ballMassKg"] == .14 and x["ballRadiusM"] == .0889
    assert not x["passed"]
    assert x["nominal"]["passed"] and x["nominal"]["longestBothContactS"] == 2.93
    assert x["nominal"]["floorTicks"] == 0 and x["nominal"]["finalPads"] == 8
    assert len(x["heldOut"]) == 12 and sum(r["passed"] for r in x["heldOut"]) == 8
    failed = [r for r in x["heldOut"] if not r["passed"]]
    assert len(failed) == 4 and all(r["floorTicks"] > 0 for r in failed)
    y = load("g1-foam-wrist-feedback-development-failure.json", "1ac7b18ec5d16191e85afc3104dfee588396cf431e3a655e1a676e577af6d191")
    assert len(y["developmentCases"]) == 4
    assert [r["passed"] for r in y["results"]] == [2,2,2,0,0]
    assert all(len(r["rows"]) == 4 for r in y["results"])
    old = load("g1-foam-wrist-palm-only-replay-failure.json", "c259988849002b60973c7201c5a68ca71c864e85e2bbddf2d493c5c44f794267")
    assert not old["passed"]
