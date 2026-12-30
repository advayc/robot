"""Reproduce the final offline fit of the G1 forehand weights.

Run with python -m tiny.search.tabletennis_fit. The starting stroke below
comes from a hand-tuned stance, backswing and follow-through. Nine actual
impacts provide local kinematic derivatives. This script is never imported
by the policy, the simulator, or the audit.
"""

from itertools import product

import mujoco as mj
import numpy as np
from scipy.optimize import least_squares

from tiny import tabletennis as game
from tiny.policies.tabletennis import f

# The body shifts by 1/200 rad per count. Arm rows are 1/100 rad per count,
# in the order bias, swing phase, lane, lane squared, speed, speed squared.
BODY = np.array([3, -2, 2, -5, 2, 3, 4, -2, 0, -9, 6, 3, 36, 6, -2, 28])
ARM = np.array(
    [
        [-22, 4, -28, 20, 27, 6, -3],
        [-48, -18, 11, 27, -5, 14, 3],
        [7, 22, 25, -13, -23, -3, -24],
        [-4, -2, 2, 9, -2, 3, 0],
        [11, -4, 3, 0, -3, 3, 4],
        [9, 10, 0, 0, 7, -4, 0],
    ]
)


def stroke(t, command, v, y, weights=ARM, timing=26.2, windup=3.0):
    def ease(x):
        return np.sin(np.clip(x, -1.6, 1.6))

    phase = 7.5 * t - timing / v
    envelope = (ease(phase + windup) - ease(0.8 * phase - 3)) / 200
    swing = ease(phase)
    lane = (10 * y + 4.8) * (1 - 0.8 * swing * swing)
    speed = v - 5.4
    features = [1, swing, lane, lane * lane, speed, speed * speed]
    command[:16] += envelope * swing * BODY / 2
    command[22:] += features @ weights * envelope


def linearize(model, v, y):
    case = dict(v=v, y=y, z=1.15, vz=1.25)
    score, track = game.run(model, case, record=True, policy=stroke, until=0.82)
    k = round(score["contact"] / game.DT) - 2
    site = model.site("racket_center").id
    data = game.reset(model, case)

    def separation(i):
        data.qpos[:] = track[i]
        mj.mj_forward(model, data)
        return data.qpos[36:39] - data.site_xpos[site]

    prev, delta = separation(k - 2), separation(k)
    relative = (delta - prev) / (2 * game.DT)
    face = data.site_xmat[site].reshape(3, 3)[:, 2]
    pos, rot = np.empty((2, 3, model.nv))
    mj.mj_jacSite(model, data, pos, rot, site)
    dp = pos[:, 28:35]
    dn = np.cross(rot[:, 28:35].T, face).T
    # Changing joint angles changes when the ball meets the plane, as well
    # as where the center of the face is. Include both first-order effects.
    dt = (face @ dp - delta @ dn) / (relative @ face)
    error = delta - face * (delta @ face)
    jacobian = np.outer(relative, dt) - dp - 0.025 * dn
    lane, speed = 10 * y + 4.8, v - 5.4
    return [1, 0, lane, lane * lane, speed, speed * speed], error[1:], jacobian[1:], dn[1:]


def fit():
    model = game.make()
    feeds = list(product([4.75, 5.4, 6.05], [-0.6, -0.48, -0.36]))
    basis, errors, derivatives, normals = map(np.array, zip(*(linearize(model, *c) for c in feeds)))
    lift = [0.3, 0, 0.3, 0.5, 0, 0, 1, 0.6, 0.35]

    def residual(change):
        updates = change.reshape(6, 7)
        joint_delta = basis @ updates
        offset = 100 * errors + np.einsum("nij,nj->ni", derivatives, joint_delta)
        tilt = np.einsum("nij,nj->ni", normals, joint_delta)
        tilt[:, 1] -= lift
        # Discourage changes that pull the upper arm against the torso.
        return np.r_[offset.ravel(), 0.53 * tilt.ravel(), 0.1 * change, 1.2 * updates[:, 1]]

    weights = least_squares(residual, np.zeros(42)).x.round()
    moves = np.vstack((np.eye(42), -np.eye(42)))
    while True:
        scores = [np.linalg.norm(residual(weights + step)) for step in moves]
        if min(scores) >= np.linalg.norm(residual(weights)):
            return ARM + weights.astype(int).reshape(6, 7)
        weights += moves[np.argmin(scores)]


if __name__ == "__main__":
    fitted = fit()
    print("Signed arm weights", fitted, sep="\n")
    print("Packed arm and body weights", bytes((np.r_[fitted.ravel(), BODY] + 85).tolist()))
    # The final timing lets every trial start at rest with a full windup.
    for t, v, y in product(np.linspace(0, 1.8, 901), [4.75, 5.4, 6.05], [-0.6, -0.48, -0.36]):
        expanded, packed = game.HOME.copy(), game.HOME.copy()
        stroke(t, expanded, v, y, fitted, timing=26.0, windup=2.6)
        f(t, packed, v, y)
        np.testing.assert_allclose(expanded, packed, rtol=0, atol=1e-12)
    print("All expanded servo commands match the packed policy.")
