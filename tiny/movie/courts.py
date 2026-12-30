"""Measured equipment for the free-base G1 drills.

Frame transforms come from the exported solver state. Coatings, grip wrapping,
strings on rigid racket faces, and net lacing are visual detail only.
"""

from math import cos, pi, sin

import numpy as np

from .racket_grip import add_grip, bat_grips
from .studio import BLACK, DARK, METAL, WHITE, Scene, ball, box, circle, combine, grid, pipe, tube

COBALT = (27, 94, 167)
SEA = (33, 138, 163)
INK = (57, 70, 82)
FRAME = (95, 113, 130)
ICE = (197, 213, 224)
COURT = (197, 216, 225)
TAPE = (228, 234, 242)
TOMATO = (247, 72, 36)
ORANGE = (250, 112, 22)


def line(scene, start, end, width=0.04, color=COURT):
    x, y = start
    dx, dy = np.subtract(end, start)
    v = np.array([dx, dy, 0.0])
    length = np.linalg.norm(v)
    r = np.column_stack((v / length, [-dy / length, dx / length, 0], [0, 0, 1]))
    scene.add(
        "world", box((x + dx / 2, y + dy / 2, 0.0002), [length / 2, width / 2, 0.0002], r), color, 4
    )


def net(scene, width, top, height, spacing, post, tape, cable, base=0, color=FRAME):
    # Narrow geometry keeps the sides translucent without billboards.
    w = width / 2
    low = top - height
    for y in (-w, w):
        scene.add("world", tube((0, y, base), (0, y, top + 0.025), post, 24), color, 1)
        scene.add("world", tube((0, y, top - 0.065), (0, y, top + 0.026), post * 1.05, 24), COBALT)
        scene.add("world", tube((0, y, base), (0, y, base + 0.04), post * 1.8, 24), DARK)
        if not base:
            scene.shadow("world", (0, y, 0.01), 0.16, 0.42)
    strands = [
        tube((0, -w, z), (0, w, z), cable, 5, close=False)
        for z in np.linspace(low, top, round(height / spacing) + 1)
    ]
    strands.extend(
        tube((0, y, low), (0, y, top), cable, 5, close=False)
        for y in np.linspace(-w, w, round(width / spacing) + 1)
    )
    scene.add("world", combine(strands), color)
    scene.add("world", box((0, 0, low + 0.004), (0.004, w, 0.004)), FRAME)
    scene.add("world", box((0, 0, top - tape * 0.5), (0.007, w, tape * 0.5)), TAPE)
    scene.add("world", box((0, 0, top - tape * 0.93), (0.0075, w, tape * 0.085)), COBALT)


