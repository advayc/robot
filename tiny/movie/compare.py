"""Direct matched comparisons at the original limit and ten percent beyond it."""

from __future__ import annotations

import argparse
import json
import re
from hashlib import sha256
from importlib import import_module
from pathlib import Path

import numpy as np
from PIL import Image

from ..reports import DATA, snippet
from ..search.extension import TESTS
from .encode import PROOF, VIDEO, board, render
from .lettering import BLUE, INK, MUTED, SLATE, SPORT, Plate, measure, white
from .replay import Replay
from .sports import arc, path
from .studio import Camera
from .timeline import Cut, Film, ease, paste, speed

RED = (185, 46, 32)
TITLES = {"basketball": "Move the hoop 10% farther", "badminton": "Feed the shuttle 10% faster"}
PAIRS = {"basketball": 0, "badminton": 5}


def variant(name):
    return Path(import_module("tiny.variants." + name).__file__).read_bytes()


def sources(name):
    first, second = snippet(name), variant(name)
    return b"\n".join(
        f"# {label}/{name}.py ({len(data)} bytes)\n".encode() + data
        for label, data in [("policies", first), ("variants", second)]
    )


def read(name, extended):
    label = "adapted" if extended else "extension"
    result = json.loads((DATA / f"{name}-{label}.json").read_bytes())
    field, low, high = TESTS[name]
    assert (result["field"], result["base"], result["extended"]) == (field, low, high)
    code = variant(name) if extended else snippet(name)
    assert sha256(code).hexdigest() == result["policy_sha256"]
    assert result["policy_bytes"] == len(code)
    assert len(result["trials"]) == 2 * result["pairs"]
    for j, limit in enumerate((low, high)):
        rows = result["trials"][j::2]
        assert sum(row["active"]["passed"] for row in rows) == result["passed"][j]
        for i, item in enumerate(rows):
            assert item["case"][field] == limit and item["pair"] == i and item["extended"] == bool(j)
            assert item["case"] == {**result["trials"][2 * i]["case"], field: limit}
    return result


def perform(name, report, index, alternate=False):
    item = report["trials"][index]
    game = import_module("tiny." + name)
    p = import_module("tiny." + ("variants" if alternate else "policies") + "." + name)
    case = item["case"]
    model = game.make(case) if name == "basketball" else game.make()
    row, q = game.run(model, case, policy=p.f, record=True)
    assert json.loads(json.dumps(row, allow_nan=False)) == item["active"]
    return Replay(name, model, row, q, case, index)


def hold_text(plate, x, y, text, size=38, color=INK, weight="Regular", mono=False):
    w = plate.label(x, y, text, size, weight, color, "ms", mono)
    assert w / 2 <= min(x, 1920 - x) - 24, (text, w)
    return w


def footer(p, rate, title):
    p.label(62, 1021, title, 32, "Regular", MUTED, halo=2)
    p.label(1858, 1021, speed(rate), 32, "Medium", MUTED, "rs", halo=2)


def panel(im, src, at, scale, mask=None):
    im.paste(src, tuple(round(c * scale) for c in at), mask)


def border_mask(width, height, scale, fade):
    # Only the limits of inset closeups are softened. An opaque interior
    # keeps all the mechanism and the contact area in the camera image.
    x, y = np.meshgrid(
        np.arange(width * scale, dtype=np.float32),
        np.arange(height * scale, dtype=np.float32),
        sparse=True,
    )
    ax = np.minimum(x, width * scale - x - 1)
    ay = np.minimum(y, height * scale - y - 1)
    alpha = np.clip(np.minimum(ax, ay) / (fade * scale), 0, 1)
    return Image.fromarray(np.rint(alpha * alpha * (3 - 2 * alpha) * 255).astype("uint8"))


