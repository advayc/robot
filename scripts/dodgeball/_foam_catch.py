"""Benign foam dodgeball receiving curriculum: passive short vertical release.

Actual articulated original 2ms G1 high-gain pose-controller (NOT the official
5ms learned velocity actor). The free soft-ball proxy is released above a
voluntary prepared hand cradle from an explicit scenario setup, with zero
initial velocity and normal gravity. No aimed throw, attachment, weld, ball
teleport during the measured receive, external force or hardware control.
"""

import argparse
import hashlib
import json
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco as mj
import numpy as np
from scipy.optimize import minimize

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".cache/g1-dodgeball-defense"
OUT.mkdir(exist_ok=True, parents=True)
SPEC = json.loads((ROOT / "public/embodiments/g1.json").read_text())
R = 0.0889
M = 0.140


def model_from(source):
    r = ET.parse(source).getroot()
    assert r.find("option").get("timestep") == ".002"
    wb = r.find("worldbody")
    # Keep the exact verified G1 + original conservative hand hulls and floor.
    hoop = wb.find('body[@name="sports_hoop"]')
    if hoop is not None:
        wb.remove(hoop)
    body = wb.find('body[@name="sports_ball"]')
    body.set("pos", f"3 0 {R}")
    g = body.find('geom[@name="sports_ball"]')
    g.set("size", str(R))
    g.set("mass", str(M))
    g.set("rgba", ".98 .64 .12 1")
    g.set("solref", ".035 .65")
    g.set("solimp", ".8 .95 .001")
    inertia = body.find("inertial")
    if inertia is not None:
        inertia.set("mass", str(M))
        inertia.set("diaginertia", " ".join([str(0.4 * M * R * R)] * 3))
    contact = r.find("contact")
    if contact is not None:
        for item in list(contact):
            if item.tag == "pair" and "sports_ball" in (item.get("geom1"), item.get("geom2")):
                item.set("solref", ".035 .65")
                item.set("solimp", ".8 .95 .001")
    key = r.find("keyframe/key")
    a = key.get("qpos").split()
    key.set("qpos", " ".join(a[:36] + ["3", "0", str(R), "1", "0", "0", "0"]))
    xml = ET.tostring(r, encoding="unicode")
    m = mj.MjModel.from_xml_string(xml)
    assert (m.nq, m.nv, m.nu, m.neq) == (43, 41, 29, 0)
    assert m.opt.timestep == 0.002 and np.allclose(m.opt.gravity, [0, 0, -9.81])
    return m, xml


