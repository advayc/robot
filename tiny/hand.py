"""A compact goal-conditioned controller in the stock HandReach-v3 benchmark.

Four local affine maps turn the thumb target into twenty motor commands.
The ring finger also gets six quadratic terms. The seventeenth row holds the hand
against gravity. The two wrist motors use steps of 1/138, the others 1/46.
The goal's y coordinates identify a moving finger or the built-in hold task.
A smooth ramp over twenty steps eases into the selected pose. The controller
has 460 packed coefficients and needs just the goal and step index.

See https://robotics.farama.org/envs/shadow_dexterous_hand/reach/
"""

from pathlib import Path

import gymnasium as gym
import gymnasium_robotics as gr
import numpy as np

from .policies.hand import f

gym.register_envs(gr)
TASK = "HandReach-v3"
KINDS = ("index", "middle", "ring", "little", "hold")


def make():
    return gym.make(TASK)


def run(env, seed, policy=f, record=False):
    obs, _ = env.reset(seed=int(seed))
    goal = obs["desired_goal"].copy()
    start = obs["achieved_goal"].copy()
    moving = np.linalg.norm((goal - start).reshape(5, 3)[:4], axis=1)
    index = int(moving.argmax()) if moving.any() else 4
    base = env.unwrapped
    q = [base.data.qpos.copy()] if record else None
    errors, hits, tips = [], [], []
    peak_speed = 0.0
    for t in range(env.spec.max_episode_steps):
        action = np.asarray(policy(t, obs["observation"], obs["achieved_goal"], goal))
        assert action.shape == env.action_space.shape and np.all(np.abs(action) <= 1.0)
        obs, _, done, truncated, info = env.step(action)
        err = float(np.linalg.norm(obs["achieved_goal"] - goal))
        hit = bool(info["is_success"])
        assert hit == (err < base.distance_threshold)
        errors.append(err)
        hits.append(hit)
        peak_speed = max(peak_speed, float(abs(obs["observation"][24:48]).max()))
        if record:
            q.append(base.data.qpos.copy())
            tips.append(obs["achieved_goal"].copy())
        if done or truncated:
            break
    assert len(hits) == 50 and truncated and not done
    row = dict(
        seed=int(seed),
        finger=KINDS[index],
        index=index,
        start=start.tolist(),
        goal=goal.tolist(),
        passed=hits[-1],
        held=all(hits[-8:]),
        error=errors[-1],
        best=min(errors),
        peak_speed=peak_speed,
        first=next((j + 1 for j, ok in enumerate(hits) if ok), None),
    )
    return (row, np.array(q), np.array(errors), np.array(tips)) if record else row


def main():
    import argparse
    import hashlib

    from .policies import hand
    from .reports import write_gym

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=792200)
    parser.add_argument("--n", type=int, default=1024)
    parser.add_argument("--out", type=Path, default=Path("artifacts/tiny/data/hand.json"))
    args = parser.parse_args()
    if args.n < 1:
        parser.error("--n must be positive")
    source = Path(hand.__file__)
    code = source.read_bytes()
    env = make()
    try:
        assert env.unwrapped.distance_threshold == 0.01
        assert env.unwrapped.reward_type == "sparse"
        rows = []
        for j in range(args.n):
            rows.append(run(env, args.seed + j))
            if len(rows) % 128 == 0 or len(rows) == args.n:
                print(len(rows), sum(r["passed"] for r in rows), sum(r["held"] for r in rows), flush=True)
        for kind in KINDS:
            subset = [r for r in rows if r["finger"] == kind]
            if not subset:
                continue
            print(kind, sum(r["passed"] for r in subset), "/", len(subset))
            row, q, errors, tips = run(env, subset[0]["seed"], record=True)
            assert row == subset[0] and q.shape == (51, 24) and np.isfinite(q).all()
            assert np.allclose(errors, np.linalg.norm(tips - row["goal"], axis=1))
            assert row["held"] == bool((errors[-8:] < 0.01).all())
    finally:
        env.close()
    if source.read_bytes() != code:
        raise RuntimeError("Policy changed during the audit. Rerun it.")
    write_gym(args.out, "hand", TASK, rows, code)
    print(TASK, args.out, len(code), "bytes", hashlib.sha256(code).hexdigest())


if __name__ == "__main__":
    main()
