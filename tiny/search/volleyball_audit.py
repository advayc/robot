"""Paired full-length trials. Run from the repo root with
python -m tiny.search.volleyball_audit
"""

import argparse
import hashlib
import json
from pathlib import Path

import mujoco as mj
import numpy as np

from tiny import volleyball as game
from tiny.policies import volleyball as policy


def check_model(m):
    """Check that the G1 remains free, with the original 29 bounded servos."""
    source = mj.MjModel.from_xml_path(str(game.ARENA / "g1-basketball-dribble.xml"))
    assert m.nq == 43 and m.nu == 29 and not m.neq
    assert m.opt.timestep == source.opt.timestep
    assert m.jnt_type[0] == m.jnt_type[-1] == mj.mjtJoint.mjJNT_FREE
    assert m.jnt_qposadr[-1] == 36 and m.jnt_dofadr[-1] == 35
    assert np.array_equal(m.opt.gravity, (0, 0, -9.81))
    assert np.array_equal(m.actuator_trnid[:, 0], np.arange(1, 30))
    for key in (
        "ctrlrange",
        "forcerange",
        "forcelimited",
        "ctrllimited",
        "trnid",
        "gear",
        "gainprm",
        "biasprm",
    ):
        attr = "actuator_" + key
        assert np.array_equal(getattr(m, attr), getattr(source, attr)), attr
    assert np.array_equal(m.dof_damping[:35], source.dof_damping[:35])
    for i in range(1, m.body("sports_ball").id):
        assert m.body(i).name == source.body(i).name
        assert m.body_mass[i] == source.body_mass[i]
    assert m.body("sports_ball").mass[0] == game.MASS
    assert m.geom("sports_ball").size[0] == game.RADIUS


def check_drop(m):
    """An unforced drop away from the robot must lose energy on rebound."""
    height = 1.5
    d = game.reset(m, dict(x=3.0, y=1.0, z=height + game.RADIUS, v=0.0, vz=0.0))
    rebound = 0.0
    for _ in range(round(1.5 / m.opt.timestep)):
        mj.mj_step(m, d)
        if d.qvel[37] > 0:
            rebound = max(rebound, float(d.qpos[38]) - game.RADIUS)
    assert 0 < rebound < height and np.allclose(d.qpos[36:38], (3.0, 1.0))
    return dict(drop_m=height, rebound_m=rebound)


def check_replay(m, first):
    active, live = game.run(m, first["case"], record=True)
    passive, held = game.run(m, first["case"], record=True, passive=True)
    assert active == first["active"] and passive == first["passive"]
    assert np.array_equal(live[0], held[0])
    assert np.max(abs(live[:, 7:36] - held[:, 7:36])) > 0.5
    for trace in live, held:
        assert trace.shape == (round(game.DURATION / m.opt.timestep) + 1, m.nq)
        assert np.isfinite(trace).all()
        for offset in 3, 39:
            norm = np.linalg.norm(trace[:, offset : offset + 4], axis=1)
            assert np.max(abs(norm - 1)) < 1e-8
    hits = [r["hit"] for r in (active, passive) if r["hit"] is not None]
    if hits:
        before = int(min(hits) / m.opt.timestep) - 1
        assert np.allclose(live[:before, 36:], held[:before, 36:], atol=1e-10, rtol=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--n", type=int, default=128)
    parser.add_argument("--seed", type=int, default=741623)
    parser.add_argument("--output", type=Path, default=Path("artifacts/tiny/data/volleyball.json"))
    args = parser.parse_args()
    if args.n < 1:
        parser.error("--n must be positive")
    source = Path(policy.__file__)
    code = source.read_bytes()
    model = game.make()
    check_model(model)
    drop = check_drop(model)
    # A quicker leg extension previously unloaded all eight pads for one tick.
    # Exercise that feed separately from the independent sample.
    regression = game.run(model, game.cases(n=98, seed=741000)[97])
    assert regression["passed"] and regression["min_pads"] > 0
    trials = []
    for case in game.cases(n=args.n, seed=args.seed):
        active = game.run(model, case)
        passive = game.run(model, case, passive=True)
        trials.append(dict(case=case, active=active, passive=passive))
        if len(trials) % 16 == 0:
            print(
                len(trials),
                "trials,",
                sum(r["active"]["passed"] for r in trials),
                "successful",
                flush=True,
            )
    check_replay(model, trials[0])
    if source.read_bytes() != code:
        raise RuntimeError("Policy changed during evaluation. Rerun the audit.")
    stats = {
        name: {key: sum(row[name][key] for row in trials) for key in ("passed", "returned", "recovered")}
        for name in ("active", "passive")
    }
    audit = dict(
        sport="volleyball",
        seed=args.seed,
        n=args.n,
        policy_bytes=len(code),
        policy_sha256=hashlib.sha256(code).hexdigest(),
        mujoco=mj.__version__,
        dt=model.opt.timestep,
        duration=game.DURATION,
        repeat_agrees=True,
        summary=stats,
        floor_check=drop,
        foot_support_regression=dict(seed=741000, index=97, active=regression),
        setup=dict(
            net_m=game.NET,
            court_half_m=[game.HALF_LENGTH, game.HALF_WIDTH],
            mass_kg=game.MASS,
            radius_m=game.RADIUS,
            drag_per_s=game.DRAG,
            policy_inputs=[
                "elapsed time",
                "reset servo vector",
                "initial x",
                "initial closing speed",
                "initial y",
                "initial lateral speed",
            ],
            baseline="Hold the same reset servo vector for the whole trial.",
        ),
        gates=[
            "Clear the net inbound, contact both arms in one episode, then clear the net outbound.",
            "No ball contacts except the forearm, wrist or hand collision hulls before landing.",
            "Ball entirely in bounds at first floor contact on the far court.",
            "No overlapping hand hulls, continuous foot support, horizontal ankle drift < .02 m.",
            "Whole run pelvis >= .68 m and tilt <= .25 rad.",
            "Finish at >= .74 m, tilt < .15 rad, base velocity norm < .1 and >= 6 pads down.",
        ],
        trials=trials,
    )
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(audit, allow_nan=False, indent=2) + "\n")
    print(args.output, len(code), "bytes", stats)


if __name__ == "__main__":
    main()
