"""Reconstruct public-safe Brunson native-evaluation summaries from actual logs.

No raw command lines, private paths, notebook contents, checkpoint bytes or
external pickle are read into the output. The complete source logs remain
with the experiment's owner. The exact raw-source SHA256s allow comparison.
"""
import argparse
import ast
import hashlib
import json
from pathlib import Path

BANKS = (
    ("baselineReproduction", "baseline-repro.log", 1000),
    ("baselineHeldout", "baseline-heldout.log", 2000),
    ("candidateHeldout", "candidate-heldout.log", 2000),
)
FIELDS = (
    "seed", "mode", "stance", "valid", "termination", "fell",
    "elapsedSeconds", "physicalCycles", "physicalCrossovers",
    "floorBounces", "newSingleHandContacts", "peakHandNormalForceN",
    "peakFloorNormalForceN", "maxActuatorLimitExcessNm", "minPelvisHeightM",
    "maxRootTiltRad", "ballRespawns",
)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def summarize(source):
    source = Path(source)
    result = {}
    for label, name, first_seed in BANKS:
        raw = (source / name).read_bytes()
        lines = raw.decode("utf-8").splitlines()
        assert lines[-1] == "EXIT 0; timedOut=False"
        episodes = {"externalActor": [], "neutral": []}
        summary = None
        for line in lines:
            for mode in episodes:
                prefix = f"[stdout] {mode} "
                if line.startswith(prefix):
                    row = ast.literal_eval(line[len(prefix):])
                    item = {k: row[k] for k in FIELDS if k in row}
                    assert all(not isinstance(v, (dict, list)) for v in item.values())
                    episodes[mode].append(item)
            if line.startswith("[stdout] {"):
                summary = ast.literal_eval(line[len("[stdout] "):])
        assert summary is not None
        for name in episodes:
            rows = episodes[name]
            assert [row["seed"] for row in rows] == list(range(first_seed, first_seed + 6))
            assert all(row["valid"] and not row["fell"] and row["ballRespawns"] == 0 for row in rows)
            assert sum(row["physicalCycles"] for row in rows) == summary[name]["totalCycles"]
            assert sum(row["physicalCrossovers"] for row in rows) == summary[name]["totalCrossovers"]
            assert sum(row["elapsedSeconds"] >= 19.999 for row in rows) == summary[name]["fullDurationEpisodes"]
        result[label] = {"logSha256": digest(raw), "exitCode": 0, "episodes": episodes, "summary": summary}
    return {
        "schemaVersion": 1, "scope": "Actual native post-training evaluation; not a live policy",
        "sourceArchiveSha256": digest((source / "brunson-pilot-complete-logs.zip").read_bytes()),
        "runtime": {"gpuTraining": "NVIDIA Tesla T4", "pythonVenv": "3.12", "nativeMujoco": "3.12.0"},
        "banks": result,
    }

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path); p.add_argument("output", type=Path)
    a = p.parse_args()
    a.output.write_text(json.dumps(summarize(a.source), indent=2) + "\n")
