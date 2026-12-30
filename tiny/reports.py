"""Keep a policy fingerprint alongside every trial and its simulator outputs."""

import json
from hashlib import sha256
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "artifacts/tiny/data"
HOOPS = ("basketball", "setshot")
GAMES = HOOPS + ("badminton", "tabletennis", "soccer", "volleyball", "dodgeball", "baseball")
GYM = ("fetch", "hand", "hammer")
FRESH = DATA.parent / "fresh"
FRESH_SEEDS = dict(zip(GAMES, range(20261230, 20261230 + len(GAMES)), strict=True))


def snippet(name):
    return (Path(__file__).parent / "policies" / f"{name}.py").read_bytes()


def audit(name, path=None):
    report = json.loads((path or DATA / f"{name}.json").read_text())
    code = snippet(name)
    if report["policy_sha256"] != sha256(code).hexdigest() or report["policy_bytes"] != len(code):
        raise ValueError(f"Controller has changed. Repeat the {name} evaluation before filming.")
    assert report["n"] == len(report["trials"])
    return report["trials"]


def write_gym(path, name, task, rows, code):
    import mujoco

    assert rows and snippet(name) == code
    report = dict(
        sport=name,
        environment=task,
        seed=rows[0]["seed"],
        n=len(rows),
        mujoco=mujoco.__version__,
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        summary={k: sum(r[k] for r in rows) for k in ("passed", "held")},
        trials=[dict(case=r["seed"], active=r) for r in rows],
    )
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(report, indent=1, allow_nan=False) + "\n")