def original(film, reps, data):
    hoops = film.name == "basketball"
    rate = 0.4
    p = Plate()
    amount = data["policy_bytes"]
    n = data["pairs"]
    title = "Shooting distance" if hoops else "Shuttle speed"
    for j, r in enumerate(reps):
        mid = 480 + 960 * j
        length = r.case["distance" if hoops else "v"]
        hold_text(p, mid, 96, f"{length:.2f} {'m' if hoops else 'm/s'}", 72, INK, "Semibold")
        hold_text(
            p,
            mid,
            166,
            f"{data['passed'][j]} / {n} " + ("clean baskets" if hoops else "within limits"),
            47,
            RED,
            "Semibold",
        )
    for row in data["trials"]:
        assert row["active"]["made" if hoops else "returned"]
    if not hoops:
        assert sum(row["active"]["limit_excess"] > 0 for row in data["trials"]) == 2
    bottom = (
        "All 256 went in. A clean shot clears the rim and backboard."
        if hoops
        else "All 256 landed in bounds. In two swings the shoulder target exceeded its limit."
    )
    hold_text(p, 960, 952, bottom, 42, INK, "Medium")
    footer(p, rate, f"Unitree G1   ·   {title}   ·   {amount} bytes   ·   {n} matched pairs")
    plate = p.raster(film.scale)
    cams = [
        Camera((r.hoop[0] * 0.5, 0, 1.83), 4.49, -74, 8, 0.1)
        if hoops
        else Camera((-2.015, -0.049, 1.014), 2.37, -51, 8, 0.127)
        for r in reps
    ]

    def draw(t):
        im = white(film.scale)
        for i, (r, c) in enumerate(zip(reps, cams)):
            view = film.draw(r, rate * t, c, 960, 716, wide=hoops, feather=32)
            panel(im, view, (960 * i, 181), film.scale)
        return paste(im, plate)

    return Cut("original", 5.25, draw, tuple(r.trial for r in reps), rate)


def controller(film, r, code, label, alternate=False):
    hoops = film.name == "basketball"
    # Reuse the same page layout as the single-task editions.
    if hoops:
        cam = arc((0.1, -0.025, 0.832), 2.045, -20 if alternate else -104, -69, 7)
    else:
        cam = arc((-2.03, -0.091, 1.021), 2.39, -46 if alternate else -87, -66, 8, 0.123)
    main = film.code
    try:
        film.code = code
        cut = film.intro(r, cam, 1110 if hoops else 1104, 5.8, 0.25)
    finally:
        film.code = main
    cut.name = label
    return cut


def decode(film, r):
    """Unpack one real entry of the very policy that generated this replay."""
    hoops = film.name == "basketball"
    rate = 0.12 if hoops else 0.1
    full = film.code.decode()
    offset = 0 if hoops else 76
    packed = full.split('b"', 1)[1].split('"', 1)[0]
    token = packed[offset : offset + (2 if hoops else 1)]
    if hoops:
        match = re.search(r"@\[(\d+),1\]-(\d+)", full)
        assert match
        radix, bias = map(int, match.groups())
        a, b = map(ord, token)
        assert a * radix + b - bias == 489
        title, math, angle, caption = (
            "Two bytes per weight",
            f"{a} × {radix} + {b} − {bias:,} = 489",
            "489 / 2,150 ≈ 0.23 rad",
            "Base term for waist rotation",
        )
    else:
        assert token == "!" and ord(token) - 79 == -46
        title, math, angle, caption = (
            "One byte per weight",
            "33 − 79 = −46",
            "−46 / 36 ≈ −1.28 rad",
            "First term for shoulder pitch",
        )
    duration = 4.85
    p = Plate()
    x = 1392
    hold_text(p, x, 266, title, 69, INK, "Semibold")
    line = packed[offset : offset + 13]
    cell = measure("0", 82, "Medium", True)
    origin = x - (len(line) / 2) * cell
    p.label(origin, 439, token, 82, "Bold", RED, mono=True)
    p.label(origin + cell * len(token), 439, line[len(token) :], 82, "Medium", SLATE, mono=True)
    p.rule(origin, origin + cell * len(token), 466, RED, 5)
    hold_text(p, x, 897, caption, 42, SLATE)
    hold_text(p, x, 1020, "MuJoCo simulation   ·   " + speed(rate), 32, MUTED)
    plate = p.raster(film.scale)
    layers = []
    for text, y, color in [(math, 573, INK), (angle, 708, RED)]:
        layer = Plate(1000, 112)
        layer.label(500, 78, text, 51, "Semibold", color, "ms")
        layers.append((layer.raster(film.scale), y - 78))

    def draw(sec):
        u = ease(sec / duration)
        time = (r.row["release"] - 0.328 if hoops else r.row["contact"] - 0.235) + rate * sec
        cam = (
            Camera((0.097, -0.037, 1.178), 1.35, -45 - 57 * u, 8, 0.142)
            if hoops
            else Camera((-2.04, -0.133, 1.314), 1.595, -103 + 65 * u, 11, 0.143)
        )
        im = white(film.scale)
        im.paste(film.draw(r, time, cam, 880, 1080), (0, 0))
        paste(im, plate)
        for j, (frame, y) in enumerate(layers):
            a = ease((sec - 0.88 - j * 1.12) / 0.25)
            if a > 0:
                mask = frame if a == 1 else frame.getchannel("A").point(lambda v: round(v * a))
                panel(im, frame, (x - 500, y + 13 * (1 - a)), film.scale, mask)
        return im

    return Cut("weight", duration, draw, (r.trial,), rate)


