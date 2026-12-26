"""Verify qualified research inputs, all recorded negative gates and exact grip parity."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / "reports/sports/badminton-learning"

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def test_curated_badminton_evidence_and_no_rejected_weight():
    summary = json.loads((DIR / "learning-summary.json").read_text())
    # Complete numerical provenance, apart from the intentionally omitted failed actor.
    rejected = "checkpoints/mean-gate-only-rejected-functional-f030.npz"
    for item in summary["rawEvidenceManifest"]:
        path = DIR / item["path"]
        if item["path"] == rejected:
            assert not path.exists()
        else:
            assert path.is_file(), item["path"]
            assert path.stat().st_size == item["bytes"] and sha(path) == item["sha256"], item["path"]
    assert [summary["readinessFunctional"][str(p) + "pct"]["qualified"] for p in (10,20,30)] == [12,12,0]
    assert summary["rejectedPPO"]["unconstrained"]["qualifiedTrials"] == 0
    assert summary["rejectedPPO"]["anchored"]["qualifiedTrials"] == 0
    assert summary["learnedStudent"]["ranker"]["learned"]["narrow"]["legalAndRecovered"] == 8
    assert summary["learnedStudent"]["ranker"]["unlearned"]["narrow"]["legalAndRecovered"] == 13
    grip = summary["freeGrip"]
    assert grip["seatedStatic"]["narrow"]["activeQualified"] == 10
    assert grip["seatedStatic"]["broad"]["activeQualified"] == 6
    assert grip["movingNative"]["narrow"]["activeQualifiedMovingGrip"] == 10
    assert grip["movingNative"]["broad"]["activeQualifiedMovingGrip"] == 2
    assert sum(x["fixedPhysicalHold"] for x in grip["movingNative"].values()) == 0
    for key in ("movingMatches","holdMatches","recoveryMatches","overlapMatches"):
        assert grip[key] == grip["decisionsCompared"] == 40
    assert grip["maxRootPositionDifferenceM"] < .002
    assert grip["maxHoldDifferenceSeconds"] == 0
    assert sha(DIR/"grip/free-racket-grip.xml") == grip["modelSha256"]
    assert sha(ROOT/"public/policies/unitree-g1/velocity.onnx") == grip["actorSha256"]
    # Neither readiness actor nor the research model is bundled as a live runtime.
    assert not (ROOT/"public/arena/free-racket-grip.xml").exists()
    assert not (ROOT/"public/arena/qualified-distilled-ready-f020.npz").exists()
