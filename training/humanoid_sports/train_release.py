"""Reward-weighted policy search for the force-limited G1 regulation shot.

MuJoCo integrates the free-base model on CPU. Torch learns the joint-action
distribution on CUDA. Replay finalists in a full scene, including recovery.
"""

import argparse
import json
from pathlib import Path

import mujoco as mj
import numpy as np
import torch
from mujoco import rollout

folder = Path(__file__).parent
p = json.loads((folder / "release_seed.json").read_text())
init = p["initial"]
home = np.array(init["ctrl"])
seed = np.array(p["action"])
pose = np.r_[0, init["qpos"], init["qvel"]]
mirror = np.array([1, -1, -1, 1, -1, 1, -1])
sensors = "".join(
    f'<contact {obj}1="{side}_{link}" geom2="sports_ball" data="found" num="1"/>'
    for obj, link in [
        ("geom", "rubber_hand_contact"),
        ("body", "wrist_yaw_link"),
        ("body", "wrist_pitch_link"),
    ]
    for side in ["left", "right"]
)
sensors += '<framepos objtype="geom" objname="right_rubber_hand_contact"/><framepos objtype="body" objname="right_wrist_yaw_link"/>'
source = Path("public/arena/g1-basketball-dribble.xml")
if not source.exists():
    source = folder / source.name
xml = source.read_text().replace("</sensor>", sensors + "</sensor>")
m = mj.MjModel.from_xml_string(xml)
D = [mj.MjData(m) for _ in range(2)]


def smooth(t):
    x = np.clip(t, 0, 1)
    return x * x * x * (10 + x * (-15 + 6 * x))


def dip():
    v = home.copy()
    for j in (0, 6):
        v[j] += -0.3175 + 0.026
        v[j + 3] += 0.635
        v[j + 4] += -0.3175 - 0.026
    return v


squat = dip()


def pre(offset=np.zeros(3)):
    d = mj.MjData(m)
    d.qpos[:] = pose[1:44]
    d.qvel[:] = pose[44:]
    d.qpos[36:39] += offset
    for i in range(260):
        d.ctrl[:] = home + (squat - home) * smooth((i * 0.002 - 0.04) / 0.45)
        mj.mj_step(m, d)
    return np.r_[0, d.qpos, d.qvel], d.qacc_warmstart.copy()


base, warm = pre()


def controls(xx, n, follow=None):
    t = np.arange(n)[None, :] * 0.002 - 0.070
    arm = xx[:, :7]
    ts, te, lag, lagw, tw, tr, lagr, waist, extend, an, duration, leg, hip = xx[:, 7:20].T[:, :, None]
    q = np.tile(squat, (len(xx), n, 1))
    for j, (delay, width) in enumerate(
        [(0, ts), (lagr, tr), (lagr, tr), (lag, te), (lagw, tw), (lagw, tw), (lagw, tw)]
    ):
        q[:, :, 22 + j] += smooth((t - delay) / width) * (arm[:, j, None] - squat[22 + j])
    release = xx[:, 20:].T[:, :, None]
    spread, turn, delay, dt, pitch, yaw = release
    open_hand = smooth((t + 0.07 - delay) / dt)
    q[:, :, 23] += open_hand * (spread - q[:, :, 23])
    q[:, :, 24] += open_hand * (turn - q[:, :, 24])
    q[:, :, 27] += open_hand * pitch
    q[:, :, 28] += open_hand * yaw
    drive = smooth((t - leg) / duration)
    q[:, :, 14] += drive * waist
    for j in [0, 6]:
        q[:, :, j] += (home[j] - 0.5 * extend + hip - squat[j]) * drive
        q[:, :, j + 3] += (home[j + 3] + extend - squat[j + 3]) * drive
        q[:, :, j + 4] += (home[j + 4] + an - 0.5 * extend - hip - squat[j + 4]) * drive
    relax = smooth((t - 0.168) / 0.36)
    q[:, :, :15] += relax[:, :, None] * (home[:15] - q[:, :, :15])
    shoulder, elbow, twist, pitch, finish, spread, ankle, hip, lean, delay, interval = (
        p["follow"] if follow is None else follow
    )
    steady = smooth((t - 0.15) / 0.17) * (1 - smooth((t - 0.35) / 0.29))
    for j in [0, 6]:
        q[:, :, j + 4] += steady * ankle
        q[:, :, j] += steady * hip
    q[:, :, 14] += steady * lean
    target = np.array([shoulder, spread, 0.065, elbow, twist, pitch, finish])
    rest = np.array([-0.21, -0.238, 0.04, 1.0, -0.126, 0.05, 0.03])
    down = target + smooth((t - 0.595) / 0.946)[:, :, None] * (rest - target)
    q[:, :, 22:] += smooth((t + 0.07 - delay) / interval)[:, :, None] * (down - q[:, :, 22:])
    q[:, :, 15:22] = q[:, :, 22:] * mirror
    return np.clip(q, *m.actuator_ctrlrange.T)