def macro_camera(r, t, u):
    if r.name == "basketball":
        return Camera(
            (r.hoop[0] - 0.066 + 0.109 * u, 0, 3.21 - 0.384 * u),
            1.09,
            -132 + 17 * u,
            42 - 13 * u,
            0.148,
        )
    r.poses(r.row["contact"])
    target = r.data.site("racket_center").xpos.copy()
    return Camera(tuple(target + (0.034, 0, 0.019)), 0.465, -59 - 14 * u, 13, 0.151)


def follow(r, t):
    """Smoothed displacement for a camera tracking a fast shuttle after impact."""
    hit = r.row["contact"]
    i = round(t / r.dt)
    window = round(0.012 / r.dt)
    center = r.q[i - window : i + window + 1, 36:39].mean(axis=0)
    return center - r.position(hit)


def miss(film, r):
    hoops = film.name == "basketball"
    rate = 0.12 if hoops else 0.03
    duration = 3.3 if hoops else 4.3
    p = Plate()
    if hoops:
        assert not r.row["clean"] and r.row["made"]
        title = "In off the rim"
        sub = "Watch the front edge."
        start = r.row["cross"] - 0.264
        label = "2.31 m"
    else:
        assert r.row["returned"] and r.row["limit_excess"] > 0
        title = f"{1000 * r.row['center_error']:.0f} mm off center"
        sub = "The high feed pushes the swing to its limit."
        start = r.row["contact"] - 0.052
        label = "11.66 m/s"
    p.label(63, 100, title, 67, "Semibold", INK, halo=5)
    p.label(64, 163, sub, 39, "Regular", SLATE, halo=4)
    p.label(
        62 if hoops else 1858,
        1021,
        f"{label}   ·   {len(film.code)} bytes   ·   Trial {r.trial // 2 + 1} of 128",
        32,
        "Regular",
        MUTED,
        "ls" if hoops else "rs",
        halo=3,
    )
    p.label(63, 228, speed(rate), 32, "Medium", SLATE, halo=3)

    def camera(t, s):
        c = macro_camera(r, t, ease(s))
        if hoops:
            return Camera(
                (c.center[0] - 0.228, 0, c.center[2] + 0.068), 1.032, -123 + 14 * ease(s), 29, 0.122
            )
        a = t - r.row["contact"]
        motion = 0.28 * ease(-a / 0.045) + 0.81 * ease((a + 0.01) / 0.052)
        framing = np.array(c.center) + (-0.085, -0.022, 0.012) + motion * follow(r, t)
        return Camera(tuple(framing), 0.49, c.az, c.el, c.lens)

    return film.shot(r, camera, duration, rate, start, p, "contact", hoops)


