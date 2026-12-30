"""Make the combined cuts from original solver frames with no second video encode."""

from __future__ import annotations

import argparse
import json
import subprocess
from hashlib import sha256
from pathlib import Path

from ..reports import snippet
from .encode import VIDEO, render, sequence
from .lettering import HEIGHT, WIDTH
from .timeline import FPS, Cut, Film

# Each tuple addresses a shot in the individual film, a first frame, and a
# length. Keep every real-time episode uncut, including its recovery.
SPORTS = {
    "basketball": ("Overhand jump shot", [(0, 59, 180), (1, 0, 198), (3, 36, 90), (4, 151, 108)]),
    "tabletennis": ("Table tennis", [(0, 85, 156), (1, 0, 132), (2, 99, 90)]),
    "soccer": ("Soccer", [(0, 115, 162), (1, 0, 180), (3, 10, 90)]),
    "volleyball": ("Volleyball", [(0, 98, 156), (1, 0, 180), (2, 66, 78)]),
    "setshot": ("Two-hand set shot", [(0, 105, 162), (1, 0, 192), (2, 77, 72)]),
    "dodgeball": ("Dodgeball", [(0, 100, 162), (1, 0, 168), (2, 60, 108)]),
    "baseball": ("Baseball", [(0, 89, 162), (1, 0, 168), (3, 36, 78)]),
    "badminton": ("Badminton", [(0, 73, 180), (1, 0, 162), (4, 0, 186)]),
}
LAB = {
    "fetch": ("Fetch pick and place", [(0, 93, 168), (1, 0, 120), (3, 153, 132)]),
    "hand": ("Shadow Hand reach", [(0, 122, 156), (1, 0, 120), (2, 126, 144)]),
    "hammer": ("Adroit Hammer", [(0, 188, 166), (1, 0, 120), (3, 56, 88), (4, 164, 106)]),
}
CHAPTERS = {**SPORTS, **LAB}
BINS = VIDEO / "chapters"

# Every short keeps the full real-time play. The pair adds one slow view
# per sport. Seven gives each sport exactly five seconds of screen time.
PAIR = {
    "basketball": ("Overhand jump shot", [(0, 76, 150), (1, 0, 198), (2, 72, 102)]),
    "badminton": ("Badminton", [(0, 86, 144), (1, 0, 162), (4, 15, 144)]),
}
SEVEN = {
    "basketball": ("Overhand jump shot", [(0, 100, 102), (1, 0, 198)]),
    "tabletennis": ("Table tennis", [(0, 84, 168), (1, 0, 132)]),
    "soccer": ("Soccer", [(0, 100, 120), (1, 0, 180)]),
    "volleyball": ("Volleyball", [(0, 98, 120), (1, 0, 180)]),
    "dodgeball": ("Dodgeball", [(0, 100, 132), (1, 0, 168)]),
    "baseball": ("Baseball", [(0, 96, 132), (1, 0, 168)]),
    "badminton": ("Badminton", [(0, 95, 138), (1, 0, 162)]),
}
SHORTS = {
    "pair": ("Basketball and badminton", PAIR),
    "seven": ("Seven sports in 35 seconds", SEVEN),
}
FLIGHT = [(0, 73, 180), (1, 0, 162), (3, 0, 150), (4, 0, 270)]


def excerpt(shot, first, length):
    assert 0 <= first and first + length <= shot.frames
    if shot.name == "realtime":
        assert first == 0 and length == shot.frames

    def sample(t):
        return shot.frame(first + round(t * FPS))

    return Cut(shot.name, length / FPS, sample, shot.trials, shot.rate)


def shoot(name, quality, scale=1):
    film = Film(name, quality, scale)
    folder = VIDEO / "uhd" / "chapters" if scale == 2 else BINS
    shots = sequence(film)
    _, edits = CHAPTERS[name]
    clips = [excerpt(shots[i], start, n) for i, start, n in edits]
    render(name, film.code, clips, folder, scale)
    info_path = folder / (name + ".json")
    info = json.loads(info_path.read_bytes())
    info["edits"] = edits
    info_path.write_text(json.dumps(info, indent=2) + "\n")


