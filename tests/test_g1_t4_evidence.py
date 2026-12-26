"""Check exact recorded NVIDIA T4 evidence from the pinned scaled G1 baseline.
No GPU run is claimed by this file integrity test; raw failures must remain."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "reports/humanoid-sports"


def test_recovered_t4_evidence_and_no_policy_promotion():
    files = {
        "g1-t4-backend-probe.json": "c6802661d65969398bc16b4a8a030cd655057414eb576e752a3e8423740c2409",
        "g1-t4-cem-report.json": "c278fa3146a3c05e7163da956b7c117455636195319c3ab4e7c14075ba8aea8f",
        "g1-t4-cem-candidate.json": "906d16b74eba538eaae748a7a51c0cc3ee8a096a0659efa6712ad6ae6b9e10a1",
    }
    for name, sha in files.items():
        assert hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == sha
    probe, report, candidate = [json.loads((ROOT / name).read_text()) for name in files]
    # Scope to the exact historical scaled model, even if later sports variants are added.
    assert probe["modelSha256"] == report["modelSha256"] == candidate["modelSha256"] == "789ee818e2c988041139e273c2b1a665510e8e6b583aac518fc5d2cad2cf0a79"
    assert probe["backend"]["device"] == "Tesla T4"
    assert probe["seed"] == 5969
    for backend in ("cpu", "cuda"):
        assert probe[backend]["trials"] == probe[backend]["scoreAndRecover"] == 8
    assert probe["agreement"]["scoredAgreement"] == 8
    assert probe["agreement"]["maxCrossingOffsetDeltaM"] < .000679
    assert report["training"]["totalRollouts"] == 30
    assert report["training"]["initialParams"] == report["exportedParams"] == candidate["params"]
    assert report["defaultControllerChanged"] is False
    assert report["cpuHoldout"]["baseline"]["scoreAndRecover"] == report["cpuHoldout"]["candidate"]["scoreAndRecover"] == 5
    assert report["cudaHoldout"]["baseline"]["scoreAndRecover"] == 5
    assert report["cudaHoldout"]["candidate"]["scoreAndRecover"] == 6
    assert report["crossBackendAgreement"]["candidate"]["scoredAgreement"] == 7
    assert report["crossBackendAgreement"]["candidate"]["scoreDisagreementIndices"] == [0]
    assert report["crossBackendAgreement"]["candidate"]["maxCrossingOffsetDeltaM"] > .24
