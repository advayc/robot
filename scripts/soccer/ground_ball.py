"""Shared MuJoCo model and foot-contact trials for the two soccer probes."""

import hashlib
import json
import xml.etree.ElementTree as E
from pathlib import Path

import mujoco as mj
import numpy as np
import validate_g1_official_velocity as teacher

SOURCE = Path(__file__).resolve().parents[2] / "public/policies/unitree-g1/physics.xml"
R, M, DT = 0.11, 0.43, 0.005
INERTIA = 2 / 3 * M * R * R
OFFSET_BOUNDS = [0.012, 0.012, 0.003, 0.0005]


def holdout_cases(seed):
    offsets = np.random.default_rng(seed).uniform(-1, 1, (16, 4)) * OFFSET_BOUNDS
    held = [
        dict(x=float(0.46 + dx), y=float(0.11 + dy), yaw=float(a), knee=float(k))
        for dx, dy, a, k in offsets
    ]
    return [{"x": 0.46, "y": 0.11}, *held]


class GroundBall:
    """Each probe owns its model and state, even when both are imported."""

    def __init__(self, *, calibrated):
        self.calibrated = calibrated
        self.xml, self.m = self.build()
        m = self.m
        self.d = mj.MjData(m)
        self.ball = m.geom("soccer_ball").id
        self.floor = m.geom("floor").id
        joint = m.joint("soccer_ball_free")
        self.qball, self.vball = joint.qposadr[0], joint.dofadr[0]
        body = m.geom_bodyid[self.ball]
        assert m.geom_size[self.ball, 0] == R and m.body_mass[body] == M
        if calibrated:
            assert np.allclose(m.body_inertia[body], INERTIA)
        names = teacher.policy_names
        self.qadr = np.array([m.joint(n).qposadr[0] for n in names])
        self.vadr = np.array([m.joint(n).dofadr[0] for n in names])
        self.trn = np.array([names.index(m.joint(int(i)).name) for i in m.actuator_trnid[:, 0]])
        assert np.array_equal(self.qadr, teacher.qadr) and np.array_equal(self.vadr, teacher.vadr)
        assert np.array_equal(self.trn, teacher.trn)
        self.feet = [
            [m.geom(f"{s}_foot{i}_collision").id for i in range(1, 8)] for s in ("left", "right")
        ]

    def write_cases(self, path, rows):
        report = {
            "sourceModelSha256": teacher.cfg["modelSha256"],
            "modelSha256": hashlib.sha256(self.xml.encode()).hexdigest(),
            "radius": R,
            "mass": M,
            "cases": rows,
        }
        path.write_text(json.dumps(report, indent=2))

    def build(self):
        root = E.parse(SOURCE).getroot()
        assert hashlib.sha256(SOURCE.read_bytes()).hexdigest() == teacher.cfg["modelSha256"]
        body = E.SubElement(root.find("worldbody"), "body", name="soccer_ball_body", pos=f".4 0 {R}")
        E.SubElement(body, "freejoint", name="soccer_ball_free")
        # Preserve attribute order because the validators pin the serialized XML.
        if self.calibrated:
            E.SubElement(
                body, "inertial", pos="0 0 0", mass=str(M), diaginertia=" ".join([str(INERTIA)] * 3)
            )
            geom = dict(priority="1", friction=".65 .008 .02", solref="-35000 -25", solimp=".95 .99 .001")
            pair = dict(friction=".65 .65 .008 .02 .02", solref=".025 .16", solimp=".95 .99 .001")
        else:
            geom = dict(friction=".65 .008 .003", solref=".012 .4", solimp=".85 .95 .001")
            pair = dict(friction=".65 .65 .008 .003 .003", solref=".012 .4", solimp=".85 .95 .001")
        E.SubElement(
            body,
            "geom",
            name="soccer_ball",
            type="sphere",
            size=str(R),
            mass="0" if self.calibrated else str(M),
            rgba=".95 .95 .95 1",
            contype="1",
            conaffinity="1",
            condim="3",
            **geom,
        )
        E.SubElement(root.find("contact"), "pair", geom1="floor", geom2="soccer_ball", condim="6", **pair)
        key = root.find("keyframe/key")
        key.set("qpos", key.get("qpos") + f" .4 0 {R} 1 0 0 0")
        xml = E.tostring(root, encoding="unicode")
        m = mj.MjModel.from_xml_string(xml)
        assert (m.nq, m.nv, m.nu, m.neq) == (43, 41, 29, 0)
        assert m.opt.timestep == DT and np.allclose(m.opt.gravity, [0, 0, -9.81])
        assert np.array_equal(m.actuator_gainprm, teacher.m.actuator_gainprm)
        assert np.array_equal(m.actuator_forcerange, teacher.m.actuator_forcerange)
        return xml, m

    def case_reset(self, case):
        d, q, v = self.d, self.qball, self.vball
        mj.mj_resetDataKeyframe(self.m, d, 0)
        d.qpos[q : q + 3] = [case["x"], case["y"], R]
        d.qvel[v : v + 6] = 0
        if case.get("yaw"):
            a = case["yaw"]
            d.qpos[3:7] = [np.cos(a / 2), 0, 0, np.sin(a / 2)]
        if case.get("knee"):
            d.qpos[self.qadr[teacher.policy_names.index("left_knee_joint")]] += case["knee"]
        mj.mj_forward(self.m, d)

    def contacts(self):
        m, d, floor, ball = self.m, self.d, self.floor, self.ball
        f, touch, other, ground = [False, False], set(), set(), False
        for c in d.contact[: d.ncon]:
            a, b = int(c.geom1), int(c.geom2)
            g = b if a == floor else a if b == floor else -1
            for i, fs in enumerate(self.feet):
                if g in fs:
                    f[i] = True
            if ball not in (a, b):
                continue
            o = b if a == ball else a
            if o == floor:
                ground = True
            elif o in self.feet[0]:
                touch.add("left")
            elif o in self.feet[1]:
                touch.add("right")
            else:
                other.add(m.geom(o).name or f"geom{o}@{m.body(m.geom_bodyid[o]).name}")
        return f, touch, other, ground

    def _command(self, mode, speed, case, bstart, rotation, touched):
        # Feedback uses measured simulation state and only commands ordinary gait.
        d, q = self.d, self.qball
        dx, dy = d.qpos[q : q + 2] - d.qpos[:2]
        cmd = np.array([speed, 0, 0], np.float32)
        if mode == "follow":
            if dx < 0.06:
                cmd[0] = 0.0
            elif dx > 0.4:
                cmd[0] = min(0.65, speed + 0.15)
            cmd[1] = np.clip(1.5 * (dy - case["y"]), -0.18, 0.18)
        elif mode == "dribble":
            cmd[0] = np.clip(speed + 1.5 * (dx - 0.32), 0.15, 0.70) if dx > 0.08 else 0.0
            cmd[1] = np.clip(1.8 * (dy - 0.11), -0.22, 0.22)
        elif self.calibrated and mode == "local-dribble":
            x, y, _ = rotation.T @ np.array([dx, dy, 0.0])
            yaw = np.arctan2(rotation[1, 0], rotation[0, 0])
            target = 0.11 - np.clip(0.5 * (d.qpos[q + 1] - bstart[1]), -0.04, 0.04)
            cmd[0] = np.clip(speed + 1.6 * (x - 0.32), 0.08, 0.60) if x > 0.08 else 0.0
            cmd[1] = np.clip(2.0 * (y - target), -0.20, 0.20)
            cmd[2] = np.clip(-1.2 * yaw, -0.25, 0.25)
        elif self.calibrated and mode == "short-pass-feedback" and touched:
            cmd[0] = 0.32
            cmd[1] = np.clip(1.4 * (float(dy) - (0.10 if dy >= 0 else -0.10)), -0.12, 0.12)
        return cmd

    def _rotation(self):
        rotation = np.zeros(9)
        mj.mju_quat2Mat(rotation, self.d.qpos[3:7])
        return rotation.reshape(3, 3)

    def _control(self, cmd, rotation, last, phase):
        d = self.d
        phase = (phase + 0.02 / 0.6) % 1
        gp = (
            [0.0, 0.0]
            if np.linalg.norm(cmd) < 0.1
            else [np.sin(2 * np.pi * phase), np.cos(2 * np.pi * phase)]
        )
        obs = np.concatenate(
            [
                d.qvel[3:6],
                rotation.T @ np.array([0, 0, -1.0]),
                cmd,
                gp,
                d.qpos[self.qadr] - teacher.default,
                d.qvel[self.vadr],
                last,
            ]
        ).astype(np.float32)
        last = teacher.policy(obs.reshape(1, 98))
        d.ctrl[:] = (teacher.default + teacher.scale * last)[self.trn]
        return last, phase

    def parked_ball_delta(self):
        """Compare unimpeded walking with the original actor, with the ball parked away."""
        self.case_reset({"x": 3.0, "y": 3.0})
        _, base = teacher.eval_cmd([0.5, 0, 0], 5)
        cmd = np.array([0.5, 0, 0], np.float32)
        last, phase, diff = np.zeros(29, np.float32), 0.0, 0.0
        for sample in base:
            last, phase = self._control(cmd, self._rotation(), last, phase)
            for _ in range(4):
                mj.mj_step(self.m, self.d)
            diff = max(diff, float(np.max(np.abs(self.d.qpos[:36] - sample["qpos"]))))
        return diff

    def run(self, case, mode="forward", speed=0.5, walk_end=2.6, duration=5.0):
        m, d, q, v = self.m, self.d, self.qball, self.vball
        self.case_reset(case)
        init = self.contacts()
        assert not init[1] and not init[2], (case, init)
        start, bstart = d.qpos[:3].copy(), d.qpos[q : q + 3].copy()
        last, phase, force, tilt, minz, peakball, peakv = (
            np.zeros(29, np.float32),
            0.0,
            0.0,
            0.0,
            2.0,
            R,
            0.0,
        )
        groundticks = near_ticks = bodyticks = 0
        other, episodes, last_touch, max_distance, pass_done = set(), [], -999, 0.0, False
        trace, swings, prior = [], [0, 0], [False, False]
        limits = np.max(np.abs(m.actuator_forcerange), axis=1)
        for k in range(round(duration / 0.02)):
            sec = k * 0.02
            rotation = self._rotation()
            after_touch = self.calibrated and bool(episodes) and last_touch < k * 4 - 4
            if mode == "short-pass-feedback" and after_touch:
                # Latch the stop using travel predicted from calibrated rolling deceleration.
                vx = float(max(0, d.qvel[v]))
                speed_now = float(np.linalg.norm(d.qvel[v : v + 2]))
                pred = float(d.qpos[q] - bstart[0]) + vx * speed_now / (2 * 0.86)
                gap = float(d.qpos[q] - d.qpos[0])
                pass_done |= pred >= 0.30 or gap < 0.08 or gap > 0.7
            stop = pass_done or (mode == "short-pass" and after_touch)
            if mode != "neutral" and 0.2 <= sec < walk_end and not stop:
                cmd = self._command(mode, speed, case, bstart, rotation, bool(episodes))
            else:
                cmd = np.zeros(3, np.float32)
            last, phase = self._control(cmd, rotation, last, phase)
            for j in range(4):
                mj.mj_step(m, d)
                tick = k * 4 + j + 1
                f, touch, o, ground = self.contacts()
                groundticks += ground
                near_ticks += int(d.qpos[q + 2] <= R + 0.025)
                other.update(o)
                force = max(force, float(np.max(np.abs(d.actuator_force) / limits)))
                if touch:
                    bodyticks += 1
                    if tick - last_touch >= 16 or not episodes:
                        episodes.append(
                            {
                                "firstTick": tick,
                                "lastTick": tick,
                                "feet": sorted(touch),
                                "ballStart": d.qpos[q : q + 3].tolist(),
                                "ballEnd": d.qpos[q : q + 3].tolist(),
                            }
                        )
                    else:
                        episode = episodes[-1]
                        episode["lastTick"] = tick
                        episode["feet"] = sorted(set(episode["feet"]) | touch)
                        episode["ballEnd"] = d.qpos[q : q + 3].tolist()
                    last_touch = tick
                if episodes:
                    max_distance = max(
                        max_distance, float(np.linalg.norm(d.qpos[q : q + 2] - d.qpos[:2]))
                    )
                peakball = max(peakball, float(d.qpos[q + 2]))
                peakv = max(peakv, float(np.linalg.norm(d.qvel[v : v + 3])))
            for i in range(2):
                if prior[i] and not f[i] and f[1 - i]:
                    swings[i] += 1
            prior = f
            tilt = max(tilt, float(2 * np.arcsin(min(1, np.hypot(d.qpos[4], d.qpos[5])))))
            minz = min(minz, float(d.qpos[2]))
            trace.append(
                {"time": float(d.time), "root": d.qpos[:3].tolist(), "ball": d.qpos[q : q + 3].tolist()}
            )
            if d.qpos[2] < 0.65 or tilt > 0.22 or not np.isfinite(d.qpos).all():
                break

        rd, bd = d.qpos[:3] - start, d.qpos[q : q + 3] - bstart
        result = {
            "case": case,
            "mode": mode,
            "speed": speed,
            "walkEnd": walk_end,
            "time": float(d.time),
            "rootDisplacement": rd.tolist(),
            "ballDisplacement": bd.tolist(),
            "ballPeakHeight": peakball,
            "ballPeakSpeed": peakv,
            "ballGroundTicks": groundticks,
            "ballNearGroundTicks": near_ticks,
            "postTouchMaxBallDistance": max_distance,
            "ballFootTicks": bodyticks,
            "episodes": episodes,
            "otherContacts": sorted(other),
            "swings": swings,
            "finalFeet": f,
            "minHeight": minz,
            "peakTilt": tilt,
            "forceRatio": force,
            "rootSpeed": float(np.linalg.norm(d.qvel[:2])),
            "ballFinalSpeed": float(np.linalg.norm(d.qvel[v : v + 3])),
        }
        safe = (
            d.time > duration - 0.001
            and minz > 0.72
            and tilt < 0.18
            and force <= 1.000001
            and all(f)
            and result["rootSpeed"] < 0.05
            and not other
        )
        grounded = groundticks >= duration / DT * (0.20 if self.calibrated else 0.5)
        gap = d.qpos[q] - d.qpos[0]
        result["passGroundTap"] = bool(
            safe
            and bodyticks > 0
            and bd[0] > 0.25
            and abs(bd[1]) < 0.5
            and peakball < R + 0.08
            and groundticks >= 900
        )
        result["passGroundLane"] = bool(
            safe
            and bodyticks > 0
            and 0.5 < bd[0] < 3.0
            and abs(bd[1]) < 0.45
            and peakball < R + 0.035
            and near_ticks >= duration / DT * 0.97
            and grounded
            and result["ballFinalSpeed"] < 0.5
        )
        result["passDribble"] = bool(
            result["passGroundTap"]
            and len(episodes) >= 2
            and rd[0] > 0.4
            and bd[0] > 0.45
            and -0.10 < gap < 0.8
        )
        if self.calibrated:
            result["passShortGround"] = bool(
                safe
                and bodyticks > 0
                and 0.25 <= bd[0] <= 1.5
                and abs(bd[1]) <= 0.35
                and peakball < R + 0.06
                and near_ticks >= duration / DT * 0.93
                and grounded
                and result["ballFinalSpeed"] < 0.08
            )
        result["passCloseDribble"] = bool(
            result["passGroundLane"]
            and len(episodes) >= 3
            and rd[0] > 0.65
            and bd[0] > 0.65
            and max_distance < 0.95
            and 0.03 < gap < 0.65
            and abs(d.qpos[q + 1] - d.qpos[1]) < 0.28
        )
        return result, trace