def join(destination, title, group, scale=1, *, subdir="chapters", source=snippet, size=(WIDTH, HEIGHT)):
    """A chapter starts on an intra frame. Concatenation just copies H.264 packets."""
    items = ["ffconcat version 1.0"]
    metadata = [";FFMETADATA1"]
    fields = []
    code = []
    count = 0
    root = VIDEO / "uhd" if scale == 2 else VIDEO
    folder = root / subdir
    width, height = (length * scale for length in size)
    for name, (label, edits) in group.items():
        clip = folder / (name + ".mp4")
        info = json.loads(clip.with_suffix(".json").read_bytes())
        policy = source(name)
        assert sha256(policy).hexdigest() == info["sha256"]
        assert sha256(clip.read_bytes()).hexdigest() == info["video_sha256"]
        if edits:
            assert info["frames"] == sum(e[2] for e in edits)
            assert info["edits"] == [list(e) for e in edits]
        assert (info["width"], info["height"]) == (width, height)
        end = count + info["frames"]
        items.extend([f"file {name}.mp4", f"duration {info['frames'] / FPS:.9f}"])
        metadata.extend(["[CHAPTER]", "TIMEBASE=1/60", f"START={count}", f"END={end}", "title=" + label])
        fields.append(
            dict(
                task=name,
                title=label,
                start_frame=count,
                frames=info["frames"],
                source_bytes=len(policy),
                source_sha256=info["sha256"],
                shots=info["shots"],
            )
        )
        code.append(
            (f"# {name}.py ({len(policy)} bytes)\n" if source is snippet else "") + policy.decode()
        )
        count = end

    basename = Path(destination).name
    concat = folder / (basename + ".ffconcat")
    chapters = folder / (basename + ".ffmetadata")
    concat.write_text("\n".join(items) + "\n")
    chapters.write_text("\n".join(metadata) + "\n")
    comment = "\n".join(code)
    tmp = root / (destination + ".partial.mp4")
    path = root / (destination + ".mp4")
    command = [
        "ffmpeg",
        "-v",
        "error",
        "-y",
        "-nostdin",
        "-f",
        "concat",
        "-safe",
        "1",
        "-i",
        str(concat),
        "-f",
        "ffmetadata",
        "-i",
        str(chapters),
        "-map",
        "0:v:0",
        "-c:v",
        "copy",
        "-map_metadata",
        "1",
        "-map_chapters",
        "1",
        "-metadata",
        "title=" + title,
        "-metadata",
        "comment=" + comment,
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    subprocess.run(command, check=True)
    proof = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_chapters",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                str(tmp),
            ]
        )
    )
    assert proof["format"]["tags"]["comment"] == comment
    assert len(proof["chapters"]) == len(group)
    for expected, entry in zip(fields, proof["chapters"]):
        assert expected["title"] == entry["tags"]["title"]
        assert abs(expected["start_frame"] / FPS - float(entry["start_time"])) < 0.001
    stream = next(a for a in proof["streams"] if a["codec_type"] == "video")
    assert int(stream["nb_frames"]) == count and stream["avg_frame_rate"] == "60/1", stream
    assert (stream["width"], stream["height"]) == (width, height)
    tmp.replace(path)
    manifest = dict(
        title=title,
        frames=count,
        seconds=count / FPS,
        width=width,
        height=height,
        fps=FPS,
        chapters=fields,
        video_sha256=sha256(path.read_bytes()).hexdigest(),
    )
    path.with_suffix(".json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(path, count / FPS, "seconds", len(group), "chapters", flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--shoot", nargs="+", choices=CHAPTERS)
    p.add_argument("--join", action="store_true", help="remux existing chapters")
    p.add_argument("--uhd", action="store_true", help="use the 4K chapter tracks")
    p.add_argument("--quality", type=float, default=2.0)
    args = p.parse_args()
    scale = 2 if args.uhd else 1
    for name in args.shoot or (() if args.join else CHAPTERS):
        shoot(name, args.quality, scale)
    if args.join or not args.shoot:
        join("sports", "Robot sports in Python", SPORTS, scale)
        join("benchmarks", "Three robot manipulation challenges", LAB, scale)
        join("showreel", "Robot sports and manipulation in Python", CHAPTERS, scale)


if __name__ == "__main__":
    main()
