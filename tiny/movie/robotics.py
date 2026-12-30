"""Capture the unmodified Gymnasium tasks and draw their installed MuJoCo assets."""

from itertools import product

import mujoco as mj
import numpy as np

from .studio import BLACK, DARK, METAL, RED, Scene, box, tube


def capture(module, seed):
    """Split a batch of twenty identical solver steps to observe the intermediate poses."""
    env = module.make()
    robot = env.unwrapped
    if module.TASK == "AdroitHandHammer-v2":
        try:
            row, frames = module.run(env, seed, record=True)
            return robot.model, row, frames
        finally:
            env.close()
    step = robot._mujoco_step
    frames = []

    def record(_action):
        if not frames:
            frames.append(robot.data.qpos.copy())
        for _ in range(robot.n_substeps):
            mj.mj_step(robot.model, robot.data)
            frames.append(robot.data.qpos.copy())

    try:
        baseline = module.run(env, seed, record=True)
        robot._mujoco_step = record
        row, q, *_ = module.run(env, seed, record=True)
        frames = np.array(frames)
        # Recording is rejected if it changes even a single joint coordinate.
        assert np.array_equal(q, baseline[1])
        assert np.array_equal(q, frames[:: robot.n_substeps])
        assert row == baseline[0]
        return robot.model, row, frames
    finally:
        robot._mujoco_step = step
        env.close()


def surface(m, i):
    """MuJoCo uses separate face-index arrays for positions and shading normals."""
    g = m.geom(i)
    if g.type[0] == mj.mjtGeom.mjGEOM_BOX:
        return box((0, 0, 0), g.size)
    if g.type[0] != mj.mjtGeom.mjGEOM_MESH:
        raise ValueError(g.name)
    mesh = int(g.dataid[0])
    first = m.mesh_faceadr[mesh]
    faces = slice(first, first + m.mesh_facenum[mesh])
    points = m.mesh_vert[m.mesh_vertadr[mesh] + m.mesh_face[faces].ravel()]
    normals = m.mesh_normal[m.mesh_normaladr[mesh] + m.mesh_facenormal[faces].ravel()]
    return np.c_[points, normals], np.arange(len(points))


def fetch(m):
    s = Scene()
    s.lighting = (0.952, 0.92, 1.95)
    s.table_height = 0.4
    navy = (36, 57, 76)
    blue = (29, 132, 191)
    for i in range(m.ngeom):
        g = m.geom(i)
        if g.bodyid[0] < 3:
            continue
        name = f"g{i}"
        body = m.body(g.bodyid[0]).name
        if body == "table0":
            s.add(name, box((0, 0, 0.185), (0.25, 0.35, 0.015)), (194, 205, 217), 1)
            s.add(name, box((0, 0, 0.162), (0.249, 0.349, 0.008)), navy, 2)
            for x, y in product([-0.208, 0.208], [-0.307, 0.307]):
                s.add(name, box((x, y, -0.023), (0.017, 0.017, 0.177)), (92, 111, 128), 1)
                s.add(name, box((x, y, -0.189), (0.02, 0.02, 0.01)), DARK, 2)
                s.shadow(name, (x, y, -0.2), 0.095, 0.37)
            s.shadow(name, (0, 0, 0.12), 0.38, 0.18)
        elif body == "object0":
            s.add(name, surface(m, i), (255, 92, 31))
            s.ambient(name, (0, 0, 0), 0.024)
            for axis in range(3):
                v = np.eye(3)[axis]
                for a in [-1, 1]:
                    s.add(name, box(v * 0.025 * a, np.full(3, 0.019) - v * 0.01893), (255, 150, 63))
                    s.add(name, box(v * 0.0251 * a, np.full(3, 0.017) - v * 0.01694), (253, 90, 26))
        else:
            j = body.split(":")[-1]
            color = blue if g.rgba[2] > 0.7 and g.rgba[0] < 0.5 else METAL
            if "finger" in j or j.startswith("base") or j.startswith("head_pan"):
                color = navy
            if "estop" in j:
                color = RED
            if "laser" in j or "camera" in j:
                color = BLACK
            s.add(name, surface(m, i), color, 1 if color == METAL else 2)
            r = float(np.prod(g.size) ** (1 / 3))
            s.ambient(name, (0, 0, 0), r * 0.76)
            s.shadow(name, (0, 0, 0), r, 0.26)
            if j.startswith("base"):
                s.shadow(name, (0, 0, -0.151), 0.25, 0.49)

    # Brackets are centered on the desired_goal observation, in metres.
    for signs in product([-1, 1], repeat=3):
        corner = np.array(signs) * 0.039
        for k in range(3):
            other = corner.copy()
            other[k] *= 0.51
            s.add(
                "lower_goal" if signs[2] < 0 else "goal",
                tube(corner, other, 0.00255, 10),
                (14, 140, 176),
                4,
            )
    return s


