"""Render and inspect a film, including the complete tested controller in MP4 metadata."""

from __future__ import annotations

import argparse
import json
import subprocess
import time
from hashlib import sha256
from pathlib import Path

import numpy as np
from PIL import Image

from ..reports import GAMES, GYM
from . import benchmarks
from .lettering import HEIGHT, SPORT, WIDTH
from .studio import ROOT
from .timeline import FPS, Film

VIDEO = ROOT / "artifacts/tiny/videos"
PROOF = ROOT / "artifacts/tiny/proof"
COLOR_TAGS = "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0"


def sequence(film):
    if film.name in GYM:
        return list(getattr(benchmarks, film.name)(film))
    from . import sports

    return list(getattr(sports, film.name)(film))


def board(name, cuts, folder, n=4, w=512):
    folder.mkdir(parents=True, exist_ok=True)
    h = round(w * HEIGHT / WIDTH)
    out = Image.new("RGB", (w * n, h * len(cuts)), "white")
    for j, cut in enumerate(cuts):
        for i, at in enumerate(np.linspace(0.045, 0.92, n)):
            k = min(cut.frames - 1, round(cut.frames * at))
            frame = cut.frame(k)
            frame = frame.resize((w, h), Image.Resampling.LANCZOS)
            out.paste(frame, (w * i, h * j))
    dest = folder / (name + "-sequence.jpg")
    out.save(dest, quality=95)
    print("board", dest, flush=True)


def shot_list(cuts, edits=None):
    """Describe each output and give ffmpeg the exact intervals to keep."""
    starts = np.cumsum([0] + [c.frames for c in cuts]).tolist()
    if not edits:
        edits = [(i, 0, c.frames) for i, c in enumerate(cuts)]
    intervals, shots = [], []
    count = last = 0
    for i, start, length in edits:
        cut = cuts[i]
        if not (0 <= start < start + length <= cut.frames and starts[i] + start >= last):
            raise ValueError(f"Invalid or overlapping shot {i}")
        first = starts[i] + start
        last = first + length
        intervals.append((first, last - 1))
        shots.append(
            dict(name=cut.name, start_frame=count, frames=length, trial_indices=cut.trials, rate=cut.rate)
        )
        count += length
    return shots, count, intervals


def output(name, code, folder, cuts, scale, edits=None, title=None, *, size=(WIDTH, HEIGHT)):
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / (name + ".partial.mp4")
    path = folder / (name + ".mp4")
    width, height = (length * scale for length in size)
    shots, count, intervals = shot_list(cuts, edits)
    info = dict(
        title=title or SPORT[name],
        source=code.decode(),
        sha256=sha256(code).hexdigest(),
        width=width,
        height=height,
        fps=FPS,
        shots=shots,
        frames=count,
        seconds=count / FPS,
    )
    filters = []
    if edits:
        info["edits"] = edits
        keep = "+".join(f"between(n,{first},{end})" for first, end in intervals)
        filters.extend([f"select='{keep}'", f"setpts=N/({FPS}*TB)"])
    filters.extend(
        [
            f"scale={width}:{height}:flags=lanczos+accurate_rnd:out_color_matrix=bt709:in_range=full:out_range=tv",
            "format=yuv420p",
        ]
    )
    opts = [
        "-map",
        "0:v:0",
        "-an",
        "-vf",
        ",".join(filters),
        "-c:v",
        "libx264",
        "-crf",
        "14",
        "-threads",
        "3" if scale == 2 else "2",
        "-preset",
        "medium",
        "-g",
        str(2 * FPS),
        "-rc-lookahead",
        "18",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-colorspace",
        "bt709",
        "-bsf:v",
        COLOR_TAGS,
        "-metadata",
        "title=" + info["title"],
        "-metadata",
        "comment=" + info["source"],
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    return opts, (tmp, path, info)


def check(tmp, path, info):
    probe = json.loads(
        subprocess.check_output(
            ["ffprobe", "-loglevel", "error", "-of", "json", "-show_format", "-show_streams", str(tmp)]
        )
    )
    assert len(probe["streams"]) == 1
    stream = probe["streams"][0]
    assert stream["color_primaries"] == stream["color_transfer"] == stream["color_space"] == "bt709"
    assert stream["width"] == info["width"] and stream["height"] == info["height"]
    assert int(stream["nb_frames"]) == info["frames"] and stream["avg_frame_rate"] == f"{FPS}/1"
    assert probe["format"]["tags"]["comment"] == info["source"]
    info["video_sha256"] = sha256(tmp.read_bytes()).hexdigest()


def render(
    name, code, cuts, folder, scale=1, *, masters=False, hd_folder=None, title=None, size=(WIDTH, HEIGHT)
):
    """Feed the original RGB frames directly to each encoder, including chapter excerpts."""
    width, height = (length * scale for length in size)
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-y",
        "-loglevel",
        "error",
        "-filter_threads",
        "2",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{width}x{height}",
        "-r",
        str(FPS),
        "-i",
        "pipe:0",
    ]
    outputs = [output(name, code, folder, cuts, scale, title=title, size=size)]
    if masters or hd_folder:
        if scale != 2:
            raise ValueError("A joint export needs the original UHD frames")
        outputs.append(output(name, code, hd_folder or folder.parent, cuts, 1, title=title, size=size))
    if masters:
        from .reel import CHAPTERS

        edits = CHAPTERS[name][1]
        outputs.extend(
            [
                output(name, code, folder / "chapters", cuts, 2, edits, size=size),
                output(name, code, folder.parent / "chapters", cuts, 1, edits, size=size),
            ]
        )
    for options, _ in outputs:
        cmd.extend(options)
    count = 0
    start = time.monotonic()
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
        for cut in cuts:
            print("render", name, cut.name, cut.frames, "from", count, flush=True)
            for i in range(cut.frames):
                frame = cut.frame(i)
                assert frame.size == (width, height) and frame.mode == "RGB"
                proc.stdin.write(frame.tobytes())
                count += 1
                if i % 120 == 119:
                    print(
                        name,
                        count,
                        "frames",
                        round(count / (time.monotonic() - start), 2),
                        "fps",
                        flush=True,
                    )
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError("Video encoding failed")
    for _, args in outputs:
        check(*args)
    for _, (tmp, path, info) in outputs:
        tmp.replace(path)
        path.with_suffix(".json").write_text(json.dumps(info, indent=2) + "\n")
        print("ready", path, "seconds", round(time.monotonic() - start, 1), flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("sports", nargs="+", choices=GAMES + GYM)
    p.add_argument("--quality", type=float, help="3D supersampling factor relative to output")
    p.add_argument("--uhd", action="store_true", help="render native 3840 x 2160 frames")
    p.add_argument(
        "--masters", action="store_true", help="render HD, UHD and both chapter tracks together"
    )
    p.add_argument("--board", action="store_true")
    p.add_argument("--out", type=Path)
    p.add_argument("--shot", nargs="+")
    p.add_argument("--samples", type=int, default=4)
    args = p.parse_args()
    if args.masters and (args.board or args.shot):
        p.error("The master exports require all the shots")
    for name in args.sports:
        scale = 2 if args.uhd or args.masters else 1
        quality = args.quality or 2.0
        film = Film(name, quality, scale)
        cuts = sequence(film)
        if args.shot:
            cuts = [c for c in cuts if c.name in args.shot]
            assert cuts
        if args.board:
            board(name, cuts, args.out or PROOF, args.samples)
        else:
            root = args.out or VIDEO
            render(
                name, film.code, cuts, root / "uhd" if scale == 2 else root, scale, masters=args.masters
            )


if __name__ == "__main__":
    main()
