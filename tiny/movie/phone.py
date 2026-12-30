"""Portrait edits with the full program on screen during every play."""

import argparse
import json
from dataclasses import dataclass
from itertools import product
from unittest.mock import patch

import numpy as np
from PIL import Image

from . import sampling, shuttle_check, timeline
from .check import inspect
from .encode import PROOF, VIDEO, render
from .lettering import BG, BLUE, HEIGHT, MUTED, SLATE, SPORT, WIDTH, Plate, source
from .reel import SHORTS, join
from .sports import path, score
from .studio import Camera
from .timeline import FPS, Cut, Film, ease, speed

SIZE = HEIGHT, WIDTH
TOP = 112


@dataclass(frozen=True)
class View:
    trial: int
    height: int
    action: Camera
    court: Camera
    end: str
    trail: float
    result: str


# The portrait camera is independent of the landscape film. Each sequence
# uses one trial from preparation through recovery, including the replay.
VIEWS = {
    "basketball": View(
        33,
        814,
        Camera((0.10, -0.03, 0.855), 1.98, -68, 8),
        Camera((0.94, 0, 1.78), 4.36, -66, 9, 0.092),
        "cross",
        0.427,
        "clean makes",
    ),
    "badminton": View(
        94,
        896,
        Camera((-2.04, -0.06, 0.954), 2.22, -62, 7),
        Camera((0.53, -0.12, 1.57), 5.48, -67, 12, 0.09),
        "land_time",
        0.35,
        "returns in bounds",
    ),
    "tabletennis": View(
        110,
        1040,
        Camera((-1.63, -0.1, 0.714), 1.76, -50, 11),
        Camera((-0.24, -0.06, 0.673), 3.96, -54, 18, 0.11),
        "land_time",
        0.256,
        "legal returns",
    ),
    "soccer": View(
        110,
        908,
        Camera((0.113, -0.02, 0.665), 1.69, -53, 8),
        Camera((2.64, 0, 1.07), 5.56, -140, 16, 0.109),
        "net",
        0.27,
        "goals",
    ),
    "volleyball": View(
        75,
        1016,
        Camera((-2.27, 0, 0.706), 1.73, -57, 10),
        Camera((0.54, 0.84, 1.71), 7.04, -72, 13, 0.085),
        "land_time",
        0.58,
        "passes in bounds",
    ),
    "dodgeball": View(
        29,
        1064,
        Camera((0.01, 0, 0.688), 1.73, -44, 10),
        Camera((2.91, 0, 1.08), 4.35, -26, 11, 0.09),
        "grounded",
        0.23,
        "dodges",
    ),
    "baseball": View(
        33,
        893,
        Camera((0, 0.49, 0.81), 2.055, -65, 11),
        Camera((5.15, 0.30, 1.34), 6.05, -157, 14, 0.105),
        "land_time",
        0.346,
        "fair hits",
    ),
}


def background(film, rate):
    name, scale = film.name, film.scale
    w, h = SIZE
    p = Plate(w, h)
    p.label(54, 89, SPORT[name], 64, "Semibold")
    p.label(w - 54, 86, speed(rate), 46, "Medium", SLATE, "rs")
    p.rule(0, w, TOP - 2, (200, 208, 218), 1.5)
    y = TOP + VIEWS[name].height + 57
    length = p.label(55, y, "Unitree G1", 55, "Semibold")
    p.label(55 + length + 28, y, f"{len(film.code)} bytes of Python", 46, "Semibold", BLUE)
    p.rule(56, w - 56, y + 28)
    point_size, _ = source(p, film.code, (58, y + 62, w - 105, 1816 - y - 62), 46)
    assert point_size >= 29
    p.label(54, h - 48, "MuJoCo simulation", 34, "Medium", MUTED)
    p.label(w - 54, h - 48, f"{score(film)} {VIEWS[name].result}", 34, "Medium", BLUE, "rs")
    panel = Image.new("RGB", (w * scale, h * scale), BG)
    title = p.raster(scale)
    panel.paste(title, mask=title)
    return panel


