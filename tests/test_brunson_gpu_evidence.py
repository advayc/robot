"""Verify actual T4 warm-start evidence without executing a failed actor."""
import hashlib
import json
from pathlib import Path

DIR = Path(__file__).resolve().parents[1] / "docs/evidence/brunson-t4"

def read(name, digest):
    raw = (DIR / name).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == digest
    return json.loads(raw)

def test_actual_t4_warmstart_is_regression_not_promoted():
    r = read("result.json", "a13e0a7a6c54cd6935994537257b22f573066044a71a4719a50e91651b1f0afe")
    q = read("native-paired-evaluation.json", "c98c884a83e00f9423fb39cb3f5c7563b422e2bcda07feb2f581aa751c27c4f0")
    log = (DIR / "progress.jsonl").read_bytes()
    assert hashlib.sha256(log).hexdigest() == "97ab7de478f630a8f526d22ce86e02978c99e620aa68d19af2984509fe67fbe4"
    assert q["runtime"]["gpuTraining"] == "NVIDIA Tesla T4"
    assert r["backend"] == "JAX GPU/MJX" and r["devices"] == ["cuda:0"]
    assert r["numEnvs"] == 32 and r["numTimesteps"] == 1280
    assert r["updatesRequested"] == 1 and r["noRespawn"] and not r["externalPickle"]
    assert r["npzBraxMaxActionDelta"] < 2e-6 and r["maxActorWeightDelta"] > 0
    assert r["inputWeightSha256"] != r["candidateSha256"]
    assert json.loads(log.splitlines()[-1])["steps"] == 1280
    assert q["sourceArchiveSha256"] == "474ba8645e69f2768efef1cd728cded1a5794769a225e1d2702d187d0bdf009c"
    for k, first, cycles in [("baselineReproduction", 1000, 62),
                             ("baselineHeldout", 2000, 34),
                             ("candidateHeldout", 2000, 15)]:
        bank = q["banks"][k]
        assert bank["exitCode"] == 0
        for mode, expected in [("externalActor", cycles), ("neutral", 0)]:
            rows = bank["episodes"][mode]
            assert [row["seed"] for row in rows] == list(range(first, first + 6))
            assert all(row["valid"] and not row["fell"] and row["ballRespawns"] == 0
                       and row["maxActuatorLimitExcessNm"] == 0 for row in rows)
            assert sum(row["physicalCycles"] for row in rows) == expected
            assert sum(row["physicalCrossovers"] for row in rows) == expected
            assert bank["summary"][mode]["fullDurationEpisodes"] == 0
