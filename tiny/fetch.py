"""Run the installed Gymnasium Robotics environment, including its usual action clipping."""

import gymnasium as gym
import gymnasium_robotics as gr
import numpy as np

from .policies.fetch import f

gym.register_envs(gr)
TASK = "FetchPickAndPlace-v4"


def make():
    return gym.make(TASK)


def run(env, seed, policy=f, record=False):
    obs, _ = env.reset(seed=int(seed))
    start = obs["achieved_goal"].copy()
    goal = obs["desired_goal"].copy()
    base = env.unwrapped
    q = [base.data.qpos.copy()] if record else None
    gaps, errors, hits, heights = [], [], [], []
    for t in range(env.spec.max_episode_steps):
        x = obs["observation"]
        u = np.array(policy(t, x, obs["achieved_goal"], goal))
        obs, reward, done, truncated, info = env.step(u)
        if record:
            q.append(base.data.qpos.copy())
        gaps.append(float(sum(obs["observation"][9:11])))
        errors.append(float(np.linalg.norm(obs["achieved_goal"] - goal)))
        heights.append(float(obs["achieved_goal"][2]))
        hits.append(bool(info["is_success"]))
        if done or truncated:
            break
    assert len(hits) == 50 and truncated and not done
    row = dict(
        seed=int(seed),
        start=start.tolist(),
        goal=goal.tolist(),
        passed=hits[-1],
        held=all(hits[-8:]),
        error=errors[-1],
        peak_lift=max(heights) - float(start[2]),
        min_grip=min(gaps[15:]),
        first=next((i + 1 for i, x in enumerate(hits) if x), None),
    )
    return (row, np.array(q), np.array(errors), np.array(heights)) if record else row


if __name__ == "__main__":
    import argparse
    import time
    from pathlib import Path

    from .reports import snippet, write_gym

    p = argparse.ArgumentParser()
    p.add_argument("--seed", type=int, default=710000)
    p.add_argument("--n", type=int, default=1024)
    p.add_argument("--out", type=Path, default=Path("artifacts/tiny/data/fetch.json"))
    args = p.parse_args()
    if args.n < 1:
        p.error("Choose at least one reset")
    code = snippet("fetch")
    env = make()
    rows = []
    start = time.time()
    for j in range(args.n):
        rows.append(run(env, args.seed + j))
        if len(rows) % 64 == 0 or j == args.n - 1:
            print(
                len(rows),
                sum(r["passed"] for r in rows),
                sum(r["held"] for r in rows),
                max(r["error"] for r in rows),
                time.time() - start,
                flush=True,
            )
    env.close()
    write_gym(args.out, "fetch", TASK, rows, code)
