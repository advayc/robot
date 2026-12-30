"""Shared shot primitives. Each cut uses a single verified trial or a labeled comparison."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import cv2
import numpy as np
from PIL import Image

from ..reports import audit, snippet
from .lettering import BG, BLUE, HEIGHT, INK, MUTED, SLATE, WIDTH, Plate, cover, white
from .replay import Replay
from .studio import Studio

FPS = 60
cv2.setNumThreads(1)


def ease(x):
    v = min(1, max(0, x))
    return v * v * (3 - 2 * v)


def speed(rate):
    return f"{rate:g}×"


@dataclass
class Cut:
    name: str
    seconds: float
    draw: Callable
    trials: tuple
    rate: float

    @property
    def frames(self):
        return round(self.seconds * FPS)

    def frame(self, i):
        assert 0 <= i < self.frames
        return self.draw(i / FPS)


def paste(im, overlay):
    im.paste(overlay, mask=overlay)
    return im


def headline(title, rate, sub="", left="", right="", speed_left=False, halo=0):
    p = Plate()
    p.label(64, 99, title, 63, "Semibold")
    p.label(
        64 if speed_left else 1858,
        95,
        speed(rate),
        40,
        "Medium",
        SLATE,
        "ls" if speed_left else "rs",
        halo=halo,
    )
    if sub:
        p.label(66, 159, sub, 37, "Regular", SLATE)
    if left:
        p.label(66, 1021, left, 34, "Regular", SLATE, halo=3)
    if right:
        p.label(1858, 1021, right, 36, "Semibold", BLUE, "rs", halo=3)
    return p


class Film:
    def __init__(self, name, quality=1.5, scale=1):
        if scale not in (1, 2) or quality <= 0:
            raise ValueError("Choose an HD or UHD frame and a positive render scale")
        self.scale = scale
        self.name = name
        self.quality = quality
        self.gpu = Studio(4)
        self.loaded = None
        self.replays = {}
        self.scenes = {}
        self.code = snippet(name)
        self.rows = audit(name)

    def replay(self, k, passive=False):
        key = k, passive
        if key not in self.replays:
            self.replays[key] = Replay.from_audit(self.name, k, passive)
        return self.replays[key]

    def draw(self, rep, t, cam, w=WIDTH, h=HEIGHT, wide=False, feather=0):
        """One independent camera view of an actual solver state. No pose blending."""
        if wide != self.loaded:
            if wide not in self.scenes:
                self.scenes[wide] = rep.scene(wide)
            self.gpu.load(self.scenes[wide])
            self.loaded = wide
        assert -0.0001 <= t <= rep.end + 0.0001, (self.name, t, rep.end)
        w, h, feather = w * self.scale, h * self.scale, feather * self.scale
        size = round(w * self.quality), round(h * self.quality)
        frame = self.gpu.render(rep.poses(t), cam, size, half=size == (2 * w, 2 * h))
        if frame.size != (w, h):
            frame = Image.fromarray(
                cv2.resize(np.asarray(frame), (w, h), interpolation=cv2.INTER_LANCZOS4)
            )
        if feather:
            # Dissolve the far edge of the floor shadow into the seamless backdrop.
            # Keep all opaque equipment and body geometry outside this margin.
            x = np.linspace(0, 1, feather, dtype="f4")
            fade = (x * x * (3 - 2 * x))[None, :, None]
            edge = np.asarray(frame.crop((0, 0, feather, h)))
            faded = np.rint(edge * fade + np.asarray(BG, "f4") * (1 - fade)).astype("u1")
            frame.paste(Image.fromarray(faded), (0, 0))
        return frame

    def intro(self, rep, cam, code_width, seconds, rate=0.25, t0=0, more=None, left_fade=64):
        p = cover(self.name, self.code, code_width, speed(rate), self.scale)
        x = code_width + 85

        def render(sec):
            t = t0 + rate * sec
            c = cam(sec / seconds) if callable(cam) else cam
            view = self.draw(rep, t, c, WIDTH - x, HEIGHT, feather=left_fade)
            im = white(self.scale)
            im.paste(view, (x * self.scale, 0))
            if more:
                more(im, t)
            return paste(im, p)

        return Cut("code", seconds, render, (rep.trial,), rate)

    def shot(self, rep, cam, seconds, rate, t0, labels, kind, wide=False, overlay=None):
        labels = labels.raster(self.scale)

        def render(sec):
            t = t0 + rate * sec
            c = cam(t, sec / seconds) if callable(cam) else cam
            im = self.draw(rep, t, c, wide=wide)
            if overlay:
                overlay(im, t, c)
            return paste(im, labels)

        return Cut(kind, seconds, render, (rep.trial,), rate)

    def lineup(
        self,
        reps,
        cameras,
        starts,
        labels,
        title,
        report,
        seconds,
        rate,
        footer="MuJoCo simulation",
        h=678,
        top=192,
        trim=0,
        wide=False,
    ):
        n = len(reps)
        assert n == len(labels) == len(cameras) == len(starts)
        p = Plate()
        p.label(960, 97, title, 64, "Semibold", INK, "ms")
        for i, text in enumerate(labels):
            p.label(WIDTH * (i + 0.5) / n, 177, text, 40, "Regular", SLATE, "ms")
        p.label(960, 947, report, 51, "Semibold", BLUE, "ms")
        p.label(64, 1023, footer, 32, "Regular", MUTED)
        p.label(1856, 1023, speed(rate), 32, "Medium", MUTED, "rs")
        plate = p.raster(self.scale)

        def render(sec):
            im = white(self.scale)
            for i, (rep, cam, t0) in enumerate(zip(reps, cameras, starts)):
                t = t0 + sec * rate
                c = cam(t, sec / seconds) if callable(cam) else cam
                w = WIDTH // n
                panel = self.draw(rep, t, c, w, h, wide=wide, feather=trim)
                im.paste(panel, (w * i * self.scale, top * self.scale))
            return paste(im, plate)

        return Cut("comparison", seconds, render, tuple(r.trial for r in reps), rate)