def badminton(scene, wide):
    def add(shape, color, material=0):
        scene.add("sports_racket", shape, color, material)

    add(tube((-0.061, 0, 0), (0.114, 0, 0), 0.015, 24, 0.014), BLACK, 2)
    add(tube((-0.061, 0, 0), (-0.051, 0, 0), 0.018, 24, 0.016), TOMATO)
    for x in np.arange(-0.045, 0.111, 0.014):
        add(tube((x, 0, 0), (x + 0.0022, 0, 0), 0.0152, 24), (71, 73, 80))
    add(tube((0.105, 0, 0), (0.132, 0, 0), 0.015, 20, 0.006), TOMATO)
    add(tube((0.13, 0, 0), (0.315, 0, 0), 0.0056, 18, 0.0047), BLACK, 1)
    for x in [0.138, 0.153, 0.285]:
        add(tube((x, 0, 0), (x + 0.008, 0, 0), 0.0059, 20), TOMATO)
    ring = circle((0.443, 0, 0), 0.128, 0.103, 97)
    add(pipe(ring, 0.0064, 12), TOMATO)
    for j in [10, 29, 59, 77]:
        add(pipe(ring[j : j + 8], 0.00655, 12), DARK, 2)
        add(pipe(ring[j + 8 : j + 10], 0.0066, 12), WHITE)
    add(tube((0.299, 0, 0), (0.315, 0, 0), 0.0055, 24, 0.007), TOMATO)
    from .flex import Strings

    Strings(scene)

    # Individual tapered feathers with a graphite quill, binding rows and cork.
    def shuttle(shape, color, mat=0):
        scene.add("sports_shuttle", shape, color, mat)

    shuttle(ball((0, 0, -0.008), 0.013, 64), (238, 232, 210))
    shuttle(tube((0, 0, -0.01), (0, 0, 0.003), 0.013, 36), (247, 241, 220))
    shuttle(tube((0, 0, -0.002), (0, 0, 0.0055), 0.0132, 36), (29, 53, 85))

    # The simulator measures the 58 mm skirt from 4 mm to 62 mm along
    # local Z. Keep the visible feathers inside that same collision envelope.
    def skirt(z):
        return 0.013 + (z - 0.004) * (0.018 / 0.058)

    for j in range(16):
        ang = j * pi / 8

        def point(z, phi=0):
            r = skirt(z) - 0.00044
            a = ang + 1.55 * z + phi
            return np.array([cos(a) * r, sin(a) * r, z])

        shuttle(tube(point(0.004), point(0.057), 0.00072, 8, 0.00039), ICE)
        pts = []
        ns = []
        for z, w in [
            (0.019, 0.015),
            (0.030, 0.18),
            (0.048, 0.192),
            (0.056, 0.18),
            (0.061, 0.11),
            (0.062, 0.015),
        ]:
            pts.append([point(z, t) for t in [-w, -w * 0.5, 0, w * 0.5, w]])
            ns.append([[cos(ang + t), sin(ang + t), -0.31] for t in [-w, -w * 0.5, 0, w * 0.5, w]])
        shuttle(grid(np.array(pts), np.array(ns)), (111, 190, 247) if j % 2 else (79, 163, 232))
    for z in (0.014, 0.022, 0.028):
        r = skirt(z) - 0.00074
        shuttle(pipe(circle((0, 0, z), r, r, 33), 0.00085, 8), COBALT)
    scene.shadow("sports_shuttle", (0, 0, 0.012), 0.04, 0.45)
    if wide:
        net(scene, 6.1, 1.524, 0.764, 0.031, 0.024, 0.038, 0.00084)
        for y in [-2.59, 2.59, -3.05, 3.05]:
            line(scene, (-6.7, y), (6.7, y))
        for x in (-6.7, -5.94, -1.98, 1.98, 5.94, 6.7):
            line(scene, (x, -3.05), (x, 3.05))
        for a in (-1, 1):
            line(scene, (a * 1.98, 0), (a * 6.7, 0))