def physical_camera(name, rep, kind, t, u):
    view = VIEWS[name]
    if kind == "code":
        c = view.action
        return Camera(c.center, c.height, c.az + 16 - 32 * ease(u), c.el, c.lens)
    if kind == "release":
        # Follow the ball out of the palm while retaining the shooting wrist.
        a = ease(u)
        return Camera(
            (0.105 + 0.095 * a, -0.056, 1.25 + 0.53 * a), 1.054 + 0.32 * a, -48 - 41 * a, 9, 0.125
        )
    if kind == "flight":
        i = round(t / rep.dt)
        radius = round(0.008 / rep.dt)
        observed = rep.q[i - radius : i + radius + 1, 36:39].mean(axis=0)
        a = ease(u)
        height = 0.252 + 0.068 * a
        offset = height * np.array([0.17 - 0.38 * a, 0, 0.083 - 0.134 * a])
        return Camera(tuple(observed + offset), height, -79 - 16 * a, 6, 0.10)
    assert kind == "realtime"
    if name == "dodgeball":
        a = ease((t - 0.065) / 1.22)
        b = ease((t - 0.77) / 0.88)
        return Camera(
            (view.court.center[0] * (1 - a) - 0.38 * a * (1 - b), 0, 1.08 - 0.412 * a),
            view.court.height - 1.31 * a - 0.95 * b,
            view.court.az - 29 * ease(u),
            11,
            0.09,
        )
    if name == "baseball":
        a = ease((t - 0.08) / 0.696)
        b = ease((t - rep.row["hit"] + 0.113) / 1.24)
        c = view.court
        x, y, z = c.center
        return Camera(
            (x - 4.82 * a + 6.04 * b, y, z - 0.393 * a + 0.769 * b),
            c.height - 3.42 * a + 4.5 * b,
            c.az + 8 * a - 4 * b,
            c.el,
            c.lens,
        )
    return view.court


def section(film, rep, kind, start, n, rate):
    name = film.name
    view = VIEWS[name]
    width, height = SIZE[0], view.height
    base = background(film, rate)
    trail = None
    if kind == "realtime":
        warm = name in ("basketball", "dodgeball", "baseball")
        trail = path(
            rep,
            rep.row[view.end],
            view.trail,
            (195, 77, 39) if warm else (14, 119, 168),
            5,
            panel_width=width,
        )
    elif kind == "flight":
        trail = path(rep, rep.row["land_time"], 0.044, width=3, panel_width=width, background_only=True)

    def draw(sec):
        t = start + sec * rate
        cam = physical_camera(name, rep, kind, t, sec * FPS / (n - 1))
        frame = film.draw(rep, t, cam, width, height, wide=kind == "realtime")
        if trail:
            trail(frame, t, cam)
        picture = base.copy()
        picture.paste(frame, (0, TOP * film.scale))
        return picture

    return Cut(kind, n / FPS, draw, (rep.trial,), rate)


def layout(film, collection):
    name = film.name
    rep = film.replay(VIEWS[name].trial)
    assert rep.row["passed"]
    edits = SHORTS[collection][1][name][1]
    strike = rep.row[{"basketball": "release", "dodgeball": "cross"}.get(name, "contact")]
    n = edits[0][2]
    rate = 0.20 if name == "dodgeball" else 0.25
    windup = strike - rate * n / FPS * 0.47
    cuts = [
        section(film, rep, "code", windup, n, rate),
        section(film, rep, "realtime", 0, edits[1][2], 1),
    ]
    if collection == "pair":
        n = edits[2][2]
        if name == "basketball":
            cuts.append(section(film, rep, "release", strike - 0.088, n, 0.12))
        else:
            assert rep.row["flight"]["extra_flips"] == 0
            cuts.append(section(film, rep, "flight", strike - 0.007, n, 0.06))
    return cuts


def board(film, cuts, collection):
    w, h = 276, 491
    canvas = Image.new("RGB", (w * 4, h * len(cuts)), BG)
    rep = film.replay(VIEWS[film.name].trial)
    end = rep.row[VIEWS[film.name].end]
    contact = rep.row[{"basketball": "release", "dodgeball": "cross"}.get(film.name, "contact")]
    for row, c in enumerate(cuts):
        ticks = [0, round(0.47 * c.frames), round(0.67 * c.frames), c.frames - 1]
        if c.name == "realtime":
            ticks = [0, round(contact * FPS), round((end + contact) * 0.5 * FPS), round(end * FPS)]
        for j, k in enumerate(ticks):
            canvas.paste(c.frame(k).resize((w, h), Image.Resampling.LANCZOS), (w * j, h * row))
    folder = PROOF / "phone" / collection
    folder.mkdir(parents=True, exist_ok=True)
    canvas.save(folder / (film.name + ".jpg"), quality=96)
    print("board", collection, film.name, flush=True)


