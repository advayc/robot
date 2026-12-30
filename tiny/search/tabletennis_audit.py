"""Reproduce the table-tennis return trials from the repository root.

python -m tiny.search.tabletennis_audit
"""

import argparse
import json
from hashlib import sha256
from pathlib import Path

import mujoco as mj
import numpy as np

from tiny import tabletennis as game
from tiny.policies import tabletennis as policy


def check_model(model):
    source = mj.MjModel.from_xml_path(str(game.ARENA / "g1-badminton.xml"))
    assert model.neq == 0 and model.nu == 29
    assert model.jnt_type[0] == model.jnt_type[-1] == mj.mjtJoint.mjJNT_FREE
    assert model.jnt_qposadr[-1] == 36 and model.jnt_dofadr[-1] == 35
    assert np.array_equal(model.opt.gravity, [0, 0, -9.81])
    assert np.array_equal(model.actuator_trnid[:, 0], np.arange(1, 30))
    for attr in (
        "actuator_gainprm",
        "actuator_ctrlrange",
        "actuator_ctrllimited",
        "actuator_forcerange",
        "actuator_forcelimited",
        "actuator_gear",
    ):
        assert np.array_equal(getattr(model, attr), getattr(source, attr)), attr
    # MuJoCo converts the unchanged damping ratio into velocity gains using
    # the inertia of the newly mounted paddle. Position gains stay fixed.
    assert np.array_equal(model.actuator_biasprm[:, :2], source.actuator_biasprm[:, :2])
    for i in range(1, model.body("sports_racket").id):
        assert model.body(i).name == source.body(i).name
        assert np.array_equal(model.body_inertia[i], source.body_inertia[i])
        assert model.body_mass[i] == source.body_mass[i]
    assert model.body("sports_racket").mass[0] == 0.155
    assert model.body("sports_ball").mass[0] == 0.0027
    assert model.geom("table_tennis_ball").size[0] == 0.02


def check_replay(model, trial):
    active, live = game.run(model, trial["case"], record=True)
    passive, held = game.run(model, trial["case"], record=True, passive=True)
    assert active == trial["active"] and passive == trial["passive"]
    assert np.array_equal(live[0], held[0])
    assert np.max(np.abs(live[:, 7:36] - held[:, 7:36])) > 0.5
    for trajectory in live, held:
        assert trajectory.shape == (round(game.DURATION / game.DT) + 1, model.nq)
        assert np.isfinite(trajectory).all()
        for i in (3, 39):
            norm = np.linalg.norm(trajectory[:, i : i + 4], axis=1)
            assert np.max(abs(norm - 1)) < 1e-8
    # The two runs see the same free flight and bounce up to the first hit.
    times = [r["contact"] for r in (active, passive) if r["contact"] is not None]
    if times:
        before = round(min(times) / game.DT) - 1
        assert np.allclose(live[:before, 36:], held[:before, 36:], atol=1e-9, rtol=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--n", type=int, default=128)
    parser.add_argument("--seed", type=int, default=game.SEED)
    parser.add_argument("--output", type=Path, default=Path("artifacts/tiny/data/tabletennis.json"))
    args = parser.parse_args()
    if args.n < 1:
        parser.error("--n must be positive")
    code = Path(policy.__file__).read_bytes()
    model = game.make()
    check_model(model)
    trials = []
    for case in game.cases(args.n, args.seed):
        active = game.run(model, case)
        passive = game.run(model, case, passive=True)
        trials.append(dict(case=case, active=active, passive=passive))
        if len(trials) == 1:
            check_replay(model, trials[0])
        if len(trials) % 8 == 0 or not active["passed"] or passive["returned"]:
            print(
                len(trials),
                "trials,",
                sum(r["active"]["passed"] for r in trials),
                "passes,",
                sum(r["passive"]["returned"] for r in trials),
                "passive returns",
                flush=True,
            )
    if Path(policy.__file__).read_bytes() != code:
        raise RuntimeError("Policy changed during evaluation. Rerun the audit.")
    summary = {
        name: {key: sum(r[name][key] for r in trials) for key in ("passed", "returned", "recovered")}
        for name in ("active", "passive")
    }
    audit = dict(
        sport="tabletennis",
        seed=args.seed,
        n=args.n,
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        mujoco=mj.__version__,
        dt=game.DT,
        duration=game.DURATION,
        repeat_agrees=True,
        summary=summary,
        setup=dict(
            table_m=[2.74, 1.525, 0.76],
            net_top_m=0.9125,
            ball_kg=0.0027,
            ball_radius_m=0.02,
            paddle_kg=0.155,
            paddle_face_radius_m=0.078,
            drag=game.DRAG,
            serve_x_m=1.4,
            feed_bounds=dict(zip(("v", "y", "z", "vz"), zip(game.LOW, game.HIGH))),
            policy_inputs=[
                "elapsed seconds",
                "copy of ready servo commands",
                "initial closing speed in m/s",
                "initial lateral position in m",
            ],
            baseline="Hold the same ready commands from the same starting pose for the same feed.",
            grip="Fixed wrist mount. The grip is not independently controlled.",
        ),
        gates=[
            "Clear the net, bounce once on the near half, touch one paddle face, clear the net again and land on the far half.",
            "No other ball contact before landing. No body contact with the table or net.",
            "A pass requires a return, racket center speed above .25 m/s and recovery.",
            "No body collisions or command or measured joint limit violations on a pass.",
            "Maintain at least two foot pads down. Ankle drift below .01 m, pelvis above .7 m and tilt below .16 rad.",
            "Finish with at least six pads down, base speed norm below .15 and joint pose within .08 rad of the starting stance.",
        ],
        trials=trials,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(audit, allow_nan=False, indent=2) + "\n")
    print(args.output, len(code), "bytes", summary)


if __name__ == "__main__":
    main()
