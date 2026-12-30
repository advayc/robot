"""Display compliance using recorded contact distances and ball coordinates.

The simulation has already finished before this module runs. These mesh updates
only draw the parts of the foam and net that a rigid primitive cannot show.
"""

import numpy as np

from .studio import ball

R = 0.0889
NY, NZ = 31, 21
Y, Z = np.meshgrid(np.linspace(-1.54, 1.54, NY), np.linspace(0.014, 2.04, NZ))


def contacts(m, d):
    """Outward contact directions, in the frame of the foam ball."""
    k = m.geom("foam_ball").id
    pairs = d.contact.geom
    use = np.flatnonzero((pairs == k).any(1) & (d.contact.dist < 0))
    if not len(use):
        return []
    orient = d.geom_xmat[k].reshape(3, 3)
    normals = d.contact.frame[use, :3] @ orient
    signs = np.where(pairs[use, 0] == k, 1.0, -1.0)
    return list(zip(-d.contact.dist[use], normals * signs[:, None]))


class Foam:
    key = "foam"

    def __init__(self, scene):
        self.start = sum(len(v) for _, v, *_ in scene.parts)
        self.rest, tri = ball((0, 0, 0), R, 80)
        rgb = (248, 66, 35)
        scene.add("sports_ball", (self.rest, tri), rgb, 8)
        self.buffer = np.empty((len(self.rest), 11), dtype="f4")
        self.buffer[:, 6:] = [scene.nodes.index("sports_ball"), *np.array(rgb) / 255, 8]
        scene.moving = self

    def update(self, planes):
        out = self.buffer
        out[:, :6] = self.rest
        if not planes:
            return out
        # The foam expands slightly around the impact. Slide the surface into
        # each measured contact plane and round the transition at its edge.
        p = out[:, :3]
        n = out[:, 3:6]
        depth = max(d for d, _ in planes)
        p *= 1 + 0.134 * depth / R
        for d, axis in sorted(planes, key=lambda item: item[0]):
            h = p @ axis - (R - d)
            blend = min(0.015, d * 0.5)
            u = np.clip((h + blend) / (2 * blend), 0, 1)
            push = np.where(h > blend, h, blend * u * u)
            p -= push[:, None] * axis
            n[:] = (1 - u[:, None]) * n + u[:, None] * axis
        n /= np.maximum(1e-7, np.linalg.norm(n, axis=1, keepdims=True))
        return out


def pocket(track, dt):
    """Damped wave equation on the fixed boundary of the soccer backstop."""
    path = np.zeros((len(track), NZ, NY), dtype="f4")
    arrivals = np.flatnonzero(track[:, 0] > 5.731)
    if not len(arrivals):
        return path
    start = max(2, arrivals[0])
    for i in range(start, len(path)):
        x, y, z = track[i]
        d = path[i - 1]
        p = d[1:-1, 1:-1]
        lap = d[1:-1, :-2] + d[1:-1, 2:] + d[:-2, 1:-1] + d[2:, 1:-1] - 4 * p
        u = p + (p - path[i - 2, 1:-1, 1:-1]) * (1 - 14 * dt) + (dt * 82) ** 2 * lap
        if x > 5.731:
            # Extra clearance for the chord between two knots.
            rr = (Y[1:-1, 1:-1] - y) ** 2 + (Z[1:-1, 1:-1] - z) ** 2
            stop = x - 5.85 + np.sqrt(np.maximum(0, 0.131**2 - rr))
            u = np.where(rr < 0.131**2, np.maximum(u, stop), u)
        path[i, 1:-1, 1:-1] = u
    return path


class Goal:
    key = "pocket"

    def __init__(self, scene):
        ids = np.arange(NY * NZ).reshape(NZ, NY)
        self.a = np.r_[ids[:-1].ravel(), ids[:, :-1].ravel()]
        self.b = np.r_[ids[1:].ravel(), ids[:, 1:].ravel()]
        self.points = np.c_[np.full(Y.size, 5.85), Y.ravel(), Z.ravel()]
        circle = np.linspace(0, 2 * np.pi, 7)
        self.c = np.cos(circle)[None, :, None]
        self.s = np.sin(circle)[None, :, None]
        rings = np.arange(len(self.a) * 14).reshape(len(self.a), 2, 7)
        faces = (rings[:, 0, :-1, None] + [0, 1, 7, 7, 1, 8]).ravel()
        self.start = sum(len(v) for _, v, *_ in scene.parts)
        self.buffer = np.empty((rings.size, 11), dtype="f4")
        rgb = (136, 161, 178)
        self.buffer[:, 6:] = [0, *np.array(rgb) / 255, 0]
        self.update(np.zeros_like(Y))
        scene.add("world", (self.buffer[:, :6], faces), rgb)
        scene.moving = self

    def update(self, offset):
        self.points[:, 0] = 5.85 + offset.ravel()
        start, stop = self.points[self.a], self.points[self.b]
        z = stop - start
        z /= np.linalg.norm(z, axis=1, keepdims=True)
        x = np.cross(z, [1.0, 0, 0])
        x /= np.linalg.norm(x, axis=1, keepdims=True)
        y = np.cross(z, x)
        n = x[:, None, :] * self.c + y[:, None, :] * self.s
        rays = self.buffer.reshape(len(start), 2, 7, 11)
        rays[:, :, :, :3] = np.stack([start, stop], axis=1)[:, :, None, :] + 0.0028 * n[:, None]
        rays[:, :, :, 3:6] = n[:, None]
        return self.buffer


