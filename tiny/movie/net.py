"""One-way cloth response for the basketball net.

The shot is simulated and scored before this runs. Twelve staggered cords on
each side of a diamond mesh stretch and swing around the ball. The top loops
stay pinned to the hoop. The mesh never applies impulses to the recorded ball.
"""

import numpy as np

from .studio import ball

N = 12
ROWS = 10
id0 = np.arange((ROWS - 1) * N)
side = np.where((id0 // N) % 2, 1, -1)
A = np.r_[id0, id0]
B = np.r_[id0 + N, (id0 // N + 1) * N + (id0 + side) % N]


def rest():
    k = np.arange(N * ROWS)
    y = k // N
    height = y * 0.047
    radius = 0.220 - 0.113 * np.minimum(1.0, height / 0.34) ** 0.84
    angle = 2 * np.pi * (k % N + (y % 2) / 2) / N
    return np.c_[radius * np.cos(angle), radius * np.sin(angle), -0.009 - height]


def cloth(track, hoop, dt):
    """Damped Verlet integration with length and ball contact constraints."""
    pin = rest()
    p = pin.copy()
    old = p.copy()
    positions = np.broadcast_to(pin, (len(track), *pin.shape)).copy()
    lengths = np.linalg.norm(pin[B] - pin[A], axis=1)
    # A knot can pass outside the sphere, but the middle of a cord cannot cut
    # through it. Account for the sagitta of the longest segment near the ball.
    keepout = 0.129
    shifted = track - hoop
    live = np.flatnonzero((shifted[:, 2] < 0.19) & (shifted[:, 0] > -0.26))
    if not len(live):
        return positions + hoop
    for i in range(live[0], len(track)):
        q = shifted[i]
        prev = p
        # Integrate about the net's gravity-loaded rest pose.
        p = p + (1.0 - dt * 11.2) * (p - old) + (dt * dt * 158) * (pin - p)
        old = prev
        # Adjacent knots resist folds. Diffuse displacement about the hanging
        # shape, leaving whole-net translation and free oscillation intact.
        curve = (p - pin).reshape(ROWS, N, 3)
        p += 0.033 * (np.roll(curve, 1, 1) + np.roll(curve, -1, 1) - 2 * curve).reshape(-1, 3)
        p[N:-N] += 0.017 * (curve[2:] + curve[:-2] - 2 * curve[1:-1]).reshape(-1, 3)
        contact = abs(q[0]) < 0.64 and -0.75 < q[2] < 0.18
        for _ in range(6 if contact else 3):
            v = p[B] - p[A]
            stretch = 1 - lengths / np.maximum(1e-8, np.linalg.norm(v, axis=1))
            diff = v * (0.249 * np.maximum(stretch, stretch * 0.19))[:, None]
            # A,B consist of four disjoint sets of endpoints per ring pair.
            p[:-N] += diff[: len(id0)] + diff[len(id0) :]
            p[N:] -= diff[: len(id0)]
            p[B[len(id0) :]] -= diff[len(id0) :]
            if contact:
                d = p - q
                r = np.maximum(1e-8, np.linalg.norm(d, axis=1))
                p += d * np.maximum(0, keepout / r - 1)[:, None]
            p[:N] = pin[:N]
        positions[i] = p
    assert np.isfinite(positions).all()
    return (positions + hoop).astype("f4")


class Cords:
    """Batched wire and knot geometry for a single dynamic vertex buffer."""

    def __init__(self, scene):
        angle = np.arange(9) * np.pi / 4
        self.c = np.cos(angle)[None, :, None]
        self.s = np.sin(angle)[None, :, None]
        rings = np.arange(len(A) * 18).reshape(len(A), 2, 9)
        a = rings[:, 0, :-1]
        faces = (a[:, :, None] + [0, 1, 9, 9, 1, 10]).ravel()
        self.knots, tri = ball((0, 0, 0), 0.0041, 8)
        self.strands = rings.size
        t = self.strands + len(self.knots) * np.arange(ROWS * N)
        indices = np.r_[faces, (tri[None, :] + t[:, None]).ravel()]
        self.start = sum(len(v) for _, v, *_ in scene.parts)
        self.buffer = np.empty((self.strands + N * ROWS * len(self.knots), 11), dtype="f4")
        self.buffer[:, 6:] = [0, 0.72, 0.78, 0.83, 0]
        self.buffer[self.strands :, 3:6] = np.tile(self.knots[:, 3:], (N * ROWS, 1))
        self.update(rest())
        scene.add("world", (self.buffer[:, :6], indices), (183, 199, 212))
        self.key = "net"
        scene.moving = self

    def update(self, p):
        u, v = p[A], p[B]
        z = v - u
        z /= np.linalg.norm(z, axis=1, keepdims=True)
        x = np.cross(z, [0, 1.0, 0])
        x /= np.linalg.norm(x, axis=1, keepdims=True)
        y = np.cross(z, x)
        n = x[:, None, :] * self.c + y[:, None, :] * self.s
        end = np.stack([u, v], axis=1)[:, :, None, :]
        strands = self.buffer[: self.strands].reshape(len(A), 2, 9, 11)
        strands[:, :, :, :3] = end + 0.00235 * n[:, None]
        strands[:, :, :, 3:6] = n[:, None]
        self.buffer[self.strands :, :3] = (p[:, None, :] + self.knots[None, :, :3]).reshape(-1, 3)
        return self.buffer
