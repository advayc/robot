"""Use local training data, or reproduce the derived rows from pinned public sources."""

import argparse
import hashlib
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.request import urlopen

import mujoco as mj
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache/sources"
MODEL = ROOT / "public/model"
HURIC = "685c87c8d650cf4f0479843153ca48caa9c7bc46"
PANDA = "c77ec27fc66a8447ed569c5dcdd69181ba12beb5"
ARM_URL = (
    "https://huggingface.co/datasets/av120/panda-pick-place-lerobot-14-24-53_01-06-2026/resolve/"
    + PANDA
    + "/data/chunk-000/file-000.parquet"
)


def download():
    CACHE.mkdir(exist_ok=True, parents=True)
    repo = CACHE / "huric"
    if not (repo / ".git").is_dir():
        repo.mkdir(exist_ok=True)
        subprocess.run(["git", "init", "-q"], check=True, cwd=repo)
    head = subprocess.run(
        ["git", "rev-parse", "--verify", "--quiet", "HEAD"], cwd=repo, capture_output=True
    )
    if head.returncode:
        # A previous download can have left an empty Git directory.
        for args in [
            ["fetch", "--depth=1", "https://github.com/crux82/huric.git", HURIC],
            ["checkout", "-q", "--detach", HURIC],
        ]:
            subprocess.run(["git", *args], check=True, cwd=repo)
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip() != HURIC:
        raise ValueError("Wrong HuRIC revision in the cache")
    data = CACHE / "franka.parquet"
    digest = "ccfb65d67f9d980c8bb5ffc341712781446c8bec702184a5ab74320b2e07dd9b"
    if not data.exists() or hashlib.sha256(data.read_bytes()).hexdigest() != digest:
        with urlopen(ARM_URL, timeout=90) as response:
            blob = response.read()
        if hashlib.sha256(blob).hexdigest() != digest:
            raise ValueError("The Panda training file did not match the expected SHA-256.")
        data.write_bytes(blob)


def upstream_corpus():
    items = sorted((CACHE / "huric/en").rglob("*.hrc"))
    if len(items) != 656:
        raise ValueError("Run python training/sources.py to prepare the complete HuRIC corpus.")
    for file in items:
        r = ET.parse(file)
        yield (
            (r.findtext(".//sentence") or "").strip().lower(),
            [f.get("name") for f in r.findall(".//frame")],
        )


def upstream_arms():
    """Phase-align 20 Hz demonstrations at closing and release, and retarget to task space.

    Relative reach is invariant to the workstation's base transform. Learn grip aperture,
    height above each demonstrated grasp and progress along the lateral transport axis.
    """
    import pyarrow.parquet as pq

    table = pq.read_table(CACHE / "franka.parquet")
    state = np.array(table["observation.state"].to_pylist())
    actions = np.array(table["action"].to_pylist())
    episodes = np.array(table["episode_index"])
    model = mj.MjModel.from_xml_path(str(ROOT / "public/robots/arms.xml"))
    data = mj.MjData(model)
    xyz = np.zeros((len(state), 3))
    for i, row in enumerate(state):
        data.qpos[:8] = row
        data.qpos[8] = row[-1]
        mj.mj_kinematics(model, data)
        mj.mj_camlight(model, data)
        # The tool center is 103 mm down the gripper's local Z.
        hand = data.body("left_hand")
        xyz[i] = hand.xpos + 0.103 * hand.xmat.reshape(3, 3)[:, 2]
    records = []
    for i in np.unique(episodes):
        use = episodes == i
        points = xyz[use]
        grip = (actions[use, -1] / 0.04).clip(0, 1)
        close, release = np.flatnonzero(np.diff((grip > 0.5).astype(float))) + 1
        t = np.interp(
            np.arange(len(points)), [0, close - 0.5, release - 0.5, len(points) - 1], [0, 0.30, 0.82, 1]
        )
        start, end = points[close, :2], points[release, :2]
        v = end - start
        progress = ((points[:, :2] - start) @ v / (v @ v)).clip(0, 1)
        height = points[:, 2] - np.interp(t, [0.30, 0.82], [points[close, 2], points[release, 2]])
        records.append(np.stack([t, grip, height, progress], axis=1).astype(np.float32))
    return records


# The simulator and ordinary fine-tuning both work without a network. Derive
# only the fields consumed by the learner. Never pack the Git cache or videos.
REPLAY = ROOT / "training/replay"
TEXT = REPLAY / "huric.jsonl"
ARMS = REPLAY / "panda.npz"


def build_replay():
    download()
    rows = list(upstream_corpus())
    demos = upstream_arms()
    REPLAY.mkdir(parents=True, exist_ok=True)
    TEXT.write_text("".join(json.dumps(row, ensure_ascii=True) + "\n" for row in rows))
    np.savez_compressed(ARMS, *demos)
    verify_upstream()


def require_replay():
    if not (TEXT.exists() and ARMS.exists()):
        raise FileNotFoundError("Restore training/replay or run python training/sources.py --rebuild.")


def corpus():
    require_replay()
    rows = TEXT.read_text().splitlines()
    if len(rows) != 656:
        raise ValueError("Incomplete HuRIC annotations. Restore training/replay.")
    for line in rows:
        text, frames = json.loads(line)
        yield text, frames


def arm_examples():
    require_replay()
    with np.load(ARMS, allow_pickle=False) as arrays:
        data = [arrays[f"arr_{i}"] for i in range(10)]
    if [len(x) for x in data] != [389, 398, 374, 397, 408, 377, 534, 403, 396, 393] or any(
        a.shape[1:] != (4,) or not np.isfinite(a).all() for a in data
    ):
        raise ValueError("Bad Panda phase data. Restore training/replay.")
    return data


def verify_upstream():
    if list(corpus()) != list(upstream_corpus()):
        raise ValueError("HuRIC rows differ from the pinned source.")
    for a, b in zip(arm_examples(), upstream_arms(), strict=True):
        np.testing.assert_allclose(a, b, rtol=1e-5, atol=1e-6)
    print("All replay rows match their upstream transformations.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    opts = parser.add_mutually_exclusive_group()
    opts.add_argument("--rebuild", action="store_true", help="Recompute the two portable replay files")
    opts.add_argument(
        "--verify",
        action="store_true",
        help="Compare with the upstream sources, downloading them if necessary",
    )
    args = parser.parse_args()
    if args.rebuild:
        build_replay()
    elif args.verify:
        download()
        verify_upstream()
    print(len(list(corpus())), "English examples")
    print([len(e) for e in arm_examples()], "Panda frames per episode")