def build(collection, task, preview):
    folder = "phone/" + collection
    film = Film(task, 1 if preview else 2, 1 if preview else 2)
    cuts = layout(film, collection)
    if preview:
        board(film, cuts, collection)
        return
    sampling.check(folder + "/" + task, film, cuts, film.code)
    render(task, film.code, cuts, VIDEO / "uhd" / folder, 2, hd_folder=VIDEO / folder, size=SIZE)


def combine(collection):
    title, program = SHORTS[collection]
    group = {name: (label, None) for name, (label, _) in program.items()}
    for scale in (1, 2):
        join("phone/" + collection, title, group, scale, subdir="phone/" + collection, size=SIZE)


def framing(film, cuts):
    """Project a conservative bound for the ball or shuttle throughout the real-time play."""
    view = VIEWS[film.name]
    rep = film.replay(view.trial)
    cut = cuts[1]
    assert cut.name == "realtime" and cut.rate == 1
    assert all(c.trials == (view.trial,) for c in cuts)
    # Each ball has a free joint immediately after the G1. Include the
    # shuttle's off-center skirt as well as its cork in the bounding sphere.
    m = rep.m
    body = m.jnt_bodyid[list(m.jnt_qposadr).index(36)]
    geoms = m.geom_bodyid == body
    radius = float(max(np.linalg.norm(m.geom_pos[geoms], axis=1) + m.geom_rbound[geoms]))
    offsets = radius * np.array(list(product((-1, 1), repeat=3)))
    size = (SIZE[0], view.height)
    margins = []
    end = rep.row[view.end]
    for k in range(int(np.ceil(end * FPS)) + 1):
        t = k / FPS
        cam = physical_camera(film.name, rep, cut.name, t, k / (cut.frames - 1))
        points = cam.project(rep.position(t) + offsets, size)
        margins.append(float(np.minimum(points, size - points).min()))
    assert min(margins) > 0 and len(margins) <= cut.frames
    return dict(
        trial=view.trial,
        frames=len(margins),
        through=view.end,
        radius_m=radius,
        minimum_margin_px=min(margins),
    )


def verify(collection):
    folder = "phone/" + collection
    report = {}
    for label in [folder + "/" + name for name in SHORTS[collection][1]] + [folder]:
        for scale in (1, 2):
            proof = inspect(label, scale, decode_all=True)
            assert proof["longest_repeated_thumbnail"] == 1
            print(label, scale, proof["decoded_frames"], "frames decoded", flush=True)
    with patch.object(timeline, "Studio", lambda _: None):
        bounds = {}
        for name in SHORTS[collection][1]:
            film = Film(name, 1, 1)
            cuts = layout(film, collection)
            bounds[name] = framing(film, cuts)
            sampling.check(folder + "/" + name, film, cuts, film.code)
            if name == "badminton":
                for scale in (1, 2):
                    path = VIDEO / ("uhd" if scale == 2 else "") / folder / "badminton.mp4"
                    report[str(path.relative_to(VIDEO))] = shuttle_check.check(
                        path, film, cuts, scale, top=TOP
                    )
    (VIDEO.parent / f"phone-{collection}-framing.json").write_text(json.dumps(bounds, indent=2) + "\n")
    (VIDEO.parent / f"phone-{collection}-feathers.json").write_text(json.dumps(report, indent=2) + "\n")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("tasks", nargs="*", metavar="sport")
    p.add_argument("--collection", choices=SHORTS)
    modes = p.add_mutually_exclusive_group()
    modes.add_argument("--board", action="store_true")
    modes.add_argument("--check", action="store_true")
    modes.add_argument("--join", action="store_true")
    args = p.parse_args()
    if not __debug__:
        p.error("Enable assertions")
    collections = (args.collection,) if args.collection else tuple(SHORTS)
    for group in collections:
        tasks = SHORTS[group][1]
        if set(args.tasks) - set(tasks):
            p.error("Choose from " + ", ".join(tasks))
        if args.check:
            verify(group)
            continue
        if not args.join:
            for name in args.tasks or tasks:
                build(group, name, args.board)
        if not args.board and (not args.tasks or args.join):
            combine(group)


if __name__ == "__main__":
    main()
