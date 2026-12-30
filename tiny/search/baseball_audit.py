"""Reproduce paired G1 batting trials with python -m tiny.search.baseball_audit."""

import argparse
import hashlib
import json
from pathlib import Path

import mujoco as mj
import numpy as np

from tiny import baseball as game
from tiny.policies import baseball as policy


def check_model(m):
    """Only the two left hand grip constraints are allowed. Both bases are free."""
    source = mj.MjModel.from_xml_path(str(game.SOURCE))
    assert m.nq == 43 and m.nv == 41 and m.nu == 29 and m.neq == 2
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
    for i in range(1, m.body("sports_bat").id):
        assert m.body(i).name == source.body(i).name
        for attr in ("mass", "inertia", "ipos", "iquat"):
            assert np.array_equal(getattr(m.body(i), attr), getattr(source.body(i), attr))
    bat = m.body("sports_bat").id
    assert m.body_parentid[bat] == m.body("right_wrist_yaw_link").id
    assert m.body_mass[bat] == game.BAT_MASS and m.body_jntnum[bat] == 0
    assert m.site("tip").pos[2] == game.LENGTH
    for i in range(2):
        assert m.eq_type[i] == mj.mjtEq.mjEQ_CONNECT and m.eq_active0[i]
        assert m.eq_objtype[i] == mj.mjtObj.mjOBJ_SITE
        assert m.site_bodyid[m.eq_obj1id[i]] == m.body("left_wrist_yaw_link").id
        assert m.site_bodyid[m.eq_obj2id[i]] == bat
    assert m.body("sports_ball").mass[0] == game.MASS
    assert m.geom("sports_ball").size[0] == game.RADIUS
    assert np.all(m.dof_damping[35:38] == game.DRAG * game.MASS)


def check_barrel(m):
    """Measure the barrel's restitution in isolation at several impact phases."""
    pair = np.flatnonzero(
        (m.pair_geom1 == m.geom("bat_barrel").id) & (m.pair_geom2 == m.geom("sports_ball").id)
    ).item()
    ref, imp, friction = [game._vec(a[pair]) for a in (m.pair_solref, m.pair_solimp, m.pair_friction)]
    # This stationary coupon is only for the contact-material test.
    sample = mj.MjModel.from_xml_string(f"""
        <mujoco>
          <option timestep="{m.opt.timestep}" gravity="0 0 0"/>
          <worldbody>
            <geom name="barrel" type="capsule" size="{game.BARREL_RADIUS} .0915"/>
            <body><freejoint/>
              <geom name="ball" type="sphere" size="{game.RADIUS}" mass="{game.MASS}"/>
            </body>
          </worldbody>
          <contact>
            <pair geom1="barrel" geom2="ball" condim="3"
                  solref="{ref}" solimp="{imp}" friction="{friction}"/>
          </contact>
        </mujoco>""")
    cor = []
    speeds = [10, 15, 20, 25]
    for speed in speeds:
        for phase in np.arange(8) / 8:
            d = mj.MjData(sample)
            d.qpos[0] = game.BARREL_RADIUS + game.RADIUS + (2 + phase) * speed * m.opt.timestep
            d.qvel[0] = -speed
            mj.mj_step(sample, d, nstep=40)
            assert 0 < d.qvel[0] < speed and not d.ncon
            cor.append(float(d.qvel[0] / speed))
    return dict(speeds_mps=speeds, phases_per_speed=8, restitution_min=min(cor), restitution_max=max(cor))


def check_replay(m, first):
    active, live = game.run(m, first["case"], record=True)
    passive, held = game.run(m, first["case"], record=True, passive=True)
    assert active == first["active"] and passive == first["passive"]
    assert np.array_equal(live[0], held[0])
    assert np.max(abs(live[:, 7:36] - held[:, 7:36])) > 0.5
    for trace in live, held:
        assert trace.shape == (round(game.DURATION / m.opt.timestep) + 1, m.nq)
        assert np.isfinite(trace).all()
        for start in 3, 39:
            norm = np.linalg.norm(trace[:, start : start + 4], axis=1)
            assert np.max(abs(norm - 1)) < 1e-8
    hits = [r["hit"] for r in (active, passive) if r["hit"] is not None]
    if hits:
        before = round(min(hits) / m.opt.timestep)
        assert np.allclose(live[:before, 36:], held[:before, 36:], atol=1e-10, rtol=0)


