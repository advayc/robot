"""Contact and free-flight measurements for the 5 ms volleyball experiments."""

from pathlib import Path
from xml.etree import ElementTree as ET

import mujoco as mj
import numpy as np

DT = 0.005


def reset_drop(model, prepared, origin, context):
    """Start a fresh trial at the prepared pose with the specified free-ball drop."""
    data = mj.MjData(model)
    data.qpos[:] = prepared.qpos
    data.qvel[:] = prepared.qvel
    data.ctrl[:] = prepared.ctrl
    joint = model.joint("volleyball_free")
    bq, bv = joint.qposadr[0], joint.dofadr[0]
    ball = model.geom("volleyball").id
    dx, dy, dz, vz = context
    data.qpos[bq : bq + 3] = origin + [dx, dy, dz]
    data.qpos[bq + 3 : bq + 7] = [1, 0, 0, 0]
    data.qvel[bv:] = [0, 0, vz, 0, 0, 0]
    mj.mj_forward(model, data)
    initial = any(ball in ct.geom and ct.dist <= 0 for ct in data.contact)
    return data, bq, bv, initial


def hand_side(name):
    geom = name.removeprefix("B_")
    if "articulated_palm" in geom or "_hand_" in geom:
        return int(name.startswith("B_"))
    return None


def tap_model(original):
    """Apply the experimental hand material in the original model's geometry order."""
    src = ET.fromstring(Path("reports/volleyball/receive-set/articulated-court.xml").read_text())
    contacts = src.find("contact")
    for i in range(original.ngeom):
        name = original.geom(i).name
        if hand_side(name) is not None:
            ET.SubElement(
                contacts,
                "pair",
                geom1=name,
                geom2="volleyball",
                condim="3",
                solref="-35000 -22",
                solimp=".95 .99 .001",
                friction=".7 .7 .015 .001 .001",
            )
    return mj.MjModel.from_xml_string(ET.tostring(src, encoding="unicode"))


class BallTrace:
    def __init__(self, bq, bv):
        self.bq = bq
        self.bv = bv
        self.first = {}
        self.flights = []
        self.episodes = []
        self.samples = []
        self.contact_fault = False

    def record(self, step, data, touch, *, paired, fit_flights=True):
        for name in touch:
            self.first.setdefault(name, step)

        bq, bv = self.bq, self.bv
        if not touch:
            if fit_flights and self.episodes and "floor" not in self.first:
                self.samples.append([step, float(data.qvel[bv + 2]), float(data.qpos[bq + 2])])
            return None

        # Only a later physical contact closes a measurable flight.
        if len(self.samples) >= 5:
            samples = np.asarray(self.samples)
            self.flights.append(
                dict(
                    first=self.samples[0][0],
                    last=self.samples[-1][0],
                    accel=float(np.polyfit(samples[:, 0] * DT, samples[:, 1], 1)[0]),
                    vzStart=self.samples[0][1],
                    maxZ=max(x[2] for x in self.samples),
                )
            )
        self.samples.clear()

        sides = {side for name in touch if (side := hand_side(name)) is not None}
        if not sides:
            return None
        if len(sides) > 1:
            self.contact_fault = True
        side = next(iter(sides))
        previous = self.episodes[-1] if self.episodes else None
        if previous is None or step > previous["last"] + 4 or (paired and side != previous["side"]):
            episode = {"side": side} if paired else {}
            episode.update(first=step, last=step, geoms=sorted(set(touch)))
            self.episodes.append(episode)
        else:
            episode = previous
            episode.update(last=step, geoms=sorted(set(episode["geoms"] + touch)))
        episode.update(pos=data.qpos[bq : bq + 3].tolist(), vel=data.qvel[bv : bv + 3].tolist())
        return side


class TapTrace(BallTrace):
    def __init__(self, bq, bv):
        super().__init__(bq, bv)
        self.support = 0
        self.first_release = None
        self.second_release_t = None
        self.max_vz = self.apex = -9.0

    def measure(self, model, data, step, ball, *,
                release_position=False, support_margin=False, fit_flights=True):
        touch = []
        supported = False
        for ct in data.contact:
            # Curl trials count foot support throughout the margin. Ball contact always needs dist <= 0.
            touching = ct.dist <= 0
            if not touching and not support_margin:
                continue
            a, b = map(int, ct.geom)
            left, right = model.geom(a).name, model.geom(b).name
            if "floor" in (left, right):
                other = right if left == "floor" else left
                supported |= other.startswith(("left_foot", "right_foot"))
            if touching and ball in (a, b):
                touch.append(right if a == ball else left)
        self.support += int(supported)
        if self.record(step, data, touch, paired=False, fit_flights=fit_flights) is not None:
            return self.episodes[-1]

        # The controller reacts on the first tick without hand contact, even if
        # a brief recontact later extends that episode. Flight fitting is separate.
        if self.episodes and "floor" not in self.first:
            bq, bv = self.bq, self.bv
            if self.first_release is None:
                self.first_release = dict(step=step, vel=data.qvel[bv : bv + 3].tolist())
                if release_position:
                    self.first_release["pos"] = data.qpos[bq : bq + 3].tolist()
            elif len(self.episodes) >= 2 and self.second_release_t is None:
                self.second_release_t = step * DT
            self.max_vz = max(self.max_vz, float(data.qvel[bv + 2]))
            self.apex = max(self.apex, float(data.qpos[bq + 2]))
        return None