class Strings:
    """Render the compression of the solver's compliant racket face.

    Each captured position fixes the cork and the racket in space. The strings
    use a tensioned membrane profile with the smallest displacement that fits
    the cork. All string ends stay on the frame. No forces feed back into play.
    """

    key = "cork"
    center = np.array([0.443, 0.0])
    radii = np.array([0.128, 0.103])
    radius = 0.00047
    cork_radius = 0.013

    def __init__(self, scene):
        # Weave the 23 cross strings alternately above and below the 29 mains.
        samples, sides = 113, 8
        u = np.linspace(-1, 1, samples)
        axes, lines = [], []
        for axis, count, offset, spacing in [(0, 11, 0.0085, 0.0087), (1, 14, 0.0087, 0.0085)]:
            for i in range(-count, count + 1):
                line = np.empty((samples, 3))
                v = i * offset
                half = self.radii[axis] * np.sqrt(1 - (v / self.radii[1 - axis]) ** 2)
                line[:, axis] = half * u
                line[:, 1 - axis] = v
                line[:, 2] = (-1.0) ** (i + axis) * self.radius * np.cos(np.pi * half * u / spacing)
                lines.append(line)
                axes.append([0, 1, 0] if axis == 0 else [-1, 0, 0])
        self.rest = np.array(lines)
        self.rest[:, :, :2] += self.center
        self.side = np.asarray(axes)[:, None, :]
        self.xy = (self.rest[:, :, :2] - self.center) / self.radii
        self.r2 = np.sum(self.xy**2, axis=2)
        self.sin = np.sin(np.linspace(0, 2 * np.pi, sides + 1))[None, None, :, None]
        self.cos = np.cos(np.linspace(0, 2 * np.pi, sides + 1))[None, None, :, None]
        vertices = np.arange(len(lines) * samples * (sides + 1)).reshape(len(lines), samples, sides + 1)
        first = vertices[:, :-1, :-1].ravel()
        ix = (first[:, None] + [0, 1, sides + 1, 1, sides + 2, sides + 1]).ravel()
        self.start = sum(len(v) for _, v, *_ in scene.parts)
        self.buffer = np.empty((vertices.size, 11), dtype="f4")
        rgb = (94, 111, 128)
        self.buffer[:, 6:] = [scene.nodes.index("sports_racket"), *np.array(rgb) / 255, 0]
        self.tubes(self.rest)
        self.flat = self.buffer.copy()
        scene.add("sports_racket", (self.flat[:, :6], ix), rgb)
        scene.moving = self

    def tubes(self, points):
        tangent = np.gradient(points, axis=1)
        up = np.cross(tangent, self.side)
        up /= np.linalg.norm(up, axis=2, keepdims=True)
        n = self.sin * self.side[:, :, None] + self.cos * up[:, :, None]
        self.buffer[:, :3] = (points[:, :, None] + n * self.radius).reshape(-1, 3)
        self.buffer[:, 3:6] = n.reshape(-1, 3)

    def bend(self, cork):
        c = (cork[:2] - self.center) / self.radii
        if not (0 < cork[2] < 0.0142 and c @ c < 0.95):
            return 0.0, self.rest
        delta = self.xy - c
        # The soft contact in MuJoCo represents a finite patch. A regularised
        # point load on a disk vanishes at the rim, even on off-centre hits.
        d2 = np.sum(delta**2, axis=2)
        shape = np.log1p(np.maximum(0.0, 1 - self.r2) * (1 - c @ c) / (d2 + 0.012))
        shape /= shape.max()
        planar = np.sum((delta * self.radii) ** 2, axis=2)
        # Include the cord radius and 0.08 mm for the chord between samples.
        inside = (self.cork_radius + self.radius + 0.00008) ** 2 - planar
        required = self.rest[:, :, 2] - cork[2] + np.sqrt(np.maximum(inside, 0))
        extent = np.max(np.where(inside > 0, required / np.maximum(shape, 1e-6), 0))
        if extent <= 0:
            return 0.0, self.rest
        deflected = self.rest.copy()
        deflected[:, :, 2] -= extent * shape
        return float(extent), deflected

    def update(self, cork):
        extent, points = self.bend(cork)
        if not extent:
            return self.flat
        self.tubes(points)
        return self.buffer
