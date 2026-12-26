"""Planar badminton return skill: actual contact dynamics with shuttle drag."""
from dataclasses import dataclass
import hashlib
import math

import mujoco as mj
import numpy as np

from .env import XML as BASKETBALL_XML

XML = BASKETBALL_XML.with_name("badminton.xml")
SPEED = (6., 9.)
HEIGHT = (2.5, 2.9)
ACTION_HEIGHT = (1.45, 2.5)
ACTION_DELAY = (.08, .42)
DRAG = .001  # N/(m/s)^2; terminal speed ~7 m/s at 5 g
NET_Z = 1.55
RADIUS = .025
LAND_X = (.05, 4.2)
STEPS = 1500
PHYSICS_CONTRACT = {
    "timestep": .002, "maxSteps": STEPS, "dragCoefficient": DRAG,
    "initialX": .8, "initialVerticalVelocity": .1, "netTop": NET_Z,
    "shuttleRadius": RADIUS, "activeStrokeMinVelocity": .15, "strokeStopPosition": .4,
    "landingMinX": LAND_X[0], "landingMaxX": LAND_X[1], "landingMaxAbsY": 1.5-RADIUS,
}


@dataclass(frozen=True)
class Return:
    speed: float
    serve_height: float
    racket_height: float
    stroke_delay: float
    contact: bool
    active_contact: bool
    net_hit: bool
    contact_time: float | None
    stroke_velocity: float | None
    net_clearance: float | None
    landing_x: float | None
    landing_y: float | None
    minimum_gap: float
    scored: bool
    valid: bool
    reward: float


def digest():
    return hashlib.sha256(XML.read_bytes()).hexdigest()


def observation(speed, height):
    if not (math.isfinite(speed) and math.isfinite(height)
            and SPEED[0] <= speed <= SPEED[1] and HEIGHT[0] <= height <= HEIGHT[1]):
        raise ValueError("Serve outside the calibrated planar task interval")
    v, z = (speed-7.5)/1.5, (height-2.7)/.2
    return np.array([1., v, z])


def action(coeffs, speed, height):
    c = np.asarray(coeffs, dtype=float)
    if c.shape != (2,3) or not np.isfinite(c).all():
        raise ValueError("Expected 2x3 finite coefficient matrix")
    h, t = c @ observation(speed, height)
    return float(np.clip(h,*ACTION_HEIGHT)), float(np.clip(t,*ACTION_DELAY))


class Badminton:
    def __init__(self):
        self.model = mj.MjModel.from_xml_path(str(XML))
        self.data = mj.MjData(self.model)
        self.racket = self.model.geom("racket_face").id
        self.shuttle = self.model.geom("shuttle_contact").id
        self.body = self.model.body("shuttle").id
        self.net = self.model.geom("net").id

    def rollout(self, speed, serve_height, racket_height, delay):
        observation(speed, serve_height)
        if not (ACTION_HEIGHT[0] <= racket_height <= ACTION_HEIGHT[1]
                and ACTION_DELAY[0] <= delay <= ACTION_DELAY[1]):
            raise ValueError("Action outside supported interval")
        m, d = self.model, self.data
        mj.mj_resetData(m,d)
        # Pre-position the height carriage for each individual serve; the robot
        # does not teleport once play begins. Servo holds height under gravity.
        d.qpos[0] = d.ctrl[0] = racket_height-1.7
        d.qpos[2:5] = (.8, 0., serve_height)
        d.qvel[2:5] = (-speed, 0., .1)
        mj.mj_forward(m,d)
        stopped = contact = active = net_hit = False
        clearance = landing_x = landing_y = contact_time = stroke_velocity = None
        gap = 3.
        prev = d.qpos[2:5].copy()
        valid = True
        for i in range(1,STEPS+1):
            stopped |= d.qpos[1] >= .4
            d.ctrl[1] = 1. if d.time+1e-10 >= delay and not stopped else 0.
            v = d.qvel[2:5]
            d.xfrc_applied[self.body,:3] = -DRAG * np.linalg.norm(v) * v
            velocity = d.qvel[1]
            motor_on = d.ctrl[1] > 0.
            mj.mj_step(m,d)
            pos = d.qpos[2:5].copy()
            if not contact:
                gap = min(gap, float(np.linalg.norm(pos-d.geom_xpos[self.racket])))
            for c in d.contact[:d.ncon]:
                if c.dist > 0:
                    continue
                pair = {c.geom1,c.geom2}
                if not contact and pair == {self.racket,self.shuttle}:
                    contact = True
                    active = bool(motor_on and velocity > .15)
                    contact_time = float(d.time)
                    stroke_velocity = float(velocity)
                elif pair == {self.net,self.shuttle}:
                    net_hit = True
            if contact and clearance is None and prev[0]<0<=pos[0]:
                f = -prev[0]/(pos[0]-prev[0])
                clearance = float(prev[2]+f*(pos[2]-prev[2])-NET_Z-RADIUS)
            valid = np.isfinite(d.qpos).all() and abs(d.time-i*m.opt.timestep)<1e-5
            if not valid:
                break
            if pos[2]<=RADIUS+.0005 and d.qvel[4]<0:
                landing_x, landing_y = float(pos[0]),float(pos[1])
                break
            # Serve outside the robot-side court without contact cannot be returned.
            if pos[0]<-2.6 and not contact:
                break
            prev = pos
        valid = bool(valid and not any(w.number for w in d.warning))
        scored = bool(valid and active and not net_hit and clearance is not None and clearance>0
                      and landing_x is not None and LAND_X[0] <= landing_x <= LAND_X[1]
                      and abs(landing_y) <= 1.5-RADIUS)
        if not valid:
            reward = -5.
        elif scored:
            reward = 3.-.1*abs(landing_x-2.2)
        elif active:
            reward = .6 + .5*(clearance is not None and clearance>0) - .25*(
                abs(landing_x-2.2) if landing_x is not None else 3.)
        elif contact:
            reward = -.6
        else:
            reward = -1.-min(gap,2.)
        return Return(float(speed),float(serve_height),float(racket_height),float(delay),bool(contact),
                      bool(active),bool(net_hit),contact_time,stroke_velocity,
                      clearance,landing_x,landing_y,gap,scored,valid,float(reward))