def change(film, rep, extra):
    hoops = film.name == "basketball"
    size = len(extra) - len(film.code)
    assert size > 0
    duration = 5
    rate = 0.125
    p = Plate()
    x = 1355
    hold_text(p, x, 235, f"+{size} bytes", 95, RED, "Semibold")
    hold_text(p, x, 331, "Adjust the release" if hoops else "Delay the swing", 55, INK, "Semibold")
    if hoops:
        a, b = "Beyond 2.10 m, the starting grip", "changes how the robot aims."
        key = "d=maximum(X-2.1,0)"
        second = "u+=d*"
        onset = rep.row["release"] - 0.35
    else:
        a, b = "For high, fast feeds, start a little later", "and turn the shoulder a little less."
        key = "e=maximum(v-10.6,0)*h**3"
        second = "if e:a[22]+=4*e*(b-p)"
        onset = rep.row["contact"] - 0.325
    assert key in extra.decode() and second in extra.decode()
    if hoops:
        # Two complete, contiguous fragments of the actual source.
        second = next(s.strip() for s in extra.decode().splitlines() if second in s)
        for i, part in enumerate([key, second[:26], second[26:]]):
            hold_text(p, x, 476 + i * 57, part, 42, RED if i == 0 else INK, "Medium", True)
    else:
        hold_text(p, x, 505, key, 49, RED, "Medium", True)
        hold_text(p, x, 600, second, 49, INK, "Medium", True)
    hold_text(p, x, 760, a, 44, SLATE)
    hold_text(p, x, 819, b, 44, SLATE)
    hold_text(p, x, 1020, "MuJoCo simulation   ·   " + speed(rate), 32, MUTED)
    plate = p.raster(film.scale)

    def draw(t):
        f = ease(t / duration)
        camera = (
            Camera((0.095, -0.028, 0.828), 2.018, -75 + 46 * f, 6, 0.139)
            if hoops
            else Camera((-2.04, -0.074, 0.994), 2.38, -86 + 55 * f, 9, 0.13)
        )
        im = white(film.scale)
        im.paste(film.draw(rep, onset + t * rate, camera, 844, 1080), (0, 0))
        return paste(im, plate)

    return Cut("adjustment", duration, draw, (rep.trial,), rate)


def zoom(film, old, new, data, revised, *, face_on=False):
    hoops = film.name == "basketball"
    # Use consecutive solver samples. Each view gets the same elapsed time
    # and camera on both sides. Contact times are deliberately not aligned.
    duration = 2.7
    rate = 0.12 if hoops else 0.03
    p = Plate()
    reps = old, new
    assert old.case == new.case
    for i, (r, report) in enumerate(zip(reps, (data, revised))):
        mid = 480 + 960 * i
        hold_text(p, mid, 103, f"{report['policy_bytes']} bytes", 73, INK, "Semibold")
        if hoops:
            text = f"{report['passed'][1]} / {report['pairs']} clean"
        else:
            text = f"{r.row['center_error'] * 1000:.0f} mm off center"
        hold_text(p, mid, 175, text, 51, RED, "Semibold")
    if face_on:
        desc = "Same shots, viewed from above" if hoops else "Same returns, facing the strings"
    elif hoops:
        desc = "Same grip, same distance, same 3.05 m rim"
    else:
        desc = "Same launch point and speed, measured from the center of the strings"
    hold_text(p, 960, 941, desc, 41, INK, "Medium")
    footer(
        p,
        rate,
        f"{'2.31 m' if hoops else '11.66 m/s'}   ·   Trial {old.trial // 2 + 1} of {data['pairs']}   ·   MuJoCo simulation",
    )
    labels = p.raster(film.scale)
    t0 = min(r.row["cross" if hoops else "contact"] for r in reps) - (0.14 if hoops else 0.034)
    mask = border_mask(924, 692, film.scale, 36)
    if not hoops:
        centers = []
        for r in reps:
            r.poses(r.row["contact"])
            centers.append(r.data.site("racket_center").xpos.copy())
        center = np.mean(centers, axis=0)

    def draw(t):
        im = white(film.scale)
        u = ease(t / duration)
        if hoops:
            cam = (
                Camera(tuple(old.hoop), 0.788, -90, 82, 0.075)
                if face_on
                else macro_camera(old, t0 + rate * t, u)
            )
        elif face_on:
            cam = Camera(tuple(center - (0.0, 0.0, 0.025)), 0.486, 11, 33, 0.086)
        else:
            # Share the camera motion, so the comparison preserves the true timing offset.
            at = t0 + rate * t
            motion = ease((at - old.row["contact"] + 0.006) / 0.049)
            focal = center + (0.016, 0, 0.008) + 0.25 * motion * (follow(old, at) + follow(new, at))
            cam = Camera(tuple(focal), 0.466 + 0.157 * motion, -53 - 13 * u, 10, 0.115)
        for i, r in enumerate(reps):
            view = film.draw(r, t0 + rate * t, cam, 924, 692, wide=hoops)
            panel(im, view, (18 + 960 * i, 202), film.scale, mask)
        return paste(im, labels)

    title = "second-angle" if face_on else "matched-contact"
    return Cut(title, duration, draw, (old.trial, new.trial), rate)