def tabletennis(scene, wide):
    scene.table_height = 0.76

    def bat(shape, color, mat=0):
        scene.add("sports_racket", shape, color, mat)

    wood = (214, 160, 100)
    bat(tube((-0.038, 0, 0), (0.094, 0, 0), 0.016, 24, 0.013), wood)
    bat(tube((-0.038, 0, 0), (-0.03, 0, 0), 0.0168, 24), COBALT)
    bat(tube((0.082, 0, 0), (0.133, 0, 0), 0.0134, 20, 0.009), wood)
    bat(tube((0.188, 0, -0.003), (0.188, 0, 0.003), 0.0785, 64), wood)
    for i, c in [(1, (232, 42, 37)), (-1, (31, 37, 44))]:
        bat(tube((0.188, 0, i * 0.002), (0.188, 0, i * 0.0051), 0.078, 64), c)
        bat(box((0.1, 0, i * 0.008), (0.018, 0.011, 0.0015)), wood)
    scene.add("sports_ball", ball((0, 0, 0), 0.02, 36), ORANGE)
    scene.shadow("sports_ball", (0, 0, 0), 0.028, 0.32)
    scene.add("world", box((0, 0, 0.7475), (1.37, 0.7625, 0.0125)), (37, 99, 152))
    scene.add("world", box((0, 0, 0.718), (1.353, 0.744, 0.017)), (34, 62, 92))
    for sign in (-1, 1):
        scene.add("world", box((sign * 1.36, 0, 0.7605), (0.01, 0.7625, 0.0005)), TAPE)
        scene.add("world", box((0, sign * 0.7525, 0.7605), (1.37, 0.01, 0.0005)), TAPE)
        scene.add("world", box((0, sign * 0.748, 0.716), (1.35, 0.0015, 0.0025)), ICE)
        for a in [-1, 1]:
            x, y = sign * 1.13, a * 0.65
            scene.add("world", box((x, y, 0.354), (0.022, 0.022, 0.354)), FRAME, 1)
            scene.add("world", box((x, y, 0.016), (0.026, 0.026, 0.016)), DARK)
            scene.shadow("world", (x, y, 0.01), 0.104, 0.43)
        scene.add("world", box((sign * 1.13, 0, 0.206), (0.014, 0.65, 0.013)), FRAME, 1)
    scene.add("world", box((0, 0, 0.7608), (1.353, 0.002, 0.0005)), TAPE)
    scene.shadow("world", (0, 0, 0.52), 1.02, 0.2)
    # The top of a 15.25 cm net measured from the playing surface.
    net(scene, 1.83, 0.9125, 0.1525, 0.015, 0.01, 0.014, 0.00089, 0.76, INK)


def volleyball(scene, wide):
    scene.add("sports_ball", ball((0, 0, 0), 0.105, 72), (249, 202, 42), 7)
    scene.shadow("sports_ball", (0, 0, 0), 0.108, 0.55)
    if wide:
        net(scene, 9.56, 2.43, 1, 0.1, 0.03, 0.064, 0.0029)
        for s in [-1, 1]:
            line(scene, (-9, 4.5 * s), (9, 4.5 * s))
            for x in [3, 9]:
                line(scene, (x * s, -4.5), (x * s, 4.5))
        line(scene, (0, -4.5), (0, 4.5))


def soccer(scene, wide):
    scene.add("sports_ball", ball((0, 0, 0), 0.11, 82), (248, 248, 247), 5)
    scene.shadow("sports_ball", (0, 0, 0), 0.112, 0.69)
    if not wide:
        return
    # The front of the simulation's compliant backstop is at x=5.85.
    for sign in (-1, 1):
        y = sign * 1.54
        for p, q, r in [
            ((5, y, 0), (5, y, 2.04), 0.04),
            ((5, y, 2.04), (5.85, y, 2.04), 0.016),
            ((5.85, y, 0.02), (5.85, y, 2.04), 0.015),
            ((5, y, 0.014), (5.85, y, 0.014), 0.014),
        ]:
            scene.add("world", tube(p, q, r, 24), FRAME if r < 0.04 else (94, 112, 130), 1)
        scene.add("world", ball((5, y, 2.04), 0.04, 18), FRAME, 1)
        scene.add("world", tube((5, y, 0), (5, y, 0.21), 0.0405, 24), COBALT)
        scene.shadow("world", (5, y, 0.01), 0.14, 0.56)
        scene.shadow("world", (5.85, y, 0.01), 0.13, 0.45)
    scene.add("world", tube((5, -1.54, 2.04), (5, 1.54, 2.04), 0.04, 24), FRAME, 1)
    from .flex import Goal

    Goal(scene)
    ropes = []
    for z in np.linspace(0.014, 2.04, 21):
        for y in (-1.54, 1.54):
            ropes.append(tube((5, y, z), (5.85, y, z), 0.0028, 5, close=False))
    for y in np.linspace(-1.54, 1.54, 31):
        ropes.append(tube((5, y, 2.04), (5.85, y, 2.04), 0.0028, 5, close=False))
    for x in np.linspace(5.1, 5.75, 8):
        for y in (-1.54, 1.54):
            ropes.append(tube((x, y, 0), (x, y, 2.04), 0.0028, 5, close=False))
    scene.add("world", combine(ropes), (136, 161, 178))
    line(scene, (5, -3.5), (5, 3.5), 0.072, (138, 176, 197))
    for s in [-1, 1]:
        line(scene, (1.4, 2.65 * s), (5, 2.65 * s))
    line(scene, (1.4, -2.65), (1.4, 2.65))
    for x in range(1, 5):
        scene.shadow("world", (5.42, -1.54 + x * 0.56, 0.21), 0.69, 0.092)


