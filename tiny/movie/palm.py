"""Register the static rubber palms to the G1 basketball collision hull."""

import xml.etree.ElementTree as ET

import numpy as np
from scipy.spatial import ConvexHull

from .studio import ROOT


def _refine(vertices, faces):
    """Split long strips before fitting. Two triangles sharing a split edge
    get the same new vertex. Existing creases and finger gaps stay separate.
    """
    used, indices = np.unique(faces.ravel(), return_inverse=True)
    v = vertices[used].astype(float)
    f = indices.reshape(-1, 3)
    for _ in range(6):
        pairs = np.stack([f, np.roll(f, -1, axis=1)], axis=2)
        ends = v[pairs, :3]
        split = np.sum((ends[:, :, 0] - ends[:, :, 1]) ** 2, axis=2) > 0.0045**2
        split &= (ends[..., 0].min(2) < 0.151) & (ends[..., 0].max(2) > 0.046)
        if not split.any():
            break
        edges, mapping = np.unique(np.sort(pairs[split], axis=1), axis=0, return_inverse=True)
        mid = np.full(f.shape, -1)
        mid[split] = len(v) + mapping
        added = v[edges].mean(1)
        added[:, 3:] /= np.maximum(1e-12, np.linalg.norm(added[:, 3:], axis=1, keepdims=True))
        v = np.vstack([v, added])
        count = split.sum(1)
        out = [f[count == 0]]
        # 0,1,2 are the corners. 3,4,5 bisect edges 01,12,20.
        for n, pattern in enumerate(
            [
                [[0, 3, 2], [3, 1, 2]],
                [[1, 4, 3], [3, 4, 2], [3, 2, 0]],
                [[0, 3, 5], [1, 4, 3], [2, 5, 4], [3, 4, 5]],
            ],
            1,
        ):
            select = count == n
            rows = np.arange(select.sum())[:, None]
            order = np.arange(3)[None, :]
            if n == 1:
                order = (order + split[select].argmax(1)[:, None]) % 3
            elif n == 2:
                order = (order + 1 + split[select].argmin(1)[:, None]) % 3
            corners = np.c_[f[select][rows, order], mid[select][rows, order]]
            out.append(corners[:, pattern].reshape(-1, 3))
        f = np.concatenate(out)
    return v, f.ravel()


def _fit(side, vertices, faces):
    # Wrist-local coordinates in mm. Reflect left so +Y is palmar on both.
    sign = 1 if side == "right" else -1
    mm = np.array([1000, 1000 * sign, 1000])
    model = ET.parse(ROOT / "public/arena/g1-basketball-dribble.xml")
    geom = model.find(f".//geom[@name='{side}_rubber_hand_contact']")
    mesh = model.find(f".//mesh[@name='{geom.get('mesh')}']")
    stock = np.fromstring(mesh.get("vertex"), sep=" ").reshape(-1, 3)
    stock += np.fromstring(geom.get("pos"), sep=" ")
    eq = ConvexHull(stock * mm).equations
    eq = eq[eq[:, 1] > 0]
    planes = -eq[:, (0, 2, 3)] / eq[:, 1:2]

    v, f = _refine(vertices, faces)
    x, y, z = (v[:, :3] * mm).T
    take = (x > 46) & (x < 151) & (y > -6) & (z < 38)
    x, y, z = x[take], y[take], z[take]
    heights = np.c_[x, z, np.ones_like(x)] @ planes.T
    first = np.argmin(heights, axis=1)
    h = heights[np.arange(len(x)), first]
    hx, hz = planes[first, :2].T

    # The geometry never depends on shot time, ball or joint positions.
    # Fade at the cuff, tips, back of the hand and thumb. X and Z never
    # change, so the five separate digits retain the exact palm silhouette.
    def ramp(a, b, t):
        u = np.clip((t - a) / (b - a), 0, 1)
        return u * u * (3 - 2 * u), 6 * u * (1 - u) / (b - a)

    a, ax = ramp(46, 98, x)
    b, bx = ramp(151, 115, x)
    c, cz = ramp(38, 25, z)
    bottom, bz = ramp(-42, -32, z)
    c, cz = c * bottom, cz * bottom + c * bz
    d, dy = ramp(-6, 5.2, y)
    # Leave positive thickness even on the face nearest the support plane.
    w = 0.995 * a * b * c * d
    gap = np.maximum(0, h - y)
    w *= gap > 0
    v[take, 1] += sign * w * gap / 1000

    # Transform the normals with the cofactor of the same static map.
    px = w * hx + 0.995 * gap * (a * bx + b * ax) * c * d
    py = 1 - w + 0.995 * gap * a * b * c * dy
    pz = w * hz + 0.995 * gap * a * b * cz * d
    normals = v[take, 3:].copy()
    normals[:, 0] = py * normals[:, 0] - sign * px * normals[:, 1]
    normals[:, 2] = py * normals[:, 2] - sign * pz * normals[:, 1]
    normals /= np.linalg.norm(normals, axis=1, keepdims=True)
    v[take, 3:] = normals
    return v, f


def basketball_palms(scene):
    for k, (node, v, i, rgb, material) in enumerate(scene.parts):
        name = scene.nodes[node]
        if name.endswith("_wrist_yaw_link") and material == 2 and len(i):
            glove, faces = _fit(name.split("_")[0], v, i)
            scene.parts[k] = node, glove, faces, rgb, material