def check_equivalence(m, trials, original, candidate):
    """Compare both policies at every servo update on every recorded pitch."""
    ticks = 0
    digest = hashlib.sha256()

    def compare(t, a, *inputs):
        nonlocal ticks
        reference = a.copy()
        original(t, reference, *inputs)
        candidate(t, a, *inputs)
        if a.tobytes() != reference.tobytes():
            raise AssertionError(f"Servo mismatch on pitch {index} at {t:.4f} s")
        digest.update(a.astype("<f8", copy=False).tobytes())
        ticks += 1

    for index, trial in enumerate(trials):
        row = game.run(m, trial["case"], policy=compare)
        if row != trial["active"]:
            raise AssertionError(f"Changed outcome on pitch {index}")
        if (index + 1) % 16 == 0:
            print(index + 1, "matched pitches,", ticks, "matched commands", flush=True)
    assert ticks == len(trials) * len(range(0, round(game.DURATION / game.DT), game.CONTROL_STEPS))
    return dict(
        episodes=len(trials),
        control_ticks=ticks,
        float64_targets=ticks * m.nu,
        mismatches=0,
        commands_sha256_le_f64=digest.hexdigest(),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--n", type=int, default=128)
    parser.add_argument("--seed", type=int, default=game.SEED)
    parser.add_argument("--output", type=Path, default=Path("artifacts/tiny/data/baseball.json"))
    args = parser.parse_args()
    if args.n < 1:
        parser.error("--n must be positive")
    source = Path(policy.__file__)
    code = source.read_bytes()
    model = game.make()
    check_model(model)
    material = check_barrel(model)
    print("Barrel rebound check", material, flush=True)
    trials = []
    for case in game.cases(n=args.n, seed=args.seed):
        active = game.run(model, case)
        passive = game.run(model, case, passive=True)
        trials.append(dict(case=case, active=active, passive=passive))
        if len(trials) == 1:
            check_replay(model, trials[0])
        if not active["passed"]:
            print("Missed", len(trials) - 1, active, flush=True)
        if len(trials) % 16 == 0:
            print(
                len(trials),
                "trials,",
                sum(r["active"]["passed"] for r in trials),
                "successful",
                flush=True,
            )
    if source.read_bytes() != code:
        raise RuntimeError("Policy changed during evaluation. Rerun the audit.")
    stats = {
        name: {
            key: sum(row[name][key] for row in trials)
            for key in ("passed", "fair", "driven", "held", "recovered")
        }
        for name in ("active", "passive")
    }
    audit = dict(
        sport="baseball",
        seed=args.seed,
        n=args.n,
        policy_bytes=len(code),
        policy_sha256=hashlib.sha256(code).hexdigest(),
        mujoco=mj.__version__,
        dt=model.opt.timestep,
        duration=game.DURATION,
        repeat_agrees=True,
        summary=stats,
        barrel_check=material,
        setup=dict(
            bat_length_m=game.LENGTH,
            bat_mass_kg=game.BAT_MASS,
            ball_radius_m=game.RADIUS,
            ball_mass_kg=game.MASS,
            drag_per_s=game.DRAG,
            grip="Rigid right wrist mount and two compliant left hand grip constraints.",
            pitch="Front tosses at 8.5 to 15.5 m/s into a 110 by 128 mm practice window.",
            policy_inputs=[
                "elapsed time",
                "reset servo vector",
                "launch x, y, z",
                "closing, lateral, vertical speed at launch",
                "live base y velocity",
            ],
            baseline="Hold the same reset servo vector for the whole trial.",
        ),
        gates=[
            "One barrel contact episode .565 to .748 m from the knob. No other hits or self collisions.",
            "Exit and first landing within the forward 90 degree fair sector.",
            "Bat speed above 4 m/s at the sweet spot, first landing at least 4 m downfield.",
            "Grip center error < .0025 m and shaft misalignment < .12 rad throughout.",
            "Continuous foot support, horizontal pad drift < .045 m, pelvis > .66 m and tilt < .18 rad.",
            "Finish above .71 m, tilt < .09 rad, base velocity norm < .08 and at least 6 pads down.",
        ],
        trials=trials,
    )
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(audit, allow_nan=False, indent=2) + "\n")
    print(args.output, len(code), "bytes", stats)


if __name__ == "__main__":
    main()