def dodgeball(scene, wide):
    from .flex import Foam

    Foam(scene)
    scene.shadow("sports_ball", (0, 0, 0), 0.091, 0.64)
    if wide:
        line(scene, (3, -3), (3, 3), 0.045)
        line(scene, (-2.5, -3), (10, -3))
        line(scene, (-2.5, 3), (10, 3))


def basketball(scene, wide):
    from .palm import basketball_palms

    basketball_palms(scene)
    scene.add("sports_ball", ball((0, 0, 0), 0.12, 152), (237, 111, 43), 3)
    scene.shadow("sports_ball", (0, 0, 0), 0.125, 0.71)
    scene.ambient("sports_ball", (0, 0, 0), 0.116)
    if not wide:
        return

    def rim(shape, color, material=0):
        scene.add("sports_hoop", shape, color, material)

    rim(pipe(circle((0, 0, 0), 0.225, 0.225, 193), 0.012, 32), TOMATO)
    rim(box((0.27, 0, -0.009), (0.073, 0.063, 0.013)), TOMATO)
    rim(box((0.322, 0, -0.042), (0.013, 0.074, 0.056)), TOMATO)
    rim(tube((0.43, 0, -3.05), (0.43, 0, 0.22), 0.035, 32), FRAME, 1)
    rim(tube((0.43, 0, -3.05), (0.43, 0, -1.95), 0.059, 32), COBALT)
    rim(box((0.43, 0, -3.03), (0.19, 0.23, 0.02)), INK)
    scene.shadow("sports_hoop", (0.43, 0, -3.05), 0.42, 0.5)
    # Frame, braces and standoffs align to the 1.80 x 1.05 m collision box.
    for w, h, z, c, r, x in [
        (0.883, 0.508, 0.22, FRAME, 0.017, 0.36),
        (0.285, 0.215, 0.225, (198, 207, 214), 0.012, 0.334),
    ]:
        for s in (-1, 1):
            rim(box((x, s * w, z), (0.016, r, h + r)), c, 1)
            rim(box((x, 0, z + s * h), (0.016, w, r)), c, 1)
    rim(box((0.389, 0, -0.041), (0.013, 0.078, 0.069)), FRAME, 1)
    rim(box((0.398, 0, 0.181), (0.015, 0.083, 0.048)), FRAME, 1)
    for y in (-0.833, 0.833):
        rim(tube((0.424, 0, 0.18), (0.394, y, -0.283), 0.013, 24), FRAME, 1)
        rim(box((0.384, y, -0.282), (0.017, 0.055, 0.025)), FRAME, 1)
        for z in (-0.287, 0.727):
            rim(tube((0.335, y, z), (0.373, y, z), 0.008, 24), METAL, 1)
    for y in (-0.051, 0.051):
        for z in (-0.064, -0.032):
            rim(tube((0.302, y, z), (0.311, y, z), 0.0066, 24), DARK, 2)
            rim(tube((0.300, y, z), (0.309, y, z), 0.0054, 6), METAL, 1)
        rim(tube((0.312, y, -0.072), (0.217, 1.16 * y, -0.005), 0.007, 18), TOMATO)
    from .net import Cords

    Cords(scene)
    for angle in np.arange(12) * pi / 6:
        rim(
            tube(
                (0.225 * cos(angle), 0.225 * sin(angle), -0.004),
                (0.22 * cos(angle), 0.22 * sin(angle), -0.014),
                0.0041,
                10,
            ),
            TOMATO,
        )
    line(scene, (2.32, -2.5), (2.32, 2.5))
    for s in [-1, 1]:
        line(scene, (-3.1, s * 2.45), (2.32, s * 2.45))
    # A single sheet leaves the rear pole visible at an oblique angle.
    y, z = np.meshgrid([-0.872, 0.872], [-0.28, 0.72])
    plane = np.stack([np.full_like(y, 0.36), y, z], axis=-1)
    rim(grid(plane, np.broadcast_to([-1.0, 0, 0], plane.shape)), (104, 156, 183), 11)


