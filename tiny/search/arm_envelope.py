"""Closed-form arm command bounds over the entire faster-shuttle feed box.

This bounds TARGETS, with no statement about actual joint angles, collision,
landing or recovery away from the separately simulated feed cases.
"""

import json

import numpy as np

from tiny import badminton as b

from ..reports import DATA
from ..variants.badminton import m as encoded
from ..variants.badminton_readable import RACKET_WEIGHTS as W


def envelope():
    # For w before recovery, prepare, strike and follow are nonoverlapping
    # rises. Once recovery starts each still dominates it. Thus the arm's
    # features obey 1 >= b >= p >= j >= 0, a convex combination of four
    # positions. Only the two interior vertices depend on the feed.
    np.testing.assert_array_equal(encoded[76:].reshape(7, 7), W)
    assert (np.pi - 4.8) / 9 < -2.8 / 24
    assert (np.pi - 2.8) / 24 < 0.42 / 11
    assert 1.25 / 4.8 > 0.42 / 11 and 11 > 4.8
    model = b.make()
    home = b.HOME[22:]
    ranges = model.actuator_ctrlrange[22:]
    assert np.max(np.abs(ranges - model.jnt_range[23:30])) <= np.finfo(float).eps
    v0, v1 = 10.6, 11.66
    center = 2.09 + (180 / v0 - 8.2) / v0
    h0 = -0.1
    h1 = center + 0.1 - 2.09 + (8.2 - 180 / v1) / v1
    # These slightly expanded bounds cover rounding in the feed constants.
    assert -0.101 < h0 < h1 < 0.308
    h0, h1 = -0.101, 0.308
    lanes = [-0.101, 0.101]
    span = v1 - v0
    # Height derivative is (360-8.2v)/v³, decreasing across this interval.
    dh_min = (360 - 8.2 * v1) / v1**3
    assert dh_min > 0
    # Initial shoulder B = -46 -80h +42y -36h² +144(v-10.6)h³. Both
    # dB/dh at fixed v, and total dB/dv at fixed launch z, stay negative.
    slope_upper = -80 - 72 * h0 + 432 * span * h1 * h1
    speed_upper = slope_upper * dh_min + 144 * h1**3
    assert slope_upper < 0 and speed_upper < 0
    upper = home.copy()
    lower = home.copy()
    end = home + W[:3].sum(axis=0) / 36
    upper = np.maximum(upper, end)
    lower = np.minimum(lower, end)
    vertices = []
    for phase in [1, 2]:
        # phase 1 = full preparation. phase 2 = strike, before follow.
        C = W[0] + (W[1] if phase == 2 else 0)
        L = 3 * W[3] + (W[6] if phase == 1 else 0)
        Y = W[4]
        Q = 3 * W[5]
        lo = np.empty(7)
        hi = np.empty(7)
        for k in range(7):
            H = [h0, h1]
            if phase == 1 and k == 0:
                assert (C[k], L[k], Y[k], Q[k]) == (-46, -80, 42, -36)
                # At fixed speed the smaller angle occurs at larger h.
                # At fixed z the angle shrinks as v increases. Therefore
                # minima use the highest v and h, maxima the lowest.
                candidates = [
                    C[k] + L[k] * h + Y[k] * y + Q[k] * h * h + 144 * s * h**3
                    for h, s in [(h0, 0), (h1, span)]
                    for y in lanes
                ]
            else:
                if Q[k] != 0:
                    x = -L[k] / (2 * Q[k])
                    if h0 < x < h1:
                        H.append(x)
                candidates = [C[k] + L[k] * h + Y[k] * y + Q[k] * h * h for h in H for y in lanes]
            lo[k] = home[k] + min(candidates) / 36
            hi[k] = home[k] + max(candidates) / 36
        vertices.append(dict(lower=lo.tolist(), upper=hi.tolist()))
        lower = np.minimum(lower, lo)
        upper = np.maximum(upper, hi)
    margin = np.minimum(lower - ranges[:, 0], ranges[:, 1] - upper)
    assert np.all(margin > 0)
    names = [model.actuator(k).name for k in range(22, 29)]
    return dict(
        speed=[v0, v1],
        launch_y=[-0.4, -0.2],
        launch_z=[center - 0.1, center + 0.1],
        h=[h0, h1],
        lane=lanes,
        upper_slope=float(slope_upper),
        upper_speed=float(speed_upper),
        arm_joints=names,
        intermediate_vertices=vertices,
        limits=ranges.tolist(),
        lower=lower.tolist(),
        upper=upper.tolist(),
        margin=margin.tolist(),
        min_margin=float(margin.min()),
    )


if __name__ == "__main__":
    out = envelope()
    print(out["arm_joints"], out["margin"])
    DATA.mkdir(exist_ok=True, parents=True)
    (DATA / "badminton-arm-limits.json").write_text(json.dumps(out, indent=2) + "\n")
