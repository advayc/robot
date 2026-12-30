"""Compare decoded feather pixels to the orientation recorded by the physics engine."""

import json
from hashlib import sha256
from unittest.mock import patch

import cv2
import mujoco as mj
import numpy as np

from . import timeline
from .encode import VIDEO, sequence
from .reel import CHAPTERS, FLIGHT, PAIR, SEVEN, excerpt
from .sampling import FrameComplete, Panel


def skirt():
    """Three rings inside the blue part of the feather skirt, in local meters."""
    a = np.arange(48) * (np.pi / 24)
    return np.concatenate(
        [
            np.column_stack((np.cos(a) * r, np.sin(a) * r, np.full(a.size, z)))
            for z, r in ((0.029, 0.020), (0.047, 0.026), (0.059, 0.030))
        ]
    )


RINGS = skirt()


def regions(rep, t, camera, w, h):
    q = rep.q[round(t / rep.dt)]
    rotation = np.empty(9)
    mj.mju_quat2Mat(rotation, q[39:43])
    offset = RINGS @ rotation.reshape(3, 3).T
    # A negative control mirrors the feather points about the shuttle origin.
    pair = np.concatenate([q[36:39] + offset, q[36:39] - offset])
    projected = camera.project(pair, (w, h))
    actual = projected[: len(offset)]
    assert actual.min() > 0 and (np.array([w, h]) - actual).min() > 0
    return projected


def coverage(frame, projected):
    """Measure blue coverage in each projected silhouette, including motion and occlusion."""
    x0, y0 = np.maximum(np.floor(projected.min(0)).astype(int) - 2, 0)
    x1, y1 = np.minimum(np.ceil(projected.max(0)).astype(int) + 3, frame.shape[1::-1])
    b, g, r = cv2.split(frame[y0:y1, x0:x1].astype(np.int16))
    blue = (b - r > 35) & (g - r > 11) & (b - g > 6) & (b > 75)
    ratios = []
    for points in np.split(np.rint(projected - [x0, y0]).astype(np.int32), 2):
        polygon = cv2.convexHull(points)
        mask = cv2.fillConvexPoly(np.zeros(blue.shape, np.uint8), polygon, 1).astype(bool)
        ratios.append(float(blue[mask].mean()) if mask.any() else 0.0)
    return ratios


def check(path, film, cuts, scale, *, top=0):
    info = json.loads(path.with_suffix(".json").read_bytes())
    assert sha256(path.read_bytes()).hexdigest() == info["video_sha256"]
    assert info["source"].encode() == film.code
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 2])
    assert cap.isOpened()
    rep = film.replay(94)
    scores = {}

    def observe(r, t, cam, w=1920, h=1080, **kwargs):
        assert r is rep
        j = len(views)
        assert t <= rep.row["land_time"] + 1e-8
        pos = regions(r, t, cam, w * scale, h * scale)
        pos[:, 1] += top * scale
        view = cut.name
        if view == "passage":
            pos += np.array([1208 if j else 0, 135]) * scale
            view += "_tracking" if j else "_court"
        views.append((view, pos))
        if len(views) == len(cut.trials):
            raise FrameComplete
        return Panel()

    try:
        expected = 0
        with patch.object(film, "draw", observe):
            for cut, shot in zip(cuts, info["shots"], strict=True):
                assert (shot["name"], shot["frames"]) == (cut.name, cut.frames)
                assert tuple(shot["trial_indices"]) == cut.trials
                for k in range(cut.frames):
                    assert cap.grab()
                    if cut.name not in ("realtime", "detail", "flight", "passage"):
                        continue
                    if cut.name == "realtime" and k / timeline.FPS > rep.row["land_time"]:
                        continue
                    expected += len(cut.trials)
                    views = []
                    try:
                        cut.frame(k)
                    except FrameComplete:
                        ok, img = cap.retrieve()
                        assert ok and img.shape[:2] == (info["height"], info["width"])
                        for view, points in views:
                            scores.setdefault(view, []).append(coverage(img, points))
            assert not cap.grab()
    finally:
        cap.release()
    assert sha256(path.read_bytes()).hexdigest() == info["video_sha256"]
    assert sum(map(len, scores.values())) == expected > 0
    checks = {}
    for view, values in scores.items():
        actual, reverse = np.asarray(values).T
        assert (actual > reverse).all() and min(actual) > 0.5, (path, view, min(actual))
        checks[view] = dict(
            frames=len(values),
            minimum_blue_fraction=float(min(actual)),
            median_blue_fraction=float(np.median(actual)),
            maximum_mirrored_fraction=float(max(reverse)),
            minimum_advantage=float(min(actual - reverse)),
        )
        print(path.stem, info["width"], view, len(values), "frames", flush=True)
    return dict(video_sha256=info["video_sha256"], checks=checks)


def main():
    if not __debug__:
        raise ValueError("Enable assertions for picture checks")
    with patch.object(timeline, "Studio", lambda n: None):
        film = timeline.Film("badminton", 1, 1)
        shots = sequence(film)
        report = {}
        for folder, edits in (
            ("", None),
            ("flight", FLIGHT),
            ("pair", PAIR["badminton"][1]),
            ("seven", SEVEN["badminton"][1]),
            ("chapters", CHAPTERS["badminton"][1]),
        ):
            cuts = [excerpt(shots[i], start, n) for i, start, n in edits] if edits else shots
            for scale in (1, 2):
                path = VIDEO / ("uhd" if scale == 2 else "") / folder / "badminton.mp4"
                report[str(path.relative_to(VIDEO))] = check(path, film, cuts, scale)
    (VIDEO.parent / "feathers.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