def make_trial(m, *, protocol, wrist_allowed=False):
    """Bind the solver and its independent placement data to one experiment."""
    active = protocol == "active"
    aligned = protocol == "aligned"
    wrist_labels = set()
    d = mj.MjData(m)
    k = mj.MjData(m)
    ball = m.geom("sports_ball").id
    floor = m.geom("floor").id
    hand_geoms = [m.geom(f"{side}_rubber_hand_contact").id for side in ("left", "right")]
    q = m.joint("sports_ball_free").qposadr[0]
    v = m.joint("sports_ball_free").dofadr[0]
    assert m.geom_size[ball, 0] == R and m.body_mass[m.geom_bodyid[ball]] == M
    assert np.all(m.actuator_forcelimited)
    force_limits = np.max(np.abs(m.actuator_forcerange), axis=1)
    act = {m.actuator(i).name: i for i in range(m.nu)}
    home = np.array(SPEC["home"])
    assert [m.actuator(i).name for i in range(m.nu)] == SPEC["actuatorNames"]
    assert np.allclose(m.actuator_gainprm[:, 0], SPEC["kp"])

    def geom_label(g):
        name = m.geom(g).name
        return name if active else f"{name or 'unnamed'}[{g}]@{m.body(m.geom_bodyid[g]).name}"

    if not active:
        wrist_body_ids = {m.body(s + "_wrist_yaw_link").id for s in ("left", "right")}
        wrist_labels = {
            geom_label(g)
            for g in range(m.ngeom)
            if m.geom_bodyid[g] in wrist_body_ids and g not in hand_geoms and m.geom_contype[g] != 0
        }
        assert len(wrist_labels) == 2
    feet = {m.geom(name).id for side in ("left", "right") for name in SPEC["footGroups"][side]}

    def tilt():
        return float(2 * np.arcsin(min(1, np.hypot(d.qpos[4], d.qpos[5]))))

    def contacts():
        hands = set()
        pads = set()
        floor_ball = False
        other = set()
        for c in d.contact[: d.ncon]:
            a, b = c.geom1, c.geom2
            if ball in (a, b):
                otherid = b if a == ball else a
                if otherid in hand_geoms:
                    hands.add(otherid)
                elif otherid == floor:
                    floor_ball = True
                else:
                    other.add(geom_label(otherid))
            if floor in (a, b):
                g = b if a == floor else a
                if g in feet:
                    pads.add(g)
        return len(hands), len(pads), floor_ball, other

    def pose(params):
        p, e, roll, wr, hip = params[:5]
        wp, wy = params[5:] if len(params) == 7 else (0.0, 0.0)
        target = home.copy()
        for side, sign in [("left", 1), ("right", -1)]:
            for n, value in [
                ("shoulder_pitch", p),
                ("elbow", e),
                ("shoulder_roll", sign * roll),
                ("shoulder_yaw", 0),
                ("wrist_roll", sign * wr),
                ("wrist_pitch", wp),
                ("wrist_yaw", sign * wy),
                ("hip_pitch", -hip),
                ("knee", 2 * hip),
                ("ankle_pitch", -hip),
            ]:
                target[act[side + "_" + n + "_joint"]] = value
        return target

    def ready(params):
        target = pose(params)
        mj.mj_resetDataKeyframe(m, d, 0)
        d.qpos[q : q + 3] = [3, 0, R]
        d.ctrl[:] = home
        for _ in range(1500):
            mj.mj_step(m, d)
        old = d.ctrl.copy()
        for i in range(1, 1501):
            t = min(1, i / 1000)
            blend = t**3 * (10 + t * (-15 + 6 * t))
            d.ctrl[:] = old + (target - old) * blend
            mj.mj_step(m, d)
        return (d.qpos[2] > 0.72 and tilt() < 0.15 and contacts()[1] == 8), target

    def placement():
        # Kinematic geometry query in separate data. No dynamics modified.
        k.qpos[:] = d.qpos
        k.qvel[:] = d.qvel
        k.ctrl[:] = d.ctrl
        mj.mj_forward(m, k)
        mid = k.geom_xpos[hand_geoms].mean(0)

        def distance(xz):
            k.qpos[q : q + 3] = [xz[0], 0, xz[1]]
            mj.mj_forward(m, k)
            distances = []
            normal_z = []
            normal_x = []
            for g in hand_geoms:
                segment = np.zeros(6)
                dist = mj.mj_geomDistance(m, k, g, ball, 0.8, segment)
                normal = k.qpos[q : q + 3] - segment[:3]
                normal /= max(1e-9, np.linalg.norm(normal))
                distances.append(dist)
                normal_z.append(normal[2])
                normal_x.append(normal[0])
            return np.array(distances), np.array(normal_z), np.array(normal_x)

        def objective(xz):
            dis, nz, nx = distance(xz)
            return float(
                np.sum((dis + 0.00025) ** 2) * 100
                + np.sum(np.maximum(0, 0.35 - nz) ** 2) * 0.05
                + np.mean(nx) ** 2 * 0.02
            )

        opt = minimize(
            objective,
            [mid[0] + 0.025, mid[2] + 0.09],
            bounds=[(mid[0] - 0.15, mid[0] + 0.18), (mid[2] - 0.02, mid[2] + 0.19)],
            method="Nelder-Mead",
            options={"maxiter": 100, "xatol": 1e-6},
        )
        dis, nz, nx = distance(opt.x)
        return opt.x, dis, nz, nx

    def check_targets(desired, tolerance):
        assert np.all(desired >= m.actuator_ctrlrange[:, 0] - tolerance)
        assert np.all(desired <= m.actuator_ctrlrange[:, 1] + tolerance)

    def trial(params, drop, offset=(0.0, 0.0), *, feedback=None, alignment=None, closing=None):
        def rejected(reason):
            return {"params": params, "drop": drop, "passed": False, "reason": reason}, []

        good, target = ready(params)
        if not good:
            return rejected("ready stance invalid")
        xz, dis, nz, nx = placement()
        # Last explicit setup of the free ball before measuring the receive.
        d.qpos[q : q + 3] = [xz[0] + offset[0], offset[1], xz[1] + drop]
        d.qpos[q + 3 : q + 7] = [1, 0, 0, 0]
        d.qvel[v : v + 6] = 0
        mj.mj_forward(m, d)
        start = d.qpos[q : q + 3].copy()
        hands, _, ground, other = contacts()
        # The historical active protocol checks only palms and floor at release.
        if hands or ground or (not active and other):
            return rejected("release starts with contact")
        if active:
            close, close_time = closing
        correction = np.zeros(m.nu) if aligned else None
        if alignment is not None:
            assert aligned
            scale, ramp = alignment
            # Use privileged measured displacement from the cradle. The Jacobian
            # correction only affects arm targets, leaving ball and free base untouched.
            delta = np.array([start[0] - xz[0], start[1], 0.0]) * scale
            assert np.linalg.norm(delta) < 0.012
            for side, g in zip(("left", "right"), hand_geoms):
                jp = np.zeros((3, m.nv))
                jr = np.zeros((3, m.nv))
                mj.mj_jacGeom(m, d, jp, jr, g)
                aids = [
                    act[side + "_" + n + "_joint"]
                    for n in ("shoulder_pitch", "shoulder_roll", "elbow", "wrist_pitch")
                ]
                dofs = [m.jnt_dofadr[m.actuator_trnid[aid, 0]] for aid in aids]
                dp = np.linalg.lstsq(jp[:, dofs], delta, rcond=0.04)[0]
                correction[aids] = np.clip(dp, -0.035, 0.035)
        first = first_dual = None
        dual = longest = last = floor_ticks = 0
        minz = 2
        peak = force = 0.0
        other = set()
        trace = []
        t0 = d.time
        for i in range(1500 if wrist_allowed else 1000):
            desired = target.copy()
            if active:
                # Closing starts after measured bilateral contact, with the original force caps.
                if first_dual is not None:
                    t = min(1.0, ((i - first_dual) * 0.002) / close_time)
                    b = t**3 * (10 + t * (-15 + 6 * t))
                    desired[act["left_shoulder_roll_joint"]] -= close * b
                    desired[act["right_shoulder_roll_joint"]] += close * b
                check_targets(desired, 1e-9)
            if alignment is not None:
                w = min(1.0, (i + 1) * 0.002 / ramp)
                w = w * w * (3 - 2 * w)
                desired += correction * w
                check_targets(desired, 1e-10)
            if feedback is not None and first_dual is not None:
                gain, roll = feedback
                # Privileged simulation-only ball and cradle state, actual
                # physical contact triggers the finite arm correction.
                w = min(1.0, (i - first_dual) * 0.002 / 0.16)
                w = w * w * (3 - 2 * w)
                err = float(d.qpos[q] - (xz[0] - 0.012))
                bend = np.clip(gain * err, -0.08, 0.08) * w
                for side, sign in [("left", 1), ("right", -1)]:
                    desired[act[side + "_wrist_pitch_joint"]] += bend
                    desired[act[side + "_shoulder_roll_joint"]] -= sign * roll * w
                check_targets(desired, 1e-10)
            d.ctrl[:] = desired
            mj.mj_step(m, d)
            hands, pads, ground, names = contacts()
            floor_ticks += ground
            other.update(names)
            if hands and first is None:
                first = float(d.time - t0)
            if hands == 2:
                if first_dual is None:
                    first_dual = i
                dual += 1
                last += 1
                longest = max(longest, last)
            else:
                last = 0
            peak = max(peak, tilt())
            minz = min(minz, float(d.qpos[2]))
            force = max(force, float(np.max(np.abs(d.actuator_force) / force_limits)))
            if i % 10 == 0:
                trace.append(
                    {
                        "t": float(d.time - t0),
                        "ball": d.qpos[q : q + 3].tolist(),
                        "hands": hands,
                        "pads": pads,
                    }
                )
            if ground or d.qpos[2] < 0.65 or peak > 0.25:
                break
        result = {
            "params": params,
            "dropHeightM": drop,
            "offset": offset,
            "initialBall": start.tolist(),
            "kinematicContactDistance": dis.tolist(),
            "contactNormalZ": nz.tolist(),
            "contactNormalX": nx.tolist(),
            "firstHandContactS": first,
        }
        if active:
            result.update(
                firstDualContactS=None if first_dual is None else (first_dual + 1) * 0.002,
                closeShoulderRollRad=close,
                closeRampS=close_time,
            )
        result.update(
            {
                "bothContactTicks": dual,
                "longestBothContactS": longest * 0.002,
                "finalHands": hands,
                "finalPads": pads,
                "floorTicks": floor_ticks,
                "ballOtherContactGeoms": sorted(other),
                "ballEnd": d.qpos[q : q + 3].tolist(),
                "ballFinalSpeedMps": float(np.linalg.norm(d.qvel[v : v + 3])),
                "peakTiltRad": peak,
                "minPelvisM": minz,
                "maxForceRatio": force,
                "finalRootSpeedMps": float(np.linalg.norm(d.qvel[:2])),
            }
        )
        disallowed = other - wrist_labels if wrist_allowed else other
        if not active:
            result["wristContactMode"] = wrist_allowed
            result["feedback"] = feedback
            if aligned:
                result["alignment"] = alignment
                result["actuatorCorrectionRads"] = correction.tolist()
            result["nonHandContactGeoms"] = sorted(disallowed)
        result["passed"] = bool(
            first is not None
            and first > 0
            and longest * 0.002 >= 1
            and hands == 2
            and pads == 8
            and floor_ticks == 0
            and not disallowed
            and d.qpos[q + 2] > 0.5
            and result["ballFinalSpeedMps"] < 0.08
            and minz > 0.72
            and peak < 0.18
            and force <= 1.000001
            and result["finalRootSpeedMps"] < 0.02
        )
        return result, trace

    return trial, wrist_labels


