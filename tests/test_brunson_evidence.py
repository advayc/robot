"""Guard the full dribble failure bank and physical regulation-ball calibration."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / "docs/evidence/brunson"

def load(name, sha):
    raw = (DIR / (name + ".json")).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == sha
    return json.loads(raw)

def test_published_dribble_research_preserves_failures():
    native = load("native-no-respawn", "e06c7ef11b69a694eb4d0d5e9350816ea81c2c908a8905a41fe54a170088676d")
    wasm = load("wasm-no-respawn", "18efb53eb91d0d817c1969518ff272e8692a60b35fa4c58e319260baf10f0bac")
    manifest = load("source-manifest", "fc7799c4f3dbc8f47118d276752e019eac44f64f46e4619f3c3470e8438c569d")
    assert manifest["sourceLicense"] == "MIT" and not manifest["externalPickleDownloaded"]
    assert native["sourceRevision"] == manifest["sourceRevision"]
    assert wasm["onnxSha256"] == manifest["onnx"]["sha256"]
    assert native["weightsSha256"] == manifest["weights"]["sha256"]
    assert wasm["sameObservationCount"] == 364
    assert wasm["sameObservationMaxActionDelta"] < 3e-6
    for report, cycles, crossovers, full in [(native, 106, 103, 2), (wasm, 9, 7, 0)]:
        for label, ec, ex, ef in [("externalActor", cycles, crossovers, full), ("neutral", 0, 0, 0)]:
            r = report["results"][label]
            rows = r["episodes"]
            assert [e["seed"] for e in rows] == list(range(1000, 1006))
            assert all(e["valid"] and not e["fell"] and e["ballRespawns"] == 0 for e in rows)
            assert sum(e["physicalCycles"] for e in rows) == ec
            assert sum(e["physicalCrossovers"] for e in rows) == ex
            assert sum(e["elapsedSeconds"] >= 19.999 for e in rows) == ef
        assert len(report["results"]["externalActor"]["episodes"]) == 6

def test_regulation_ball_replay():
    from training.humanoid_sports.validate_dribble_world import evaluate
    saved = load("regulation-ball-calibration", "b72185dbc987e14d22736d5993f7d0259f37c90cd00c455cd8634a60b2d4e98f")
    xml = ROOT / "public/arena/g1-basketball-dribble.xml"
    assert hashlib.sha256(xml.read_bytes()).hexdigest() == "19d001dad70997e4095a27d204b8276939749a373d5d75292be2c26195d9fbcd"
    current = evaluate(xml)
    assert current["dropCalibrationPassed"] and saved["dropCalibrationPassed"]
    assert current["gravity"] == [0.0, 0.0, -9.81]
    for measured, expected in zip(current["runs"], saved["runs"]):
        assert measured["contactObserved"] and measured["noPositionWritesAfterReset"]
        assert abs(measured["meanFreeFlightAccelerationMps2"] + 9.81) < 1e-9
        assert abs(measured["reboundUndersideM"] - expected["reboundUndersideM"]) < 1e-8
    assert 1.035 <= current["runs"][-1]["reboundUndersideM"] <= 1.085
