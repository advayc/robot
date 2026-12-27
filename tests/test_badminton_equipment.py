"""Independent native equipment drop control on the exact public solver XML.

The visual refinements must not change any physical parameters or sport gates.
These cold free falls deliberately isolate equipment away from the robot/net;
no pose, velocity or gravity writes occur during a drop.
"""
from pathlib import Path
import hashlib
import math

import mujoco as mj
import numpy as np

XML = Path(__file__).resolve().parents[1] / "public/arena/side-on-badminton/g1-side-on-badminton.xml"
EXPECTED_SHA = "548b0ba156d122a7874f09e089d95e9e49152a96ad0e5861b13e840a770b66f2"


def _reset(m, d, racket_quat=(1, 0, 0, 0)):
    mj.mj_resetData(m, d)
    r = m.joint("racket_free")
    s = m.joint("sports_shuttle_free")
    q, v = int(r.qposadr[0]), int(r.dofadr[0])
    sq, sv = int(s.qposadr[0]), int(s.dofadr[0])
    d.qpos[q:q + 7] = [4, -4, 2.4, *racket_quat]
    d.qpos[sq:sq + 7] = [-2, -3, 2.4, 1, 0, 0, 0]
    d.qvel[:] = 0
    mj.mj_forward(m, d)
    return v, sv


def test_actual_native_free_racket_gravity_and_contact():
    assert hashlib.sha256(XML.read_bytes()).hexdigest() == EXPECTED_SHA
    m = mj.MjModel.from_xml_path(str(XML))
    d = mj.MjData(m)
    racket = m.body("sports_racket").id
    shuttle = m.body("sports_shuttle").id
    floor = m.geom("floor").id
    assert m.opt.timestep == 0.0005
    np.testing.assert_array_equal(m.opt.gravity, [0, 0, -9.81])
    assert m.body_mass[racket] == 0.088
    assert m.body_mass[shuttle] == 0.005
    assert m.body_gravcomp[racket] == m.body_gravcomp[shuttle] == 0
    np.testing.assert_array_equal(m.body_ipos[racket], [0.235, 0, 0])
    np.testing.assert_array_equal(m.body_inertia[racket], [0.00034, 0.0026, 0.0027])
    assert m.joint("racket_free").type[0] == mj.mjtJoint.mjJNT_FREE
    assert m.joint("sports_shuttle_free").type[0] == mj.mjtJoint.mjJNT_FREE
    assert m.neq == 0
    contacts = []
    for quat in ((1, 0, 0, 0), (math.sqrt(0.5), 0, math.sqrt(0.5), 0)):
        v, _ = _reset(m, d, quat)
        z0 = d.xipos[racket, 2]
        first_contact = None
        for i in range(2000):
            mj.mj_step(m, d)
            if i < 600:
                assert abs(d.qvel[v + 2] + 9.81 * d.time) < 1e-9
            if i == 999:
                assert abs(d.qvel[v + 2] + 4.905) < 1e-9
                assert abs(z0 - d.xipos[racket, 2] - 1.22625) < 0.003
            for c in d.contact[:d.ncon]:
                if c.dist <= 0 and (
                    c.geom1 == floor and m.geom_bodyid[c.geom2] == racket
                    or c.geom2 == floor and m.geom_bodyid[c.geom1] == racket
                ):
                    first_contact = float(d.time)
            if first_contact is not None:
                break
        assert first_contact is not None and 0.59 < first_contact < 0.72
        contacts.append(first_contact)
    # Orientation matters because floor contact uses actual long-racket geometry.
    assert contacts[0] - contacts[1] > 0.07
    # Same physical vertical drag as the existing return solver, zero torque by
    # symmetry for a cork-down fall. No positions/velocities set after reset.
    _, sv = _reset(m, d)
    for _ in range(1000):
        vel = d.qvel[sv + 2]
        force = -0.001 * abs(vel) * vel
        assert force * vel <= 0
        d.xfrc_applied[shuttle, 2] = force
        mj.mj_step(m, d)
    assert abs(d.qvel[sv + 2] + 4.235027287324132) < 1e-9
