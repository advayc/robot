"""Film the stock Gymnasium Robotics environments at their actual step positions."""

import numpy as np

from .studio import Camera
from .timeline import Film, ease, headline


def fetch(film: Film):
    a, b, c = (film.replay(i) for i in (664, 1020, 673))
    count = sum(row["active"]["held"] for row in film.rows)
    total = len(film.rows)

    def hero(frac):
        return Camera((1.026, 0.756, 0.55), 1.60, -60 + 14 * ease(frac), 13, 0.13)

    yield film.intro(a, hero, 885, 6, rate=0.25, left_fade=90)

    wide = Camera((1.04, 0.728, 0.543), 1.67, -42, 16, 0.19)
    yield film.shot(
        b,
        wide,
        2,
        1,
        0,
        headline("Pick and place", 1, left="FetchPickAndPlace-v4", right="Tabletop target"),
        "realtime",
    )

    # Follow the uncut approach, grasp and lift with a small upward camera move.
    def wrist(t, frac):
        v = ease((t - 0.56) / 0.47)
        return Camera((1.41, 0.732, 0.545 + 0.101 * v), 0.448 + 0.021 * v, -32 - 9 * ease(frac), 14, 0.18)

    tag = headline("", 0.2)
    yield film.shot(c, wrist, 4.5, 0.2, 0.245, tag, "detail")

    cameras = [Camera((1.04, 0.75, 0.56), 1.65, -51, 13, 0.14) for i in range(3)]

    def target(rep):
        dy = rep.row["goal"][2] - rep.row["start"][2]
        return "On the table" if abs(dy) < 0.005 else f"{dy * 100:.0f} cm above"

    group = [b, c, a]
    yield film.lineup(
        group,
        cameras,
        [0] * 3,
        [target(rep) for rep in group],
        "Three target heights",
        f"{count:,} / {total:,} targets held for the final 8 steps",
        5,
        0.4,
        "FetchPickAndPlace-v4",
        trim=47,
    )


def hand(film: Film):
    group = [film.replay(i) for i in (749, 505, 646, 637)]
    a, b, c, d = group
    count = sum(row["active"]["held"] for row in film.rows)
    assert [r.row["index"] for r in group] == [0, 1, 2, 3]

    def hero(frac):
        u = ease(frac)
        return Camera((1.011, 0.885, 0.139), 0.319, -17 + 33 * u, 22 + 27 * u, 0.19)

    yield film.intro(a, hero, 1060, 6, 0.2, left_fade=35)

    cam = Camera((1.026, 0.902, 0.150), 0.303, -10, 31, 0.19)
    yield film.shot(
        b,
        cam,
        2,
        1,
        0,
        headline(
            "Middle finger", 1, left="HandReach-v3", right=f"{1000 * b.row['error']:.1f} mm final error"
        ),
        "realtime",
    )
    # Keep the active thumb and target fingertip in view during the pinch.
    point = np.array(c.row["goal"]).reshape(-1, 3)[[2, 4]].mean(0)

    def lens(t, x):
        return Camera(
            tuple(point + [0.008, 0, -0.005]), 0.137, 17 - 34 * ease(x), 19 + 23 * ease(x), 0.25
        )

    yield film.shot(c, lens, 4.5, 0.3, 0.12, headline("", 0.3), "detail")
    cams = [Camera((1.016, 0.908, 0.15), 0.335, 94, 73, 0.15) for r in group]
    yield film.lineup(
        group,
        cams,
        [0] * 4,
        ["Index", "Middle", "Ring", "Little"],
        "Four fingertip targets",
        f"{count:,} / {len(film.rows):,} goals held for the final 8 steps",
        5,
        0.4,
        "HandReach-v3",
    )


def hammer(film: Film):
    low, mid, high, hero = [film.replay(i) for i in (983, 149, 597, 872)]
    count = sum(row["active"]["held"] and row["active"]["clean"] for row in film.rows)

    def angle(frac):
        f = ease(frac)
        return Camera((-0.026, -0.148, 0.144), 0.768 - 0.052 * f, 152 - 29 * f, 42 + 10 * f, 0.15)

    yield film.intro(hero, angle, 886, 6.5, 0.3, left_fade=40)
    cam = Camera((-0.058, -0.225, 0.127), 0.575, -154, 41, 0.14)
    yield film.shot(
        mid,
        cam,
        2,
        1,
        0,
        headline(
            "Adroit Hand",
            1,
            left="AdroitHandHammer-v2",
            right=f"{100 * mid.row['height']:.1f} cm nail height",
        ),
        "realtime",
    )

    def fingers(t, x):
        return Camera(
            (-0.008, -0.214, 0.087 + 0.036 * ease((t - 0.78) / 0.24)),
            0.269,
            119 + 25 * ease(x),
            20 + 6 * ease(x),
            0.13,
        )

    yield film.shot(hero, fingers, 3.25, 0.24, 0.23, headline("", 0.24), "grip")

    def strike(t, x):
        return Camera(
            (-0.041, -0.047, high.row["height"]), 0.232, 117 + 20 * ease(x), 46 - 17 * ease(x), 0.16
        )

    yield film.shot(
        high,
        strike,
        3.5,
        0.12,
        high.row["contact"] - 0.2,
        headline("", 0.12, right=f"{high.row['impact_speed']:.2f} m/s at impact"),
        "impact",
    )
    group = [low, mid, high]
    cameras = [Camera((-0.046, -0.157, 0.14), 0.668, 135, 38, 0.13) for _ in group]
    yield film.lineup(
        group,
        cameras,
        [0] * 3,
        [f"{r.row['height'] * 100:.1f} cm" for r in group],
        "Three nail heights",
        f"{count:,} / {len(film.rows):,} nails driven with the grip intact",
        5,
        0.4,
        "AdroitHandHammer-v2",
        trim=23,
    )
