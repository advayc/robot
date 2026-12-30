"""Re-run a saved test case. The renderer has no write access to the recorded run."""

from dataclasses import dataclass
from importlib import import_module

import mujoco as mj
import numpy as np

from ..reports import GYM, HOOPS, audit
from . import courts, flex, robotics
from .studio import transform


@dataclass
class Replay:
    name: str
    m: mj.MjModel
    row: dict
    q: np.ndarray
    case: object
    trial: int = -1

    def __post_init__(self):
        self.q.flags.writeable = False
        self.data = mj.MjData(self.m)
        self.dt = float(self.m.opt.timestep)
        self.end = self.dt * (len(self.q) - 1)
        if self.name == "soccer":
            self.pocket = flex.pocket(self.q[:, 36:39], self.dt)
        self.names = [self.m.body(i).name for i in range(self.m.nbody)]
        if self.name in HOOPS:
            self.hoop = self.m.body("sports_hoop").pos.copy()
            from .net import cloth

            self.lace = cloth(self.q[:, 36:39], self.hoop, self.dt)

    @classmethod
    def simulate(cls, name, case, trial=-1, passive=False):
        task = import_module("tiny." + name)
        if name in GYM:
            m, row, q = robotics.capture(task, case)
        else:
            m = task.make(case) if name == "basketball" else task.make()
            row, q = task.run(m, case, record=True, passive=passive)
        return cls(name, m, row, q, case, trial)

    @classmethod
    def from_audit(cls, name, k, passive=False):
        saved = audit(name)[k]
        obj = cls.simulate(name, saved["case"], k, passive)
        expected = saved["passive" if passive else "active"]
        for key, value in expected.items():
            # Check all exported metrics, not just the pass flag.
            got = obj.row[key]
            if isinstance(value, (float, int)) and not isinstance(value, bool):
                assert abs(got - value) < 1e-8, (name, k, key, value, got)
            elif isinstance(value, list) and value and isinstance(value[0], (int, float)):
                np.testing.assert_allclose(got, value, atol=1e-8, rtol=1e-8)
            else:
                assert value == got, (name, k, key, value, got)
        return obj

    def scene(self, wide=False):
        if self.name in GYM:
            return getattr(robotics, self.name)(self.m)
        return courts.build("basketball" if self.name in HOOPS else self.name, wide)

    def position(self, t):
        i = min(len(self.q) - 1, max(0, round(t / self.dt)))
        return self.q[i, 36:39]

    def poses(self, t):
        # Show only actual solver steps, including during slow motion.
        idx = min(len(self.q) - 1, max(0, round(t / self.dt)))
        m, d = self.m, self.data
        d.qpos[:] = self.q[idx]
        mj.mj_fwdPosition(m, d)
        if self.name in GYM:
            result = {f"g{i}": transform(x, r) for i, (x, r) in enumerate(zip(d.geom_xpos, d.geom_xmat))}
            if self.name == "fetch":
                goal = self.row["goal"]
                result["goal"] = transform(goal)
                # Keep lower target markers above the table. The actual goal stays put.
                bottom = max(goal[2], 0.442)
                result["lower_goal"] = transform([goal[0], goal[1], bottom])
            if self.name == "hammer":
                board = result[f"g{m.geom('board').id}"].copy()
                z = board[2, 3]
                board[2, 3] = 0
                result["fixture"] = board
                result["rails"] = board @ np.diag([1, z, 1, 1])
            return result
        result = {k: transform(d.xpos[i], d.xmat[i]) for i, k in enumerate(self.names) if i}
        if self.name in HOOPS:
            result["net"] = self.lace[idx]
        elif self.name == "badminton":
            frame = d.body("sports_racket")
            result["cork"] = (d.geom("shuttle_cork").xpos - frame.xpos) @ frame.xmat.reshape(3, 3)
        elif self.name == "soccer":
            result["pocket"] = self.pocket[idx]
        elif self.name == "dodgeball":
            result["foam"] = flex.contacts(m, d)
        return result
