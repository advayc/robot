"""Camera direction and measured overlays for the free-standing G1 sports."""

import numpy as np
from PIL import Image, ImageDraw

from .lettering import BLUE, RULE, SLATE, WIDTH, white
from .studio import Camera
from .timeline import FPS, Cut, Film, ease, headline, paste


def score(film):
    n = sum(bool(r["active"]["passed"]) for r in film.rows)
    return f"{n:,} / {len(film.rows):,}"


def path(
    rep, stop, seconds=0.32, color=(14, 119, 168), width=5, *, panel_width=WIDTH, background_only=False
):
    """A fading trail of past positions from the run, never a projected flight."""

    def draw(im, t, cam):
        first = max(0, t - seconds)
        last = min(t, stop)
        if first >= last:
            return
        # Sample the history once per two image pixels or finer.
        scale = im.width // panel_width
        stroke = width * scale
        index = np.linspace(round(first / rep.dt), round(last / rep.dt), 64 * scale).round().astype(int)
        p = cam.project(rep.q[index, 36:39], im.size)
        x0, y0 = np.maximum(0, np.floor(p.min(0) - stroke)).astype(int)
        x1, y1 = np.minimum(im.size, np.ceil(p.max(0) + stroke)).astype(int)
        if x1 <= x0 or y1 <= y0:
            return
        box = (int(x0), int(y0), int(x1), int(y1))
        size = (int(x1 - x0), int(y1 - y0))
        mask = Image.new("L", tuple(2 * x for x in size))
        pen = ImageDraw.Draw(mask)
        pix = ((p - [x0, y0]) * 2).round().astype(int)
        for j in range(1, len(pix)):
            alpha = max(0.0, 1 - (t - index[j] * rep.dt) / seconds)
            pen.line([tuple(pix[j - 1]), tuple(pix[j])], fill=round(177 * alpha**1.45), width=stroke * 2)
        # Keep the trail behind the ball, the athlete and the net.
        a = np.asarray(mask.resize(size, Image.Resampling.LANCZOS))
        tile = np.asarray(im.crop(box))
        floor, span = (232, 14) if background_only else (186, 50)
        bg = np.clip((tile.min(2).astype("f4") - floor) / span, 0, 1)
        im.paste(color, box, Image.fromarray(np.uint8(bg * a)))

    return draw


def arc(center, h, az0, az1, el=9, lens=0.13):
    return lambda frac: Camera(center, h, az0 + (az1 - az0) * ease(frac), el, lens)


def contact_speed(rep):
    t = round(rep.row["contact"] / rep.dt)
    # Peak speed in the first 60 ms, in all three axes.
    points = rep.q[t : t + round(0.06 / rep.dt), 36:39]
    return float(np.linalg.norm(np.diff(points, axis=0), axis=1).max() / rep.dt)


def between(film, pick):
    return [film.replay(i) for i in pick]


def soccer(film: Film):
    rep = film.replay(110)
    yield film.intro(rep, arc((0.10, 0, 0.676), 1.74, -38, -62), 1040, 6)
    cam = Camera((2.78, 0, 1.006), 4.21, -122, 11, 0.10)
    title = headline(
        "Right-foot strike",
        1,
        left="5 m to the goal line",
        right=f"{contact_speed(rep):.1f} m/s off the boot",
    )
    yield film.shot(rep, cam, 3, 1, 0, title, "realtime", True, path(rep, rep.row["net"], 0.27))
    ball = rep.position(rep.row["contact"] - 0.01)

    def close(t, x):
        return Camera(
            (ball[0] - 0.176 + 0.39 * ease((t - 0.717) / 0.26), -0.075, 0.311),
            0.848,
            -67 - 22 * ease(x),
            8,
            0.22,
        )

    yield film.shot(rep, close, 3.5, 0.125, 0.52, headline("", 0.125, speed_left=True), "detail")

    # The visual net follows the solver's compliant backstop response.
    def net(t, x):
        return Camera(
            (5.533 + 0.237 * ease(x / 0.38), 0.026, 1.171 - 0.177 * ease(x)),
            0.821,
            -138 - 9 * ease(x),
            16,
            0.123,
        )

    yield film.shot(
        rep,
        net,
        2.5,
        0.12,
        rep.row["net"] - 0.092,
        headline("", 0.12, speed_left=True, halo=5),
        "goal",
        True,
    )
    trials = between(film, [126, 122, 102])
    cams = [Camera((0.088, -0.035, 0.679), 1.695, a, 9, 0.12) for a in [-44, -72, -27]]
    offsets = [f"{-r.case['y'] * 100:.0f} cm right" for r in trials]
    yield film.lineup(
        trials,
        cams,
        [0.197] * 3,
        offsets,
        "Different ball positions",
        f"{score(film)} goals with a balanced recovery",
        5,
        0.25,
    )


