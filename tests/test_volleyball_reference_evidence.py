"""Preserve real GPU training failures and the exact independently evaluated bank."""
import hashlib
import json
from pathlib import Path

DIR = Path(__file__).resolve().parents[1] / "docs/evidence/volleyball-reference"

def read(name, digest):
    raw = (DIR / name).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == digest
    return json.loads(raw)

def test_real_t4_reference_failure_and_continuation():
    initial = read("initial-manifest.json", "e171df8e7ca5088f0797f49e24f9cc793a3b20ece09783a3c902c0fe4b500848")
    continued = read("continuation-manifest.json", "e0e9cb34675bd81a7be1ab1a800493b25c38343d283f0f1b74d80b520c9b09da")
    assert initial["gpu"] == "Tesla T4" and "+cu" in initial["torch"]
    assert initial["nominalTransitions"] == 32 * 3 * 24
    assert continued["nominalAdditionalTransitions"] == 64 * 40 * 24
    assert continued["initialCheckpointSha256"] == initial["checkpointSha256"]
    assert continued["continuedCheckpointSha256"] != initial["checkpointSha256"]
    assert continued["trainReturnCode"] == continued["evaluationReturnCode"] == 0
    for stage, manifest in [("initial", initial), ("continuation", continued)]:
        evaluation = read(stage + "-eval.json", "3884627e01a1b1367bb90a4cef40f40a23dfc7ff074f8387a130cb5a9e32f746")
        assert evaluation == manifest["evaluation"]
        assert evaluation["seed"] == 2719 and evaluation["attempts"] == 32
        assert evaluation["device"] == "cuda:0"
        assert evaluation["counts"]["hit"] == evaluation["clean"] == 0
        assert evaluation["counts"]["fall"] == 32 and evaluation["unfinished"] == 0


def test_static_balance_teacher_did_not_qualify():
    probes = read("teacher-probes.json", "3119e9e6515051ca996170579996953bd761b1c11d11d47fd20ff65b1a97bc9b")
    assert len(probes) == 2
    for i, probe in enumerate(probes):
        assert probe["seed"] == 1781 + i and probe["perturbed"] == bool(i)
        assert probe["attempts"] == probe["falls"] == probe["envelopeFaults"] == 16
        assert probe["complete"] == probe["unfinished"] == 0
        for key in ("minPelvisHeightM", "peakTiltRad", "controlSteps"):
            assert len(probe[key]) == 16
    assert sum(p["complete"] for p in probes) < 31
