"""Verify the video, chapter table and actual Python carried by each MP4."""

from __future__ import annotations

import argparse
import json
import subprocess
from hashlib import sha256

import numpy as np

from ..reports import GAMES, GYM, snippet
from .compare import TITLES, sources
from .encode import VIDEO
from .lettering import HEIGHT, WIDTH
from .reel import CHAPTERS, LAB, PAIR, SEVEN, SPORTS
from .timeline import FPS

REELS = {
    "sports": SPORTS,
    "benchmarks": LAB,
    "showreel": CHAPTERS,
    "comparison": TITLES,
    "pair": PAIR,
    "seven": SEVEN,
}
SINGLE = GAMES + GYM
CLIPS = {("pair/" if name in PAIR else "chapters/") + name: name for name in SINGLE}
MOVIES = (
    SINGLE
    + ("flight/badminton",)
    + tuple("comparisons/" + name for name in TITLES)
    + tuple(REELS)
    + tuple(CLIPS)
)
FINGERPRINT = VIDEO.parent / "review"


def expected_source(label):
    if label in SINGLE:
        return snippet(label)
    if label in CLIPS:
        return snippet(CLIPS[label])
    if label == "flight/badminton":
        return snippet("badminton")
    if label.startswith("comparisons/"):
        return sources(label.split("/")[1])
    if label == "comparison":
        return b"\n".join(sources(name) for name in TITLES)
    return b"\n".join(
        f"# {name}.py ({len(snippet(name))} bytes)\n".encode() + snippet(name) for name in REELS[label]
    )


def picture_hashes(path):
    """Hash the coded H.264 slices in presentation order, omitting container metadata."""
    out = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-nostdin",
            "-xerror",
            "-i",
            str(path),
            "-map",
            "0:v:0",
            "-c:v",
            "copy",
            "-bsf:v",
            "filter_units=pass_types=1|5",
            "-f",
            "framehash",
            "-hash",
            "sha256",
            "pipe:1",
        ],
        text=True,
    )
    rows = [line.split(",") for line in out.splitlines() if line.startswith("0,")]
    rows.sort(key=lambda row: int(row[2]))
    step = int(rows[0][3])
    assert step > 0
    for i, row in enumerate(rows):
        assert int(row[2]) == i * step and int(row[3]) == step, (path, i)
    return b"".join(bytes.fromhex(row[5].strip()) for row in rows)


