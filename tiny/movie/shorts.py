"""Render short collections from the same solver states as the individual films."""

import argparse
import json

from .encode import VIDEO, render, sequence
from .reel import FLIGHT, SEVEN, SHORTS, excerpt, join
from .timeline import Film


def shoot(name, quality):
    film = Film(name, quality, 2)
    shots = sequence(film)
    if name == "badminton":
        flight = [excerpt(shots[i], start, count) for i, start, count in FLIGHT]
        assert [c.name for c in flight] == ["code", "realtime", "detail", "flight"]
        render(
            name,
            film.code,
            flight,
            VIDEO / "uhd" / "flight",
            2,
            hd_folder=VIDEO / "flight",
            title="Badminton • Cork-first flight",
        )
    for label, (_, group) in SHORTS.items():
        if name not in group:
            continue
        title, edits = group[name]
        cuts = [excerpt(shots[i], start, length) for i, start, length in edits]
        assert sum(c.frames for c in cuts) == (450 if label == "pair" else 300)
        assert [c.name for c in cuts[:2]] == ["code", "realtime"]
        hd, uhd = VIDEO / label, VIDEO / "uhd" / label
        render(name, film.code, cuts, uhd, 2, hd_folder=hd, title=title)
        for output in (hd, uhd):
            path = output / (name + ".json")
            manifest = json.loads(path.read_text())
            manifest["edits"] = edits
            path.write_text(json.dumps(manifest, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", metavar="sport")
    parser.add_argument("--quality", type=float, default=2.0)
    parser.add_argument("--join", action="store_true", help="combine already exported chapters")
    args = parser.parse_args()
    if set(args.tasks) - SEVEN.keys():
        parser.error("Choose from " + ", ".join(SEVEN))
    for task in args.tasks or (() if args.join else SEVEN):
        shoot(task, args.quality)
    if args.join or not args.tasks:
        for label, (title, group) in SHORTS.items():
            for scale in (1, 2):
                join(label, title, group, scale, subdir=label)


if __name__ == "__main__":
    main()