def final(film, rep, data):
    hoops = film.name == "basketball"
    rate = 1
    n = data["pairs"]
    count = data["passed"][1]
    p = Plate()
    title = f"{count} / {n}"
    low = "2.10 m" if hoops else "10.60 m/s"
    high = "2.31 m" if hoops else "11.66 m/s"
    report = "clean baskets" if hoops else "returns within limits"
    hold_text(p, 1390, 377, title, 119, RED, "Semibold")
    hold_text(p, 1390, 469, report + " at " + high, 50, INK, "Semibold")
    p.rule(1040, 1740, 574)
    hold_text(p, 1390, 671, "At " + low + ", every motor command", 42, SLATE)
    hold_text(p, 1390, 730, "matched the original.", 42, SLATE)
    footer(
        p,
        rate,
        f"Unitree G1   ·   {SPORT[film.name]}   ·   {data['policy_bytes']} bytes   ·   MuJoCo simulation",
    )
    plate = p.raster(film.scale)
    until = rep.row["cross" if hoops else "land_time"]
    trail = path(rep, until, 0.377, (187, 70, 32) if hoops else BLUE, 4, panel_width=960)

    def draw(t):
        im = white(film.scale)
        cam = (
            Camera((1.231, -0.018, 1.825), 4.72, -68, 9, 0.095)
            if hoops
            else Camera((0.64, -0.01, 1.29), 6.96, -75 + 2.9 * t, 14, 0.094)
        )
        view = film.draw(rep, t, cam, 960, 960, wide=True)
        trail(view, t, cam)
        panel(im, view, (0, 12), film.scale)
        return paste(im, plate)

    return Cut("result", 3.3 if hoops else 3.1, draw, (rep.trial,), 1)


def comparison(film):
    name = film.name
    data, revised = read(name, False), read(name, True)
    assert data["seed"] == revised["seed"] and data["pairs"] == revised["pairs"] == 128
    assert data["policy_sha256"] == revised["original_sha256"]
    assert revised["unchanged_base_ticks"] > 0
    assert data["passed"][0] == revised["passed"][0] == 128
    for a, b in zip(data["trials"], revised["trials"]):
        assert a["case"] == b["case"]
        if not a["extended"]:
            assert a == b
    k = 2 * PAIRS[name]
    a, b = perform(name, data, k), perform(name, data, k + 1)
    c = perform(name, revised, k + 1, True)
    assert not b.row["passed"] and c.row["passed"]
    extra = variant(name)
    return [
        original(film, (a, b), data),
        controller(film, a, film.code, "source"),
        decode(film, a),
        miss(film, b),
        change(film, c, extra),
        controller(film, c, extra, "new-source", True),
        zoom(film, b, c, data, revised),
        zoom(film, b, c, data, revised, face_on=True),
        final(film, c, revised),
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", metavar="sport")
    parser.add_argument("--quality", type=float, default=2)
    parser.add_argument("--board", action="store_true")
    parser.add_argument("--samples", type=int, default=4)
    parser.add_argument("--join", action="store_true")
    args = parser.parse_args()
    if set(args.tasks) - TESTS.keys():
        parser.error("Choose basketball or badminton")
    if args.join and args.board:
        parser.error("Join finished video files or make a storyboard")
    if not args.join and not args.tasks:
        parser.error("Enter a sport or --join")
    for name in args.tasks:
        scale = 1 if args.board else 2
        film = Film(name, args.quality, scale)
        cuts = comparison(film)
        if args.board:
            board(name, cuts, PROOF / "comparisons", args.samples)
        else:
            render(
                name,
                sources(name),
                cuts,
                VIDEO / "uhd/comparisons",
                2,
                hd_folder=VIDEO / "comparisons",
                title=TITLES[name],
            )
    if args.join:
        from .reel import join

        for scale in (1, 2):
            join(
                "comparison",
                "Ten percent harder",
                {k: (v, None) for k, v in TITLES.items()},
                scale,
                subdir="comparisons",
                source=sources,
            )


if __name__ == "__main__":
    main()
