"""Fit the 2.80 m G1 shot using native MuJoCo and CMA-ES (cma 4.6.0).

Run from the repository root with --output <path>. The seed is the shorter
~2.1 m policy from the preliminary search. Only actuator setpoints are varied.
The selected follow-through is rank 80 of 104 short-horizon finalists after
checking full-length episodes. The browser applies ankle feedback at replay.
"""

import argparse
import json
from pathlib import Path

import cma
import numpy as np
from mujoco import rollout

if __package__:
    from . import train_release as sim
else:
    import train_release as sim


# The last ten entries time and scale an extra arm and torso drive.
# fmt: off
START = np.array([
    -2.62065673687718, 0.10318213471261559, 0.3046246313991712, 0.8424922178036856,
    0.43219917927352264, -0.78641792133137, 0.303613754251092, 0.08660343055336886,
    0.11154547529041231, 0.02029645280606719, 0.0718447353924252, 0.15909042494909184,
    0.09539368675621142, -0.020025819078697094, -0.013409700075607245, -0.06202415897205022,
    0.09627680393107037, 0.13470810970605843, -0.05009860461548708, 0.0747461821009424,
    -0.31535300043211234, -0.28320419192847573, 0.08277235534208902, 0.15546769579515157,
    -0.03945728252665411, -0.01266537550707585, 0.10695276235509799, 0.09077842006451389,
    0.06461872923018024, -0.04735644178912518, -0.04096041320607258, 0.054359246697998534,
    0.030466497405790487, -0.030879102490206103, 0.017350989662396468, -0.019583465807991425,
])
LOW = np.array([
    -2.92, -.41, -.8, .67, -.4, -.82, -1.5, .054, .06, -.062, -.04, .061, .055, -.043,
    -.15, -.31, -.12, .105, -.07, -.1, -.52, -.48, .043, .04, -.5, -.25, .064, .04,
    *[-.43] * 7, -.17,
])
HIGH = np.array([
    -1.67, .24, .42, 1.95, 1.72, 1.05, .74, .206, .206, .059, .08, .218, .206, .1,
    .25, .055, .15, .21, .054, .1, -.04, .19, .169, .162, .65, .35, .17, .132,
    *[.51] * 7, .22,
])
# fmt: on


def controls(actions, n, follow=None):
    ctrl = sim.controls(actions[:, :26], n, None if follow is None else follow[:11])
    t = np.arange(n)[None, :] * 0.002
    pulse = sim.smooth((t - actions[:, 26:27]) / actions[:, 27:28])
    pulse *= 1 - sim.smooth((t - 0.209) / 0.084)
    ctrl[:, :, 22:] += pulse[:, :, None] * actions[:, None, 28:35]
    ctrl[:, :, 14] += pulse * actions[:, 35:36]
    if follow is not None:
        onset, duration, hip, ankle, waist, yaw = follow[11:]
        brace = sim.smooth((t - onset) / duration) * (1 - sim.smooth((t - 0.44) / 0.37))
        for side in (0, 6):
            ctrl[:, :, side] += brace * hip
            ctrl[:, :, side + 4] += brace * ankle
        ctrl[:, :, 14] += brace * waist
        ctrl[:, :, 24] += brace * yaw
    ctrl[:, :, 15:22] = ctrl[:, :, 22:] * sim.mirror
    return np.clip(ctrl, *sim.m.actuator_ctrlrange.T)


def pos(a):
    return np.maximum(a, 0)


def simulate(ctrl):
    return rollout.rollout(
        sim.m,
        sim.D,
        np.tile(sim.base, (len(ctrl), 1)),
        ctrl,
        initial_warmstart=np.tile(sim.warm, (len(ctrl), 1)),
        persistent_pool=True,
    )


def evaluate(actions):
    n = 153
    z, sensors = simulate(controls(actions, n))
    hand = sensors[:, :, -10:-8].max(2) > 0
    pad = sensors[:, :, -12:-10].max(2) > 0
    forearm = (sensors[:, :, -8:-6].max(2) > 0).sum(1)
    last = n - 1 - np.argmax(hand[:, ::-1], axis=1)
    group = np.arange(len(actions))
    release = z[group, last]
    ticks = np.arange(n)[None, :]
    gap = (~hand & (ticks < last[:, None])).sum(1)
    tail = (pad & (ticks > last[:, None] - 17)).sum(1)
    palm, wrist = sensors[:, :, -5].max(1), sensors[:, :, -2].max(1)
    tilt = 2 * np.arccos(np.minimum(1, np.abs(z[:, :, 4]))).max(1)
    speed = abs(z[:, :, 50:79]).max((1, 2))
    impulse = np.linalg.norm(np.diff(z[:, :, 79:82], axis=1), axis=2).max(1)
    # A ballistic estimate supplies a dense reward before the full rim replay.
    x, _, h = release[:, 37:40].T
    vx, vy, vz = release[:, 79:82].T
    apex = h + vz**2 / 19.62
    crossing = x + vx * (vz / 9.81 + np.sqrt(np.maximum(apex - 3.05, 0) / 4.905))
    return (
        33 * pos(palm + 0.06)
        + 12 * pos(wrist + 0.06)
        + 2 * pos(3.41 - apex)
        + pos(2.77 - crossing)
        + 0.5 * pos(crossing - 2.82)
        + 0.45 * abs(apex - 3.56)
        + 1.3 * abs(vy)
        + 2.7 * pos(1.455 - h)
        + 0.004 * abs(release[:, 83] + 7)
        + 6 * pos(tilt - 0.168)
        + 0.017 * pos(speed - 31)
        + 2 * pos(abs(z[:, -1, 44]) - 0.4)
        + 3 * pos(abs(z[:, -1, 1] - 0.02) - 0.06)
        + 0.1 * forearm
        + 0.42 * (forearm > 0)
        + 0.009 * gap
        + 0.4 * ~pad[group, last]
        + 0.014 * (17 - tail)
        + 0.9 * pos(impulse - 0.45)
    )