def hand(m):
    """Use the original Shadow Hand visual meshes and their articulated frames."""
    s = Scene()
    for i in range(m.ngeom):
        g = m.geom(i)
        if not g.name.startswith("robot0:V_"):
            continue
        name = f"g{i}"
        dark = any(tag in g.name for tag in ("forearm", "knuckle", "middle", "palm"))
        s.add(name, surface(m, i), DARK if dark else METAL, 2 if dark else 1)
        radius = float(np.prod(g.size) ** (1 / 3))
        s.ambient(name, (0, 0, 0), radius * 0.73)
        s.shadow(name, (0, 0, -0.02), radius * 0.85, 0.062)
    s.lighting = (0.96, 0.955, 0.47)
    return s


def hammer(m):
    """Adroit hand meshes and a machined finish on the task's collision primitives."""
    from .studio import ball

    s = Scene()
    s.lighting = (-0.082, -0.219, 0.753)
    navy = (33, 55, 72)
    alloy = (182, 194, 210)
    oxide = (255, 85, 24)
    for i in range(m.ngeom):
        g = m.geom(i)
        if not g.name.startswith("V_"):
            continue
        name = f"g{i}"
        dark = any(x in g.name for x in ("forearm", "knuckle", "middle", "palm", "metacarpal"))
        s.add(name, surface(m, i), DARK if dark else METAL, 2 if dark else 1)
        radius = float(np.prod(g.size) ** (1 / 3))
        s.ambient(name, (0, 0, 0), radius * 0.72)
        s.shadow(name, (0, 0, 0), radius, 0.155)

    board = f"g{m.geom('board').id}"
    nail, shaft = [f"g{i}" for i in np.flatnonzero(m.geom_bodyid == m.body("nail").id)]
    handle, neck, head = [f"g{m.geom(k).id}" for k in ("handle", "neck", "head")]

    def part(link, start, stop, r, c, mat=1, tip=None):
        s.add(link, tube((0, 0, start), (0, 0, stop), r, 56, tip=tip), c, mat)

    # The support rails are cosmetic. Their origin is the actual board's floor projection.
    s.add("fixture", box((0, 0.004, -0.036), (0.094, 0.004, 0.048)), navy, 2)
    s.add("fixture", box((0, 0.009, -0.036), (0.092, 0.001, 0.046)), alloy, 1)
    s.shadow("fixture", (0, 0.001, -0.036), 0.102, 0.42)
    for x in (-0.059, 0.059):
        s.add("rails", tube((x, 0, -0.03), (x, 1, -0.03), 0.007, 24), alloy, 1)
        s.add("fixture", tube((x, 0.009, -0.03), (x, 0.018, -0.03), 0.012, 24), DARK, 2)
        s.add(board, box((x, -0.029, -0.022), (0.014, 0.041, 0.016)), navy, 2)
    s.add(board, box((0, 0, -0.001), (0.08, 0.08, 0.009)), navy, 2)
    s.add(board, box((0, 0, 0.009), (0.076, 0.076, 0.001)), (192, 202, 213), 1)
    for x, y in product((-0.064, 0.064), repeat=2):
        s.add(board, tube((x, y, 0.01), (x, y, 0.0113), 0.0044, 20), DARK, 2)
        s.add(board, tube((x, y, 0.0113), (x, y, 0.0115), 0.00205, 6), alloy, 1)
    part(board, 0.0098, 0.0105, 0.0163, DARK, 2)
    part(shaft, -0.05, 0.05, 0.01, alloy)
    part(nail, -0.005, 0.004, 0.035, oxide, 0)
    part(nail, 0.004, 0.005, 0.035, (255, 126, 52), 0, 0.0335)
    part(nail, 0.00496, 0.00505, 0.03, oxide, 0)
    s.ambient(nail, (0, 0, 0), 0.016)
    part(handle, -0.05, 0.05, 0.025, navy, 2)
    for k in (-1, 1):
        s.add(handle, ball((0, 0, k * 0.05), 0.025), navy, 2)
        part(handle, 0.048 * k, 0.052 * k, 0.02505, oxide, 0)
    for j in range(-6, 7):
        part(handle, j * 0.006 - 0.00082, j * 0.006 + 0.00082, 0.02516, (64, 82, 98), 2)
    part(neck, -0.085, 0.085, 0.007, alloy)
    s.add(neck, ball((0, 0, -0.085), 0.007), alloy, 1)
    s.add(neck, ball((0, 0, 0.085), 0.007), alloy, 1)
    part(head, -0.038, 0.038, 0.020, navy, 2)
    for k in (-1, 1):
        part(head, k * 0.029, k * 0.04, 0.02004, METAL)
        part(head, k * 0.024, k * 0.027, 0.02009, oxide, 0)
        part(head, k * 0.04, k * 0.04002, 0.0175, alloy)
    for obj, r in ((handle, 0.037), (head, 0.024)):
        s.ambient(obj, (0, 0, 0), r * 0.77)
        s.shadow(obj, (0, 0, 0), r, 0.42)
    return s