def decode(path, expected):
    """Decode every frame, sample luma and detect blank frames or long stills."""
    cmd = [
        "ffmpeg",
        "-loglevel",
        "error",
        "-nostdin",
        "-xerror",
        "-threads",
        "2",
        "-filter_threads",
        "1",
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-vf",
        "scale=320:180:flags=fast_bilinear,format=gray",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    w, h = 320, 180
    n = run = longest = 0
    last = None
    low = w * h
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        while frame := proc.stdout.read(w * h):
            if len(frame) != w * h:
                raise ValueError("Incomplete final frame")
            pixels = np.frombuffer(frame, dtype=np.uint8)
            low = min(low, int(np.count_nonzero(pixels < 185)))
            run = run + 1 if frame == last else 1
            longest = max(longest, run)
            n += 1
            last = frame
        if proc.wait():
            raise ValueError(f"Decoder failed on {path}")
    if n != expected or low < 50:
        raise ValueError((path, n, expected, low))
    return dict(decoded_frames=n, minimum_dark_samples=low, longest_repeated_thumbnail=longest)


def inspect(label, scale, *, decode_all=False, refresh=False):
    root = VIDEO / "uhd" if scale == 2 else VIDEO
    path = root / (label + ".mp4")
    phone = label.startswith("phone/")
    key = label.removeprefix("phone/")
    width, height = (HEIGHT, WIDTH) if phone else (WIDTH, HEIGHT)
    info = json.loads(path.with_suffix(".json").read_bytes())
    probe = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                "-of",
                "json",
                str(path),
            ]
        )
    )
    media = [s for s in probe["streams"] if s["codec_type"] != "data"]
    assert len(media) == 1
    v = media[0]
    assert v["codec_name"] == "h264" and v["pix_fmt"] == "yuv420p"
    assert v["color_space"] == v["color_transfer"] == v["color_primaries"] == "bt709"
    assert (
        v["width"] == info["width"] == width * scale and v["height"] == info["height"] == height * scale
    )
    assert v["avg_frame_rate"] == v["r_frame_rate"] == f"{FPS}/1"
    n = int(v["nb_frames"])
    assert n == info["frames"] and abs(float(v["duration"]) - n / FPS) < 1e-5
    content = snippet(key.split("/")[-1]) if phone and "/" in key else expected_source(key)
    assert probe["format"]["tags"]["comment"].encode() == content
    stream_digest = sha256(path.read_bytes()).hexdigest()
    assert stream_digest == info["video_sha256"]
    chapters = probe["chapters"]
    groups = info.get("chapters", [])
    assert len(chapters) == len(groups) == len(REELS.get(key, {}))
    if groups:
        assert [g["task"] for g in groups] == list(REELS[key])
    else:
        assert info["source"].encode() == content and sha256(content).hexdigest() == info["sha256"]
    t = 0
    for ch, record in zip(chapters, groups):
        assert ch["tags"]["title"] == record["title"]
        assert record["start_frame"] == t and abs(float(ch["start_time"]) - t / FPS) < 0.001
        t += record["frames"]
        assert abs(float(ch["end_time"]) - t / FPS) < 0.0011
    assert t == n if groups else sum(c["frames"] for c in info["shots"]) == n
    if label == "flight/badminton":
        assert n == 762
        assert [c["name"] for c in info["shots"]] == ["code", "realtime", "detail", "flight"]
        assert [c["rate"] for c in info["shots"][1:]] == [1, 0.03, 0.06]
    if label in CLIPS:
        name = CLIPS[label]
        edits = (PAIR if name in PAIR else CHAPTERS)[name][1]
        assert info["edits"] == [list(e) for e in edits]
        assert n == sum(e[2] for e in edits)
        assert [c["name"] for c in info["shots"][:2]] == ["code", "realtime"]
        assert info["shots"][1]["rate"] == 1
    if phone and not groups:
        collection, task = key.split("/")
        assert task in REELS[collection]
        assert n == (450 if collection == "pair" else 300)
        assert [s["name"] for s in info["shots"][:2]] == ["code", "realtime"]
        assert info["shots"][1]["rate"] == 1
    if key in ("pair", "seven"):
        assert n == (15 if key == "pair" else 35) * FPS
        for ch in groups:
            assert [cut["name"] for cut in ch["shots"][:2]] == ["code", "realtime"]
            assert ch["shots"][1]["rate"] == 1
    result = dict(
        name=label,
        video_sha256=stream_digest,
        bytes=path.stat().st_size,
        resolution=[v["width"], v["height"]],
        frames=n,
        fps=FPS,
        chapters=len(groups),
        embedded_source_sha256=sha256(content).hexdigest(),
    )
    if decode_all:
        if groups:
            # A reel should play exactly the same coded pictures as its source clips.
            folder = {"comparison": "comparisons", "pair": "pair", "seven": "seven"}.get(key, "chapters")
            if phone:
                folder = "phone/" + folder
            pictures = picture_hashes(path)
            assert len(pictures) == 32 * n
            for record in groups:
                clip = root / folder / (record["task"] + ".mp4")
                start = record["start_frame"] * 32
                stop = start + record["frames"] * 32
                assert pictures[start:stop] == picture_hashes(clip), (path, clip)
            result["identical_chapter_frames"] = n
            result["coded_frames_sha256"] = sha256(pictures).hexdigest()
        out = FINGERPRINT / ("uhd" if scale == 2 else "hd") / (label + ".json")
        if not refresh and out.exists():
            previous = json.loads(out.read_bytes())
            if (
                all(value == previous.get(k) for k, value in result.items())
                and previous.get("decoded_frames") == n
            ):
                return previous
        result.update(decode(path, n))
        out.parent.mkdir(exist_ok=True, parents=True)
        out.write_text(json.dumps(result, indent=2) + "\n")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("films", nargs="*", metavar="film")
    parser.add_argument(
        "--decode", action="store_true", help="decode the full stream and save a result per file"
    )
    parser.add_argument(
        "--refresh", action="store_true", help="also decode any previously verified files again"
    )
    args = parser.parse_args()
    if not __debug__:
        parser.error("Checks require Python assertions")
    if set(args.films) - set(MOVIES):
        parser.error("Choose from " + ", ".join(MOVIES))
    for label in args.films or MOVIES:
        for scale in (1, 2):
            result = inspect(label, scale, decode_all=args.decode or args.refresh, refresh=args.refresh)
            print(
                label,
                result["resolution"],
                result["frames"],
                "frames, longest repeated thumbnail",
                result.get("longest_repeated_thumbnail", "unchecked"),
                flush=True,
            )


if __name__ == "__main__":
    main()