def hashes(source, xml):
    return {
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "derivedModelSha256": hashlib.sha256(xml.encode()).hexdigest(),
    }


def search(source, xml, trial, candidates, out, stem, report_name):
    rows = []
    winner = None
    for params, drop, closing in candidates:
        row, trace = trial(params, drop, closing=closing)
        rows.append(row)
        print(json.dumps(row), flush=True)
        if row["passed"]:
            winner = row
            break
    # The search verdict records nominal discovery. Six offsets are reported separately.
    result = {
        **hashes(source, xml),
        "ballMassKg": M,
        "ballRadiusM": R,
        "search": rows,
        "passed": bool(winner),
        "heldOut": [],
    }
    if winner:
        result["nominal"] = winner
        (out / f"{stem}-nominal-trace.json").write_text(json.dumps(trace))
        for dx, dy, dz in [
            (0, 0, 0.003),
            (0, 0, -0.003),
            (0.001, 0, 0),
            (-0.001, 0, 0),
            (0, 0.001, 0),
            (0, -0.001, 0),
        ]:
            row, _ = trial(params, drop + dz, (dx, dy), closing=closing)
            result["heldOut"].append(row)
            print("HELDOUT", json.dumps(row), flush=True)
        (out / f"{stem}.xml").write_text(xml)
    (out / report_name).write_text(json.dumps(result, indent=2))
    held = result["heldOut"]
    passed = sum(row["passed"] for row in held)
    print("PASSIVE CATCH", result["passed"], "held-out", passed, "/", len(held), flush=True)