def tabletennis(film: Film):
    rep = film.replay(110)
    yield film.intro(rep, arc((-1.68, -0.135, 0.684), 1.76, -43, -68, 10), 1012, 6)
    cam = Camera((-0.32, -0.042, 0.708), 2.46, -80, 16, 0.125)
    yield film.shot(
        rep,
        cam,
        2.2,
        1,
        0,
        headline(
            "Table tennis",
            1,
            left="One bounce on each side",
            right=f"{rep.row['clearance'] * 100:.0f} cm over the net",
        ),
        "realtime",
        True,
        path(rep, rep.row["land_time"], 0.256),
    )
    t = rep.row["contact"]
    rep.poses(t)
    target = rep.data.site("racket_center").xpos.copy()
    close = Camera(tuple(target + (0.062, 0.045, 0.037)), 0.566, -38, 14, 0.205)
    yield film.shot(rep, close, 4, 0.1, t - 0.24, headline("", 0.1), "detail")

    def receiver(t, x):
        return Camera((-0.19, 0, 0.96), 1.38, 14 + 6 * ease(x), 10, 0.12)

    yield film.shot(
        rep,
        receiver,
        2.8,
        0.25,
        t - 0.09,
        headline("", 0.25),
        "return",
        True,
        path(rep, rep.row["land_time"] + 0.18, 0.11, (208, 85, 32), 5),
    )
    trials = between(film, [32, 110, 78])
    cameras = [Camera((-1.685, -0.14, 0.705), 1.74, -63, 9) for _ in trials]
    yield film.lineup(
        trials,
        cameras,
        [0.12] * 3,
        [f"{r.case['v']:.2f} m/s" for r in trials],
        "Three incoming speeds",
        f"{score(film)} legal returns",
        5,
        0.25,
        trim=17,
    )


def volleyball(film: Film):
    rep = film.replay(75)
    yield film.intro(rep, arc((-2.265, 0, 0.69), 1.73, -46, -68, 9), 974, 6)
    cam = Camera((0.20, 0.28, 2.12), 5.82, -81, 10, 0.10)
    yield film.shot(
        rep,
        cam,
        3,
        1,
        0,
        headline(
            "Forearm pass", 1, left="2.43 m net", right=f"{rep.row['clearance']:.2f} m of clearance"
        ),
        "realtime",
        True,
        path(rep, rep.row["land_time"], 0.68),
    )
    r = film.replay(8)
    hit = r.row["contact"]
    target = r.position(hit)

    def close(t, x):
        return Camera(
            tuple(target + (-0.157, 0, 0.038 + 0.07 * ease(x))), 0.813, -28 - 28 * ease(x), 11, 0.197
        )

    yield film.shot(r, close, 3.5, 0.125, hit - 0.21875, headline("", 0.125), "detail")
    trials = between(film, [3, 8, 75])
    cameras = [Camera((-2.285, 0, 0.71), 1.735, -20 + i * 9, 10) for i in range(3)]
    labels = [f"{r.case['vy']:+.2f} m/s" for r in trials]
    yield film.lineup(
        trials,
        cameras,
        [0.10] * 3,
        labels,
        "Lateral feed velocity",
        f"{score(film)} passes in bounds",
        5,
        0.25,
    )


