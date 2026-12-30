"""A fixed G1 three-digit grip for the wrist-mounted rackets and bat.

The finger meshes use the model's joint frames and are posed once, in the
wrist body. This does not synthesize any motion or alter the simulator.
"""

import json
import subprocess
from pathlib import Path

import numpy as np

from .studio import BLACK, CACHE, METAL, ROOT, grid, tube

WRIST = "right_wrist_yaw_link"


def _hand():
    source = ROOT / "public/embodiments/g1-hands.glb"
    mesh = CACHE / "tabletennis/hands.bin"
    if not mesh.exists() or mesh.stat().st_mtime < source.stat().st_mtime:
        mesh.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["node", str(Path(__file__).with_name("mesh.mjs")), str(source), str(mesh)], check=True
        )
    hand = {}
    with mesh.open("rb") as f:
        for item in json.loads(f.readline()):
            v = np.fromfile(f, "<f4", item["vertices"] * 6).reshape(-1, 6)
            i = np.fromfile(f, "<u4", item["indices"])
            name = item["body"]
            if name == WRIST or name.startswith("right_hand_"):
                hand[name] = v, i
    return hand


def add_grip(scene, sport):
    """Use after Scene.g1(racket=True). The simulator provides the racket."""
    # The cylinder axis and midpoint are fixed by each MJCF wrist mount.
    angle, slide = {"tabletennis": (0.85, 0.021), "badminton": (0.0, 0.003)}[sport]
    axis = np.array([np.cos(angle), -np.sin(angle), 0.0])
    normal = np.array([np.sin(angle), np.cos(angle), 0.0])
    vertical = np.array([0.0, 0.0, 1.0])
    if sport == "badminton":
        import mujoco as mj

        from ..badminton import GRIP

        mat = np.empty(9)
        mj.mju_quat2Mat(mat, np.array(GRIP))
        axis, normal, vertical = (mat.reshape(3, 3) @ d for d in (axis, normal, vertical))
    x = 0.8 * normal - 0.6 * vertical
    frame = np.column_stack((x, np.cross(axis, x), axis))
    origin = [0.111, -0.003, 0.0] + slide * axis - frame @ [0.099, 0.031, 0.0]
    _fingers(scene, WRIST, frame, origin)

    # Join the side of the palm to the wrist with a flared, offset ferrule.
    p = np.array([0.045, -0.003, 0])
    q = origin + frame @ [0.070, -0.004, -0.030]
    t = np.linspace(0, 2 * np.pi, 49)[:, None]
    wrist = np.cos(t) * [0, 1, 0] + np.sin(t) * [0, 0, 1]
    palm = np.cos(t) * normal + np.sin(t) * vertical
    a = p + 0.024 * wrist
    b = q + 0.018 * palm
    v = np.array([a, b])
    n = np.cross(np.roll(v, -1, axis=1) - np.roll(v, 1, axis=1), b - a)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    scene.add(WRIST, grid(v, n), (66, 72, 82), 2)
    scene.add(WRIST, tube([0.039, -0.003, 0], p, 0.026, 40), BLACK, 2)
    scene.add(WRIST, tube(q - 0.004 * axis, q + 0.004 * axis, 0.018, 40), BLACK, 2)


def bat_grips(scene, grips, axes):
    """Fit the two palm centers and grip directions defined by the bat drill."""
    for side, center, axis in zip(("left", "right"), grips, axes):
        wrist = side + "_wrist_yaw_link"
        x = np.array([1.0, 0.0, 0.0]) - axis[0] * axis
        x /= np.linalg.norm(x)
        y = np.cross(axis, x)
        frame = np.column_stack((x, -y if side == "left" else y, axis))
        origin = center - frame @ [0.099, 0.031, 0.0]
        _fingers(scene, wrist, frame, origin)
        start = [0.038, 0.003 if side == "left" else -0.003, 0]
        end = origin + frame @ [0.065, -0.003, 0]
        scene.add(wrist, tube(start, end, 0.025, 48, 0.023), (63, 69, 77), 2)
        scene.add(wrist, tube(start, start + 0.009 * x, 0.026, 48), BLACK, 2)


def _fingers(scene, wrist, frame, origin):
    x, _, axis = frame.T
    hand = _hand()

    def link(name, p, theta=0, rubber=False):
        key = WRIST if not name else "right_hand_" + name + "_link"
        v, i = hand[key]
        if key == WRIST:
            # Retain the Dex3 palm on the distal side of the mount.
            f = i.reshape(-1, 3)
            i = f[v[f, 0].max(1) > 0.055].ravel()
            v[:, 0] = np.maximum(v[:, 0], 0.055)
        c, s = np.cos(theta), np.sin(theta)
        r = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        rot = frame @ r
        vertices = np.c_[v[:, :3] @ rot.T + origin + frame @ p, v[:, 3:] @ rot.T]
        scene.add(wrist, (vertices, i), (58, 65, 74) if rubber else METAL, 2 if rubber else 1)
        return r

    # Joint positions are from the arena's G1 hand. The four angles fit
    # opposing thumb and fingertips to the surface of the 15 mm radius grip.
    link("", np.zeros(3))
    link("thumb_0", [0.067, -0.003, 0])
    p = np.array([0.0645, 0.0163, 0])
    r = link("thumb_1", p, -0.25622)
    link("thumb_2", p + 0.0458 * r[:, 1], -0.25622 - 1.55489, True)
    for digit, z in [("index", 0.0285), ("middle", -0.0285)]:
        p = np.array([0.1192, -0.0046, z])
        r = link(digit + "_0", p, 1.27711)
        link(digit + "_1", p + 0.0458 * r[:, 0], 1.27711 + 1.35117, True)

    # Rounded heel plate opposite the fingertips.
    q = origin + frame @ [0.055, -0.004, 0.0]
    cap, indices = tube([-0.004, 0, 0], [0.002, 0, 0], 1, 48, 1.06)
    scale = np.array([1.0, 0.023, 0.035])
    cap[:, :3] = (cap[:, :3] * scale) @ frame.T + q
    cap[:, 3:] = (cap[:, 3:] / scale) @ frame.T
    cap[:, 3:] /= np.linalg.norm(cap[:, 3:], axis=-1, keepdims=True)
    scene.add(wrist, (cap, indices), BLACK, 2)
    for offset in (-0.023, 0.023):
        screw = q + offset * axis
        scene.add(wrist, tube(screw - 0.0045 * x, screw, 0.0032, 20), (148, 155, 162), 1)
        scene.add(wrist, tube(screw - 0.0048 * x, screw, 0.0016, 6), BLACK, 2)