def passive_probe(source, mode, out, m, xml, *, aligned):
    wrist_allowed = mode.startswith("wrist-")
    trial, wrist_labels = make_trial(
        m, protocol="aligned" if aligned else "passive", wrist_allowed=wrist_allowed
    )
    params = (-0.85, 1.5, -0.025, 0.6, 0.15)
    drop = 0.025
    if aligned and mode == "wrist-aligned-heldout":
        candidate = (1.3, 0.04)
        rng = np.random.default_rng(518221)
        nominal, _ = trial(params, drop, alignment=candidate)
        held = []
        for j in range(16):
            dx, dy, dz = rng.uniform(-1, 1, 3) * [0.004, 0.004, 0.01]
            row, _ = trial(params, drop + dz, (dx, dy), alignment=candidate)
            held.append(row)
            print("ALIGN HELDOUT", j, row["passed"], flush=True)
        report = {
            **hashes(source, xml),
            "scope": "Passive short vertical release; actual measured horizontal ball offset, tiny finite joint-safe hand Jacobian corrections. Privileged sim state only. No attached ball.",
            "ballMassKg": M,
            "ballRadiusM": R,
            "controller": candidate,
            "seed": 518221,
            "offsetBoundsM": [0.004, 0.004, 0.01],
            "nominal": nominal,
            "heldOut": held,
            "passed": bool(nominal["passed"] and all(x["passed"] for x in held)),
        }
        (out / "foam-wrist-alignment-heldout.json").write_text(json.dumps(report, indent=2))
        passed = sum(row["passed"] for row in held)
        print("ALIGN RESULT", nominal["passed"], passed, "/", len(held), flush=True)
        return
    alignment_dev = aligned and mode == "wrist-aligned-dev"
    if alignment_dev or mode == "wrist-feedback-dev":
        # Controller selection uses separate development cases, never the sealed holdouts.
        if alignment_dev:
            dev = [
                (-0.004, 0, 0.002),
                (0.004, 0, -0.004),
                (0.003, 0.004, 0.004),
                (-0.002, -0.004, -0.004),
                (0.002, 0.003, 0.007),
                (0.0025, -0.002, 0.001),
            ]
            candidates = [(0.7, 0.04), (1.0, 0.04), (1.3, 0.04), (1.0, 0.02), (1.0, 0.06)]
            label, filename = "ALIGN DEV", "foam-wrist-alignment-development.json"
        else:
            dev = [
                (-0.004, 0.0, 0.002),
                (0.004, 0.0, -0.004),
                (0.003, 0.004, 0.004),
                (-0.002, -0.004, -0.004),
            ]
            candidates = [(0.0, 0.012), (-6.0, 0.012), (6.0, 0.012), (-6.0, 0.024), (6.0, 0.024)]
            label, filename = "DEV", "foam-passive-wrist-feedback-development.json"
        results = []
        for candidate in candidates:
            control = {"alignment": candidate} if alignment_dev else {"feedback": candidate}
            rows = []
            for dx, dy, dz in dev:
                row, _ = trial(params, drop + dz, (dx, dy), **control)
                rows.append(row)
            passed = sum(r["passed"] for r in rows)
            results.append({"controller": candidate, "rows": rows, "passed": passed})
            print(label, candidate, passed, flush=True)
        (out / filename).write_text(json.dumps({"developmentCases": dev, "results": results}, indent=2))
        return
    if wrist_allowed:
        # Repeat the rejected palm-only nominal with the original wrist-yaw
        # collisions allowed (geoms 29 and 37 on the audited model).
        nominal, trace = trial(params, drop)
        rng = np.random.default_rng(720621)
        held = []
        for j in range(12):
            dx, dy, dz = rng.uniform(-1, 1, 3) * [0.003, 0.003, 0.01]
            row, _ = trial(params, drop + dz, (dx, dy))
            held.append(row)
            print("HELDOUT", j, json.dumps(row), flush=True)
        report = {
            **hashes(source, xml),
            "ballMassKg": M,
            "ballRadiusM": R,
            "scope": "Passive short vertical release; actual bilateral rubber-hand contacts and original wrist-yaw collision body support only. No floor, other body, attachment, or real hardware.",
            "allowedOriginalWristCollisionGeoms": sorted(wrist_labels),
            "heldoutSeed": 720621,
            "heldoutOffsetsM": [0.003, 0.003, 0.01],
            "nominal": nominal,
            "heldOut": held,
            "passed": bool(nominal["passed"] and all(r["passed"] for r in held)),
        }
        (out / "foam-passive-wrist-holdout-report.json").write_text(json.dumps(report, indent=2))
        (out / "foam-passive-wrist-holdout-trace.json").write_text(json.dumps(trace))
        passed = sum(row["passed"] for row in held)
        print(
            "WRIST HOLDOUT",
            nominal["passed"],
            passed,
            "/",
            len(held),
            "PASS",
            report["passed"],
            flush=True,
        )
        if report["passed"]:
            (out / "foam-passive-wrist-holdout.xml").write_text(xml)
        return
    candidates = [
        (-0.85, 1.5, 0, 0.6, 0.15, wp, wy)
        for wp, wy in [
            (-0.35, 0.0),
            (0.35, 0.0),
            (-0.55, 0.0),
            (0.55, 0.0),
            (-0.30, 0.18),
            (0.30, 0.18),
            (-0.30, -0.18),
            (0.30, -0.18),
            (-0.48, 0.25),
            (0.48, 0.25),
            (-0.48, -0.25),
            (0.48, -0.25),
        ]
    ]
    drops = (0.025,)
    if mode == "initial":
        candidates = [
            (-0.85, 1.5, 0, 0.6, 0.15),
            (-0.85, 1.5, -0.025, 0.6, 0.15),
            (-0.85, 1.5, -0.05, 0.6, 0.15),
            (-0.85, 1.5, 0.025, 0.6, 0.15),
            (-0.8, 1.5, 0, 0.65, 0.15),
            (-1.0, 1.3, 0, 0.5, 0.15),
        ]
        drops = (0.025, 0.04)
    cases = ((params, drop, None) for params in candidates for drop in drops)
    search(
        source,
        xml,
        trial,
        cases,
        out,
        "foam-passive-catch",
        f"foam-passive-catch-{mode}-reproduced-report.json",
    )


def parser_for(protocol):
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "source",
        type=Path,
        help="Previously verified shared standard basketball XML with real G1 hand hulls",
    )
    if protocol != "active":
        modes = ["initial", "refinement", "wrist-holdout", "wrist-feedback-dev"]
        if protocol == "aligned":
            modes.extend(["wrist-aligned-dev", "wrist-aligned-heldout"])
        parser.add_argument("--mode", choices=modes, default="refinement")
    return parser