def dodgeball(film: Film):
    r = film.replay(25)
    yield film.intro(r, arc((0.014, 0, 0.667), 1.75, -33, -63, 9), 990, 6, 0.2, 0.398)
    pick = min(range(len(film.rows)), key=lambda i: film.rows[i]["case"]["x"])
    a = film.replay(pick)

    def shot(t, x):
        u = ease((t - 0.054) / 1.163)
        # Delay the push in until the ball has bounced behind the G1.
        height = 4.84 - 2.75 * ease((t - 0.054) / 1.41)
        return Camera((2.73 - 2.73 * u, 0, 1.21 - 0.544 * u), height, -80 + 46 * ease(x), 8, 0.1)

    yield film.shot(
        a,
        shot,
        2.8,
        1,
        0,
        headline(
            "Dodgeball", 1, left=f"{a.case['x']:.1f} m throw", right=f"{a.case['v']:.1f} m/s approach"
        ),
        "realtime",
        True,
        path(a, a.row["grounded"], 0.23, (206, 75, 38)),
    )
    hit = film.replay(25, True)
    cam = Camera((0.023, 0, 0.80), 1.94, -75, 5, 0.125)
    assert hit.row["part"] == "helmet" and r.row["passed"]
    yield film.lineup(
        [hit, r],
        [cam, cam],
        [0.62, 0.62],
        ["Standing still", "Controller on"],
        "The same throw",
        f"{r.row['clearance'] * 100:.1f} cm of clearance",
        4,
        0.2,
    )
    trials = [
        film.replay(i)
        for i in [
            min(range(len(film.rows)), key=lambda i: abs(film.rows[i]["case"]["v"] - v))
            for v in (11.35, 14.0, 16.8)
        ]
    ]
    cams = [Camera((0, 0, 0.654), 1.73, -42 - i * 14, 8) for i in range(3)]
    yield film.lineup(
        trials,
        cams,
        [max(0, r.row["cross"] - 0.51) for r in trials],
        [f"{r.case['v']:.1f} m/s" for r in trials],
        "Three incoming speeds",
        f"{score(film)} dodged without falling",
        5,
        0.2,
    )


def turnover(film: Film, rep):
    """Follow the measured cork and skirt as air resistance turns the shuttle."""
    hit = rep.row["contact"]
    assert rep.row["stable_flight"] and rep.row["flight"]["extra_flips"] == 0
    settle = round(1000 * rep.row["flight"]["settled_within_10deg_s"])
    rate = 0.06
    start = hit - 0.022
    duration = 4.5
    smooth = round(0.009 / rep.dt)

    def track(t, f):
        i = round(t / rep.dt)
        # Smooth only the camera path through the rapid change in direction.
        center = rep.q[i - smooth : i + smooth + 1, 36:39].mean(axis=0)
        u = ease(f)
        height = 0.257 + 0.166 * u
        offset = height * np.array([0.4 - 0.86 * u, 0, 0.098 - 0.157 * u])
        return Camera(tuple(center + offset), height, -80 - 17 * u, 6, 0.1)

    labels = headline(
        "Cork-first flight",
        rate,
        left=f"{contact_speed(rep):.1f} m/s off the strings",
        right=f"Within 10° of the flight path after {settle} ms",
        halo=5,
    )
    return film.shot(
        rep,
        track,
        duration,
        rate,
        start,
        labels,
        "flight",
        False,
        path(rep, rep.row["land_time"], 0.052, width=3, background_only=True),
    )


def passage(film: Film, rep):
    """Track one uninterrupted return in two synchronized views through first landing."""
    rate, seconds = 0.18, 6.0
    hit, over, land = (rep.row[k] for k in ("contact", "cross", "land_time"))
    start = land - (round(seconds * FPS) - 1) * rate / FPS
    assert 0 < start < hit < over < land
    wide = Camera((0.535, -0.08, 1.06), 4.38, -77, 12, 0.101)
    trail = path(rep, land, 0.43, width=6, panel_width=1184)
    streak = path(rep, land, 0.032, width=3, panel_width=688, background_only=True)
    scale = film.scale
    plate = headline("From racket to landing", rate)
    left, right = 78, 1844

    def x(t):
        return round(left + (t - start) * (right - left) / (land - start))

    plate.rule(left, right, 923, width=3)
    for t, text, anchor in (
        (hit, "Contact", "ms"),
        (over, f"Over the net  ·  {over - hit:.2f} s", "ms"),
        (land, f"Landing  ·  {land - hit:.2f} s", "rs"),
    ):
        plate.label(x(t), 1005, text, 38, "Medium", SLATE, anchor)
    labels = plate.raster(scale)
    k = round(0.009 / rep.dt)

    def render(sec):
        t = start + sec * rate
        u = ease(sec / seconds)
        i = round(t / rep.dt)
        # Use a smooth camera center. Both views still draw the unmodified pose at i.
        center = rep.q[i - k : i + k + 1, 36:39].mean(axis=0)
        center[0] += 0.017 - 0.043 * u
        center[2] += -0.011 + 0.057 * u
        height = 0.247 - 0.058 * ease(sec / 2) + 0.053 * ease((sec - 4.7) / 1.3)
        close = Camera(tuple(center), height, -72 - 33 * u, 7 + 4 * u, 0.093)
        a = film.draw(rep, t, wide, 1184, 712, wide=True)
        b = film.draw(rep, t, close, 688, 712, wide=True)
        trail(a, t, wide)
        streak(b, t, close)
        im = white(scale)
        im.paste(a, (0, 135 * scale))
        im.paste(b, (1208 * scale, 135 * scale))
        paste(im, labels)
        pen = ImageDraw.Draw(im)
        y = 923 * scale
        pen.line((left * scale, y, x(t) * scale, y), fill=BLUE, width=5 * scale)
        for tick in (hit, over, land, t):
            cx, r = x(tick) * scale, (12 if tick == t else 8) * scale
            pen.ellipse((cx - r, y - r, cx + r, y + r), fill=BLUE if t >= tick else RULE)
        return im

    return Cut("passage", seconds, render, (rep.trial, rep.trial), rate)


