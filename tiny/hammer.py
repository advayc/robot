"""Drive the nail with the stock AdroitHandHammer-v2 task.

The controller has five smooth phases for descent, finger closure, lift,
swing and recovery. Its only feedback is the nail height from the observation.
The normal environment decides success for all 200 actions. An independent
substep replay checks where contact happened and whether the hand let go.
"""

from pathlib import Path

import gymnasium as gym
import gymnasium_robotics as gr
import mujoco as mj
import numpy as np

from .policies.hammer import f

gym.register_envs(gr)
TASK = "AdroitHandHammer-v2"


def make():
    return gym.make(TASK)


def run(env, seed, policy=f, record=False):
    robot = env.unwrapped
    m, d = robot.model, robot.data
    assert env.spec.max_episode_steps == 200 and robot.frame_skip == 5
    obs, _ = env.reset(seed=seed)
    height = float(obs[-2])
    initial = d.qpos.copy()
    actions = []
    states = []
    hits = []
    for i in range(200):
        a = np.array(policy(i, obs))
        assert a.shape == (26,) and np.max(abs(a)) <= 1.0
        obs, _, done, truncated, info = env.step(a)
        assert not done and truncated == (i == 199)
        actions.append(a)
        states.append((d.qpos.copy(), d.qvel.copy()))
        hits.append(bool(info["success"]))
    target = robot.target_obj_site_id
    goal = robot.goal_site_id
    err = float(np.linalg.norm(d.site_xpos[goal] - d.site_xpos[target]))
    assert hits[-1] == (err < 0.01)

    # Replay the very same controls to inspect individual 2 ms contacts.
    env.reset(seed=seed)
    assert np.array_equal(d.qpos, initial)
    head = m.geom("head").id
    grip = m.geom("handle").id
    board = m.geom("board").id
    nail = m.body("nail").id
    table = m.body("table").id
    hand_geoms = {i for i in range(m.ngeom) if m.geom(i).name.startswith("C_")}
    impact = None
    lift = None
    bad = False
    board_hits = 0
    grip_gaps = 0
    high = 0.0
    peak = 0.0
    steps = 0
    frames = [initial] if record else None
    dt = m.opt.timestep
    normal = np.zeros(6)
    prev = d.geom_xpos[head].copy()
    speed = 0.0
    for action, (q, v) in zip(actions, states):
        d.ctrl[:] = robot.act_mean + action * robot.act_rng
        for _ in range(robot.frame_skip):
            mj.mj_step(m, d)
            p = d.geom_xpos[head]
            high = max(high, float(p[2]))
            peak = max(peak, float(np.abs(d.qvel[:26]).max()))
            loaded = False
            for j, (a, b) in enumerate(d.contact.geom):
                if grip == a or grip == b:
                    if int(a + b - grip) in hand_geoms:
                        mj.mj_contactForce(m, d, j, normal)
                        loaded = loaded or normal[0] > 1e-5
                if head == a or head == b:
                    other = int(a + b - head)
                    if m.geom_bodyid[other] == nail and impact is None:
                        impact = steps * dt
                        speed = float(np.linalg.norm(p - prev) / dt)
                    board_hits += int(other == board)
                    if lift is not None and m.geom_bodyid[other] == table:
                        bad = True
                elif m.geom_bodyid[a] == nail or m.geom_bodyid[b] == nail:
                    bad = True
            if lift is None and p[2] > 0.065 and steps > 50:
                lift = steps * dt
            if lift is not None and not loaded:
                grip_gaps += 1
            if record:
                frames.append(d.qpos.copy())
            prev = p.copy()
            steps += 1
        mj.mj_rnePostConstraint(m, d)
        assert np.array_equal(d.qpos, q) and np.array_equal(d.qvel, v)
    held = bool(lift is not None and not grip_gaps and d.xpos[robot.obj_body_id, 2] > 0.08)
    clean = bool(held and impact is not None and not bad and not board_hits)
    row = dict(
        seed=seed,
        height=height,
        passed=hits[-1],
        held=bool(all(hits[-8:])),
        first=next((i + 1 for i, ok in enumerate(hits) if ok), None),
        final_error=err,
        grip=held,
        lift=lift,
        contact=impact,
        impact_speed=speed,
        board_contacts=board_hits,
        grip_gaps=grip_gaps,
        clean=clean,
        final_height=float(d.xpos[robot.obj_body_id, 2]),
        peak_height=high,
        peak_speed=peak,
        depth=float(d.qpos[26]),
    )
    return (row, np.asarray(frames)) if record else row


def main():
    import argparse
    import json
    from hashlib import sha256

    from .policies import hammer

    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seed", type=int, default=812400)
    p.add_argument("--n", type=int, default=1024)
    p.add_argument("--output", type=Path, default=Path("artifacts/tiny/data/hammer.json"))
    args = p.parse_args()
    path = Path(hammer.__file__)
    src = path.read_bytes()
    env = make()
    rows = []
    try:
        for i in range(args.seed, args.seed + args.n):
            row = run(env, i)
            rows.append(row)
            if not row["clean"] or not row["held"]:
                print("Review", row, flush=True)
            if len(rows) % 64 == 0:
                print(
                    len(rows), sum(r["passed"] for r in rows), sum(r["clean"] for r in rows), flush=True
                )
        row, q = run(env, args.seed, record=True)
        assert row == rows[0] and q.shape == (1001, 33)
    finally:
        env.close()
    assert path.read_bytes() == src
    summary = {k: sum(row[k] for row in rows) for k in ("passed", "held", "grip", "clean")}
    for k in ("height", "final_error", "depth", "impact_speed", "peak_speed", "peak_height"):
        summary[k] = np.percentile([r[k] for r in rows], [0, 50, 100]).tolist()
    report = dict(
        sport="hammer",
        environment=TASK,
        seed=args.seed,
        n=args.n,
        mujoco=mj.__version__,
        policy_bytes=len(src),
        policy_sha256=sha256(src).hexdigest(),
        summary=summary,
        trials=[dict(case=r["seed"], active=r) for r in rows],
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=1, allow_nan=False) + "\n")
    print(summary)


if __name__ == "__main__":
    main()
