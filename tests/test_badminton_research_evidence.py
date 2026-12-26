"""Verify qualified research inputs, all recorded negative gates and exact grip parity."""
import hashlib
import gzip
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / "reports/sports/badminton-learning"

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def verify_evidence(directory, item):
    path = directory / item["path"]
    if path.exists():
        assert path.stat().st_size == item["bytes"] and sha(path) == item["sha256"], item["path"]
        return
    storage = json.loads((ROOT / "reports/sports/pr8-research-compressed-storage.json").read_text())
    relative = str(path.relative_to(ROOT))
    entry = next(x for x in storage["storage"] if x["originalPath"] == relative)
    packed = ROOT / entry["storedPath"]
    assert packed.stat().st_size == entry["storedBytes"] and sha(packed) == entry["storedSha256"]
    actual = gzip.decompress(packed.read_bytes())
    assert len(actual) == entry["originalBytes"] == item["bytes"]
    assert hashlib.sha256(actual).hexdigest() == entry["originalSha256"] == item["sha256"]


def test_curated_badminton_evidence_and_no_rejected_weight():
    summary = json.loads((DIR / "learning-summary.json").read_text())
    # Complete numerical provenance, apart from the intentionally omitted failed actor.
    rejected = "checkpoints/mean-gate-only-rejected-functional-f030.npz"
    for item in summary["rawEvidenceManifest"]:
        path = DIR / item["path"]
        if item["path"] == rejected:
            assert not path.exists()
        else:
            verify_evidence(DIR, item)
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


def test_source_only_free_racket_contact_and_table_energy_evidence():
    strike = json.loads((DIR / "learning-summary.json").read_text())["freeRacketStrike"]
    independent = strike["independent"]
    assert independent["physicalMoveGrip"] == 12
    assert independent["active"]["qualifiedContact"] == 12
    assert independent["active"]["legalReturn"] == independent["passive"]["legalReturn"] == 0
    table_dir = ROOT / "reports/sports/table-tennis"
    table = json.loads((table_dir / "summary.json").read_text())
    for item in table["rawEvidenceManifest"]:
        verify_evidence(table_dir, item)
    assert table["directPhysical"]["independentManualNative"]["active"]["legalReturn"] == 11
    assert table["directPhysical"]["independentManualNative"]["passive"]["legalReturn"] == 0
    parity = table["directPhysical"]["nominalParity"]
    assert parity["manualActorQuantitativePass"] is False
    assert parity["sameLiveActorQuantitativePass"] is True
    assert parity["sameLiveActorDeltaM"] < .001
    paired = table["directPhysical"]["independentSameActorParity"]
    for field in ("physicsCasesCompared","legalClassificationMatches","allEnergyValid","allGripRetained","allRecovered"):
        assert paired[field] == 24
    assert paired["nativeActiveLegal"] == paired["wasmActiveLegal"] == 11
    assert paired["nativePassiveLegal"] == paired["wasmPassiveLegal"] == 0
    assert paired["qualified"] and paired["clearanceCompared"] == paired["clearancePass"] == 11
    assert paired["maxClearanceDeltaM"] < paired["clearanceToleranceM"] == .02
    assert paired["maxLandingDeltaM"] < .007
    assert not (ROOT / "public/arena/g1-table-tennis.xml").exists()
    public_model = ROOT / "public/arena/table-tennis/g1-table-tennis.xml"
    source_model = table_dir / "direct-contract/g1-table-tennis.xml"
    assert public_model.read_bytes() == source_model.read_bytes()
    assert sha(public_model) == paired["modelSha256"]