def badminton(film: Film):
    rep = film.replay(94)
    c = arc((-2.05, -0.043, 0.929), 2.238, -54, -78, 7, 0.132)
    yield film.intro(rep, c, 1104, 6.5, 0.25)
    cam = Camera((0.50, -0.08, 1.60), 4.68, -79, 13, 0.10)
    yield film.shot(
        rep,
        cam,
        2.7,
        1,
        0,
        headline(
            "Overhead return",
            1,
            left="1.524 m net",
            right=f"{rep.row['racket_speed']:.1f} m/s racket speed",
        ),
        "realtime",
        True,
        path(rep, rep.row["land_time"], 0.35, width=6),
    )

    hit = rep.row["contact"]

    def shoulder(t, f):
        return Camera((-2.04, -0.131, 1.401), 1.178, -142 + 26 * ease(f), 8, 0.174)

    yield film.shot(rep, shoulder, 3, 0.12, hit - 0.2, headline("", 0.12, speed_left=True), "swing")

    # Resolve the actual cork and string contact in the unmodified 2 kHz trace.
    rep.poses(hit)
    target = rep.data.site("racket_center").xpos.copy()

    def strings(t, f):
        pan = 0.045 + 0.2 * ease((t - hit + 0.004) / 0.060)
        return Camera(tuple(target + (pan, 0, 0.009 * ease(f))), 0.469, -52 - 18 * ease(f), 8, 0.16)

    yield film.shot(rep, strings, 2.5, 0.03, hit - 0.02, headline("", 0.03, speed_left=True), "detail")
    yield turnover(film, rep)
    yield passage(film, rep)
    trials = between(film, [51, 94, 42])
    cams = [Camera((-2.062, -0.068, 0.904), 2.228, -41 - i * 17, 8) for i in range(3)]
    yield film.lineup(
        trials,
        cams,
        [0.095] * 3,
        [f"{r.case['v']:.2f} m/s" for r in trials],
        "Three incoming speeds",
        f"{score(film)} returns in bounds",
        5,
        0.25,
    )


def setshot(film: Film):
    r = film.replay(81)
    release = r.row["release_s"]
    cross = r.row["cross_s"]
    assert r.row["reset_unilateral_ticks"] == 0
    yield film.intro(r, arc((0.11, 0, 0.814), 1.96, -31, -70, 7), 1112, 6.8)
    cam = Camera((0.87, 0, 1.796), 4.64, -117, 9, 0.117)
    yield film.shot(
        r,
        cam,
        3.2,
        1,
        0,
        headline("Two-hand set shot", 1, left="3.05 m rim", right=f"{r.row['apex_m']:.2f} m peak height"),
        "realtime",
        True,
        path(r, cross, 0.42, (210, 85, 27), 6),
    )

    def flick(t, x):
        a = ease(x)
        return Camera((0.11, 0, 1.313 + 0.034 * a), 1.048, -68 - 37 * a, 5, 0.19)

    yield film.shot(r, flick, 3.8, 0.12, release - 0.224, headline("", 0.12), "release")

    def rim(t, x):
        a = ease(x)
        z = 3.141 - 0.257 * a - 0.118 * ease((x - 0.59) / 0.41)
        return Camera((1.768, 0, z), 1.04, -116 - 22 * a, 29 - 16 * a, 0.16)

    yield film.shot(r, rim, 3, 0.12, cross - 0.164, headline("", 0.12, speed_left=True), "detail", True)
    cams = [
        Camera((0.09, 0, 0.811), 1.964, az, el, 0.135) for az, el in [(-16, 10), (-90, 6), (-145, 32)]
    ]
    yield film.lineup(
        [r] * 3,
        cams,
        [0.175] * 3,
        ["Front", "Side", "Behind the shooter"],
        "One shot from three angles",
        f"{score(film)} clean baskets with a balanced landing",
        5,
        0.25,
    )