def baseball(scene, wide):
    from ..baseball import AXES, GRIP

    bat_grips(scene, GRIP, AXES)

    def bat(z0, z1, r0, r1, color, style=0):
        scene.add("sports_bat", tube((0, 0, z0), (0, 0, z1), r0, 56, r1), color, style)

    maple = (226, 172, 109)
    bat(0.002, 0.01, 0.018, 0.023, BLACK, 2)
    bat(0.01, 0.028, 0.023, 0.023, BLACK, 2)
    bat(0.028, 0.04, 0.023, 0.014, INK, 2)
    bat(0.04, 0.289, 0.014, 0.014, BLACK, 2)
    for z in np.arange(0.042, 0.287, 0.012):
        bat(z, z + 0.0018, 0.01436, 0.0143, (80, 84, 93))
    bat(0.285, 0.304, 0.015, 0.015, TOMATO)
    bat(0.304, 0.33, 0.014, 0.015, maple, 10)
    bat(0.33, 0.565, 0.015, 0.032, maple, 10)
    bat(0.565, 0.748, 0.032, 0.032, maple, 10)
    scene.add("sports_bat", ball((0, 0, 0.748), 0.032, 44), maple, 10)
    for z, w, c in [(0.565, 0.007, INK), (0.575, 0.003, TOMATO), (0.74, 0.004, INK)]:
        bat(z, z + w, 0.03215, 0.03215, c)

    # Sew the two leather panels along a single continuous spherical seam.
    radius = 0.0366
    scene.add("sports_ball", ball((0, 0, 0), radius, 56), (245, 238, 222))
    scene.shadow("sports_ball", (0, 0, 0), 0.038, 0.49)
    t = np.linspace(0, 2 * pi, 433)
    a = np.c_[np.cos(t) + 0.36 * np.cos(3 * t), np.sin(t) - 0.36 * np.sin(3 * t), 0.92 * np.sin(2 * t)]
    a /= np.linalg.norm(a, axis=1, keepdims=True)
    scene.add("sports_ball", pipe(radius * a, 0.00055, 6), (153, 48, 39))
    stitch = []
    for i in range(0, 432, 4):
        x = a[i]
        tang = a[i + 1] - x
        tang /= np.linalg.norm(tang)
        for s in (-1, 1):
            v = x + 0.072 * s * np.cross(tang, x) + 0.034 * tang
            stitch.append(tube(radius * x, radius * v / np.linalg.norm(v), 0.00049, 5))
    scene.add("sports_ball", combine(stitch), (202, 39, 29))
    if not wide:
        return
    # Home plate and the two batter's boxes. These are floor markings only.
    points = [(-0.32, 0), (-0.104, -0.216), (0.112, -0.216), (0.112, 0.216), (-0.104, 0.216), (-0.32, 0)]
    for a, b in zip(points, points[1:]):
        line(scene, a, b, 0.016, FRAME)
    for sign in (-1, 1):
        for x in [-0.912, 0.912]:
            line(scene, (x, 0.36 * sign), (x, 1.58 * sign), 0.031)
        for y in (0.36, 1.58):
            line(scene, (-0.912, y * sign), (0.912, y * sign), 0.031)
        line(scene, (-0.32, 0), (12, 12.32 * sign), 0.038)


def build(sport, wide=False):
    scene = Scene()
    racket = sport in ("badminton", "tabletennis")
    scene.g1(racket=racket, two_hands=sport == "baseball")
    if racket:
        add_grip(scene, sport)
    globals()[sport](scene, wide)
    return scene