def launch(xx, n=181, offset=None):
    """A cached, physically simulated load keeps the distribution search cheap."""
    a, u = (base, warm) if offset is None else pre(offset)
    z, se = rollout.rollout(
        m,
        D,
        np.tile(a, (len(xx), 1)),
        controls(xx, n),
        initial_warmstart=np.tile(u, (len(xx), 1)),
        persistent_pool=True,
    )
    hand = se[:, :, -10:-8].max(2) > 0
    last = n - 1 - np.argmax(hand[:, ::-1], axis=1)
    index = np.arange(len(xx))
    r = z[index, last]
    tilt = 2 * np.arccos(np.minimum(1, np.abs(z[:, :, 4]))).max(1)
    pad = se[:, :, -12:-10].max(2) > 0
    before = np.arange(n)[None, :] <= last[:, None]
    gap = (~hand & before).sum(1)
    wrist = (se[:, :, -8:-6].max(2) > 0).sum(1)
    peak = np.linalg.norm(np.diff(z[:, :, 79:82], axis=1), axis=2).max(1)
    return np.c_[
        r[:, 37:40],
        r[:, 79:82],
        r[:, 0],
        r[:, 83],
        tilt,
        abs(z[:, :, 50:79]).max((1, 2)),
        gap,
        wrist,
        peak,
        z[:, -1, 1],
        z[:, -1, 44],
        z[:, -1, 48],
        z[:, -1, 3],
        np.linalg.norm(z[:, -1, 44:50], axis=1),
        se[:, :, -5].max(1),
        se[:, :, -2].max(1),
        pad[index, last],
    ]


def loss(y, target):
    (
        x,
        b,
        h,
        vx,
        vy,
        vz,
        t,
        spin,
        tilt,
        joint,
        gap,
        wrist,
        peak,
        root,
        dx,
        dy,
        rz,
        speed,
        palm,
        link,
        pad,
    ) = y.T
    # Use the time to the descending plane for a dense reward only. This
    # prediction never goes into the simulator or the deployed policy.
    f = vz * vz - 19.62 * (3.05 - h)
    tc = (vz + torch.sqrt(f.clamp_min(0))) / 9.81
    error = torch.hypot(x + vx * tc - target, b + vy * tc)
    return (
        error.clamp_max(5) * 3.8
        + abs(f - 8.6) * 0.064
        + (-f).clamp_min(0) * 0.18
        + (1.485 - h).clamp_min(0) * 6
        + 0.006 * abs(spin + 8)
        + 0.035 * (joint - 27).clamp_min(0)
        + gap * 0.17
        + wrist * 0.12
        + 0.5 * (pad == 0)
        + 0.24 * peak
        + 5 * (tilt - 0.145).clamp_min(0)
        + 5 * (abs(root - 0.015) - 0.029).clamp_min(0)
        + 0.20 * speed
        + 43 * (palm + 0.064).clamp_min(0)
        + 20 * (link + 0.055).clamp_min(0)
    )


scale = [
    0.1,
    0.061,
    0.08,
    0.102,
    0.18,
    0.14,
    0.16,
    0.008,
    0.011,
    0.007,
    0.009,
    0.020,
    0.012,
    0.009,
    0.034,
    0.043,
    0.024,
    0.012,
    0.010,
    0.023,
    0.071,
    0.066,
    0.009,
    0.016,
    0.125,
    0.112,
]


def fit(device, output):
    torch.manual_seed(1317)

    def tensor(a):
        return torch.as_tensor(a, dtype=torch.float64, device=device)

    width = tensor(scale)
    mu = tensor(seed)
    archive = mu[None, :]
    obs = tensor(launch(archive.cpu().numpy()))
    keys = [
        "releaseX",
        "lateral",
        "releaseZ",
        "vx",
        "vy",
        "vz",
        "releaseTime",
        "spin",
        "tilt",
        "speed",
        "lostTicks",
        "wristTicks",
        "impulsePerKg",
        "rootX",
        "drift",
        "rotation",
        "height",
        "baseSpeed",
        "palm",
        "wrist",
        "pad",
    ]
    print("seed", dict(zip(keys, obs[0].tolist())), flush=True)
    result = {
        "device": torch.cuda.get_device_name(0) if device == "cuda" else device,
        "torch": torch.__version__,
        "mujoco": mj.__version__,
        "target": p["target"],
        "rounds": [],
    }
    for stage in range(5):
        spread = width * (0.46 - 0.07 * stage)
        for g in range(12):
            n = 72
            group = torch.randint(len(archive), (n,), device=device)
            anchor = archive[group].clone()
            anchor[: n // 4] = mu
            # Keep correlated successful movements together and mutate joint groups
            # individually as well, to refine timing without losing the initial hold.
            noise = torch.randn((n, len(mu)), device=device, dtype=mu.dtype)
            mask = torch.rand_like(noise) < (0.12 + 0.88 * torch.rand_like(noise[:, :1]))
            xx = anchor + mask * noise * spread * (0.17 + torch.rand_like(noise[:, :1]))
            xx = xx.clamp(tensor(seed) - width * 2, tensor(seed) + width * 2)
            xx[:, [7, 8, 11, 12, 17, 23]] = xx[:, [7, 8, 11, 12, 17, 23]].clamp_min(0.073)
            yy = tensor(launch(xx.cpu().numpy()))
            all_x = torch.cat((archive, xx))
            all_y = torch.cat((obs, yy))
            cost = loss(all_y, p["target"])
            elite = cost.argsort()[:24]
            archive, obs = all_x[elite], all_y[elite]
            weights = torch.softmax(-cost[elite, None] / 0.22, dim=0)
            mu = (weights * archive).sum(0)
            sigma = (weights * (archive - mu).square()).sum(0).sqrt()
            spread = torch.maximum(0.55 * spread + 0.45 * sigma, width * (0.12 - 0.019 * stage))
        print(
            "round",
            stage + 1,
            "loss",
            cost[elite[0]].item(),
            "best",
            obs[0].cpu().numpy().round(4),
            flush=True,
        )
        result["rounds"].append(
            dict(
                actions=archive.tolist(),
                loss=cost[elite].tolist(),
                observations=[dict(zip(keys, row)) for row in obs.tolist()],
            )
        )
        output.write_text(json.dumps(result, allow_nan=False) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", choices=["cpu", "cuda"], required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    fit(args.device, args.output)