def fit():
    active = np.delete(np.arange(len(START)), [24, 25, 28])
    width = (HIGH - LOW) * 0.044
    width[20:26] *= 1.65
    width[26:] *= 2.15
    width[:7] *= 1.3
    search = cma.CMAEvolutionStrategy(
        np.zeros(len(active)),
        0.34,
        {
            "popsize": 34,
            "seed": 975,
            "verbose": -9,
            "verb_log": 0,
            "maxstd": 2.4,
        },
    )
    best, action = np.inf, START
    for generation in range(126):
        offsets = search.ask()
        candidates = np.tile(START, (len(offsets), 1))
        candidates[:, active] += np.asarray(offsets) * width[active]
        candidates = np.clip(candidates, LOW, HIGH)
        scores = evaluate(candidates)
        search.tell(offsets, scores)
        i = np.argmin(scores)
        if scores[i] < best:
            best, action = scores[i], candidates[i]
        if generation % 10 == 0 or generation == 125:
            print(generation + 1, best, flush=True)
    return action


def recovery_loss(action, candidates):
    ctrl = np.stack([controls(action[None], 510, r)[0] for r in candidates])
    z, se = simulate(ctrl)
    # Each candidate has the same first 108 steps, through release.
    z, se = z[:, 108:], se[:, 108:]
    tilt = 2 * np.arccos(np.minimum(1, np.abs(z[:, :, 4]))).max(1)
    speed = np.linalg.norm(z[:, -1, 44:50], axis=1)
    palm, wrist = se[:, 9:, -5].max(1), se[:, 9:, -2].max(1)
    reach, _, height = se[:, 110:230, -6:-3].mean(1).T
    return (
        6 * pos(tilt - 0.164)
        + 4 * pos(0.73 - z[:, :, 3].min(1))
        + 1.7 * abs(z[:, -1, 1])
        + 0.64 * speed
        + 35 * pos(palm + 0.084)
        + 8 * pos(wrist + 0.074)
        + 1.3 * pos(0.375 - reach)
        + 2.3 * pos(1.414 - height)
        + 0.015 * pos(abs(z[:, 30:, 50:79]).max((1, 2)) - 23)
        + 1.8 * pos(0.2 - se[:, :, -6].min(1))
    )


def fit_recovery(action):
    rng = np.random.default_rng(411)
    mean = np.r_[sim.p["follow"][:4], -0.405, -0.47, 0, 0, 0, 0.218, 0.062, 0.218, 0.091, 0, 0, 0, -0.095]
    # fmt: off
    scale = np.array([.104, .096, .106, .138, .111, .089, .066, .073, .088, .011, .019, .006, .026, .089, .083, .102, .087])
    low = np.array([-2.96, 1.28, .18, -.19, -.68, -.81, -.20, -.24, -.30, .217, .04, .217, .05, -.23, -.20, -.28, -.315])
    high = np.array([-2.24, 1.84, .91, .52, .06, -.24, .20, .20, .29, .26, .14, .259, .205, .24, .21, .26, .205])
    # fmt: on
    archive, losses = [], []
    for generation in range(13):
        candidates = np.clip(rng.normal(mean, scale, (60, len(mean))), low, high)
        if generation == 0:
            candidates[0] = mean
        archive.extend(candidates)
        losses.extend(recovery_loss(action, candidates))
        order = np.argsort(losses)
        elite = np.asarray(archive)[order[:13]]
        mean = 0.19 * mean + 0.81 * elite.mean(0)
        scale = np.maximum(0.15 * scale + 0.85 * elite.std(0), (high - low) * 0.043)
    return np.asarray(archive)[order[:104]]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--follow-rank",
        type=int,
        choices=range(104),
        default=80,
        metavar="0-103",
        help="Zero-based recovery rank selected by the subsequent full-episode tests",
    )
    options = parser.parse_args()
    action = fit()
    follow = fit_recovery(action)[options.follow_rank]
    result = {"target": 2.8, "action": action.tolist(), "follow": follow.tolist()}
    options.output.write_text(json.dumps(result, allow_nan=False) + "\n")