def baseball(film: Film):
    r = film.replay(75)
    t = r.row["hit"]
    yield film.intro(
        r, arc((0.035, 0.494, 0.833), 2.133, -48, -79, 12, 0.132), 962, 6.5, 0.25, 0.042, left_fade=42
    )
    a = film.replay(33)

    # Track the ball's outward flight, leaving the hitter in frame for scale.
    def field(t, x):
        u = ease((t - a.row["hit"] + 0.016) / 1.17)
        return Camera(
            (1.045 + 5.27 * u, 0.186, 0.94 + 0.47 * u), 3.09 + 5.88 * u, -75 - 15 * ease(x), 12, 0.086
        )

    dist = np.linalg.norm(a.row["landing"])
    yield film.shot(
        a,
        field,
        2.8,
        1,
        0,
        headline(
            "Batting practice",
            1,
            left=f"{a.case['v']:.1f} m/s pitch",
            right=f"{dist:.2f} m to first bounce",
        ),
        "realtime",
        True,
        path(a, a.row["land_time"], 0.346, (177, 66, 45), 7),
    )

    def swing(t, x):
        return Camera((0.04, 0.448, 0.935), 1.28, -131 + 21 * ease(x), 19, 0.17)

    yield film.shot(r, swing, 3.5, 0.125, t - 0.23, headline("", 0.125), "swing")
    pos = r.position(t)

    def macro(t, x):
        return Camera(tuple(pos + (0.061, 0.04, 0.038)), 0.40, -63 - 7 * ease(x), 62, 0.164)

    yield film.shot(r, macro, 2.5, 0.03, t - 0.0375, headline("", 0.03), "detail")
    trials = between(film, [42, 81, 124])
    cams = [Camera((0.066, 0.482, 0.82), 2.07, -69, 13, 0.135) for _ in trials]
    yield film.lineup(
        trials,
        cams,
        [0.202] * 3,
        [f"{r.case['v']:.1f} m/s" for r in trials],
        "Three pitch speeds",
        f"{score(film)} fair hits with a balanced recovery",
        5,
        0.25,
    )


def basketball(film: Film):
    r = film.replay(33)
    assert r.row["overhand"] and r.row["guide_off"] < r.row["release"]
    release = r.row["release"]
    cross = r.row["cross"]
    x = r.case["distance"]
    yield film.intro(r, arc((0.098, -0.023, 0.827), 2.01, -46, -105, 8), 1108, 6.8)

    cam = Camera((x * 0.49, 0, 1.785), 4.65, -67, 9, 0.11)
    label = headline(
        "Right-handed jump shot",
        1,
        left="3.05 m rim",
        right=f"{r.row['release_height']:.2f} m release height",
    )
    yield film.shot(r, cam, 3.3, 1, 0, label, "realtime", True, path(r, cross, 0.427, (205, 82, 28), 6))

    def wrist(t, f):
        lift = ease((t - release + 0.101) / 0.182)
        return Camera((0.113, -0.053, 1.218 + 0.196 * lift), 1.035, -39 - 64 * ease(f), 8, 0.132)

    yield film.shot(
        r,
        wrist,
        4,
        0.12,
        release - 0.232,
        headline("", 0.12, right=f"{-r.row['spin'][1]:.1f} rad/s of backspin"),
        "release",
    )

    def basket(t, f):
        u = ease(f)
        z = 3.188 - 0.337 * u - 0.206 * ease((f - 0.58) / 0.42)
        return Camera((x - 0.045 + 0.066 * u, 0, z), 1.028, -140 + 26 * u, 48 - 27 * u, 0.164)

    yield film.shot(r, basket, 3, 0.12, cross - 0.16, headline("", 0.12, speed_left=True), "detail", True)
    group = between(film, [109, 125, 93])
    cameras = [Camera((a.hoop[0] * 0.485, 0, 1.771), 4.53, -71, 7, 0.081) for a in group]
    yield film.lineup(
        group,
        cameras,
        [0] * 3,
        [f"{a.hoop[0]:.2f} m" for a in group],
        "Three shooting distances",
        f"{score(film)} clean baskets with a balanced landing",
        5,
        0.4,
        wide=True,
    )
