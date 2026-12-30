"""Check the solver step actually selected by every camera at every video frame."""

import argparse
import json
from hashlib import sha256
from unittest.mock import patch

import numpy as np

from ..reports import GAMES, GYM
from . import compare, timeline
from .encode import VIDEO, sequence
from .reel import CHAPTERS, FLIGHT, SHORTS, excerpt
from .timeline import FPS


class Panel:
    def paste(self, *args):
        pass


class FrameComplete(Exception):
    """Stop at the final camera call, before rasterization and titles."""


def sample(film, cut):
    def capture(rep, t, *args, **kwargs):
        i = round(t / rep.dt)
        assert 0 <= i < len(rep.q) and -1e-8 <= t <= rep.end + 1e-8
        group.append((rep.trial, rep.dt, i, t))
        if len(group) == len(cut.trials):
            raise FrameComplete
        return Panel()

    frames = []
    with patch.object(film, "draw", capture):
        for index in range(cut.frames):
            group = []
            try:
                cut.frame(index)
            except FrameComplete:
                pass
            assert tuple(item[0] for item in group) == cut.trials, (film.name, cut.name, index)
            frames.append(group)
    views = []
    for view in zip(*frames, strict=True):
        trial, dt = view[0][:2]
        assert all(row[:2] == (trial, dt) for row in view)
        ids = np.array([row[2] for row in view], dtype="<i8")
        times = [row[3] for row in view]
        np.testing.assert_allclose(np.diff(times), cut.rate / FPS, atol=1e-14, rtol=1e-10)
        steps = np.diff(ids)
        assert steps.min() > 0, (film.name, cut.name, trial, "repeated or reversed time")
        views.append(
            dict(
                trial=trial,
                step_seconds=dt,
                first=int(ids[0]),
                last=int(ids[-1]),
                min_step=int(steps.min()),
                max_step=int(steps.max()),
                repeated_steps=int((steps == 0).sum()),
                step_indices_sha256=sha256(ids.tobytes()).hexdigest(),
            )
        )
    if cut.name == "passage":
        # Both cameras must depict the same uninterrupted return, all the way
        # to the solver step on which the shuttle first touches the court.
        assert len(views) == 2 and views[0] == views[1]
        rep = film.replay(views[0]["trial"])
        assert views[0]["first"] * rep.dt < rep.row["contact"] < rep.row["cross"]
        assert views[0]["last"] == round(rep.row["land_time"] / rep.dt)
        assert views[0]["min_step"] == views[0]["max_step"] == 6
    return dict(name=cut.name, frames=cut.frames, playback_rate=cut.rate, views=views)


def check(label, film, cuts, source):
    shots = [sample(film, c) for c in cuts]
    if label in ("badminton", "flight/badminton"):
        opening = shots[0]["views"][0]["trial"]
        for shot in shots:
            if shot["name"] != "comparison":
                assert all(v["trial"] == opening for v in shot["views"])
    result = dict(
        name=label,
        frames=sum(s["frames"] for s in shots),
        fps=FPS,
        source_sha256=sha256(source).hexdigest(),
        shots=shots,
        repeated_steps=sum(v["repeated_steps"] for s in shots for v in s["views"]),
    )
    file = VIDEO.parent / "sampling" / (label + ".json")
    file.parent.mkdir(exist_ok=True, parents=True)
    file.write_text(json.dumps(result, indent=2) + "\n")
    print(label, result["frames"], "frames checked", flush=True)


def audit(name):
    # Skip initialization of the GPU. The simulations, camera functions and
    # mapping from presentation time to a solver index still run normally.
    with (
        patch.object(timeline, "Studio", lambda _: None),
        patch.object(timeline, "white", lambda _: Panel()),
        patch.object(compare, "white", lambda _: Panel()),
    ):
        task = name.split("/")[-1]
        film = timeline.Film(task, 1, 1)
        if name.startswith("comparisons/"):
            check(name, film, compare.comparison(film), compare.sources(task))
            return
        cuts = sequence(film)
        check(name, film, cuts, film.code)
        edits = {"chapters": CHAPTERS[task][1]}
        for key, (_, group) in SHORTS.items():
            if task in group:
                edits[key] = group[task][1]
        if task == "badminton":
            edits["flight"] = FLIGHT
        for label, selection in edits.items():
            clips = [excerpt(cuts[i], start, count) for i, start, count in selection]
            check(label + "/" + task, film, clips, film.code)


def main():
    choices = GAMES + GYM + tuple("comparisons/" + name for name in compare.TITLES)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("films", nargs="*", metavar="film")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Sampling checks require Python assertions")
    if set(args.films) - set(choices):
        parser.error("Choose from " + ", ".join(choices))
    for name in args.films or choices:
        audit(name)


if __name__ == "__main__":
    main()
