"""Cut three recorded workbench commands into the launch film."""

import argparse
import json
import subprocess
from pathlib import Path

from finish import ET, picture, rate, tag
from PIL import Image, ImageDraw, ImageOps
from score import write_score

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/film/promo-v04"
MEDIA = ROOT / "public/media"
WALLPAPER = ROOT / "film/dark.png"
SOURCE = ROOT / "artifacts/workbench/launch.mp4"
FRAMING = {"launch-arms": (1800, 34), "launch-spot": (1760, 46), "launch-biped": (1736, 48)}


def shot_list():
    capture = json.loads(SOURCE.with_suffix(".json").read_text())
    assert capture["fps"] == 30
    assert [event["take"] for event in capture["events"]] == list(FRAMING)
    shots = []
    for event in capture["events"]:
        start = event["first"] + round(30 * next(
            cue["time"] for cue in event["log"] if cue["action"] == "Launch in"
        ))
        shots.append((start / 30, (event["last"] + 1 - start) / 30, *FRAMING[event["take"]]))
    return shots


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)


def render(wallpaper, shots):
    with Image.open(wallpaper) as img:
        bg = ImageOps.fit(img.convert("RGB"), (1920, 1080), Image.Resampling.LANCZOS)
    bg.save(OUT / "wallpaper.png")
    mask = Image.new("L", (3840, 2160))
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 3839, 2159), 48, fill=255)
    mask.resize((1920, 1080), Image.Resampling.LANCZOS).save(OUT / "window-mask.png")
    names = []
    for i, (start, length, close_width, pan) in enumerate(shots):
        assert (1920 - close_width) / 2 > pan
        name = f"shot-{i + 1}.mp4"
        # Push toward the stage, then hold so the movement and command stay readable.
        ease = f"(1-cos(PI*clip((t-0.15)/{length * 0.64},0,1)))/2"
        ffmpeg(
            "-loop",
            1,
            "-framerate",
            30,
            "-i",
            OUT / "wallpaper.png",
            "-ss",
            start,
            "-i",
            SOURCE,
            "-i",
            OUT / "window-mask.png",
            "-filter_complex_threads",
            2,
            "-filter_complex",
            "[1:v][2:v]alphamerge[window];"
            f"[window]scale=w='trunc((1456+{close_width - 1456}*({ease}))/2)*2':h=-2:eval=frame[ui];"
            f"[0:v][ui]overlay=x='(W-w)/2+{pan}*({ease})':y=(H-h)/2:eval=frame,format=yuv420p",
            "-an",
            "-frames:v",
            round(length * 30),
            "-c:v",
            "libx264",
            "-threads",
            4,
            "-preset",
            "fast",
            "-crf",
            16,
            OUT / name,
        )
        names.append(name)
        print(name, flush=True)
    (OUT / "shots.ffconcat").write_text("".join(f"file '{name}'\n" for name in names))
    ffmpeg("-f", "concat", "-safe", 0, "-i", OUT / "shots.ffconcat", "-c", "copy", OUT / "picture.mp4")
    ffmpeg("-ss", 0.7, "-i", OUT / "picture.mp4", "-frames:v", 1, "-q:v", 2, MEDIA / "launch-poster.jpg")


def mix(music, url, shots):
    duration = sum(s[1] for s in shots)
    ffmpeg(
        "-i",
        music,
        "-af",
        f"loudnorm=I=-17:TP=-1.5:LRA=9,aresample=48000,volume=-2.5dB,alimiter=limit=0.78:level=0,afade=t=in:d=0.25,afade=t=out:st={duration - 1.1}:d=1.1",
        "-t",
        duration,
        "-ac",
        2,
        OUT / "score.wav",
    )
    ffmpeg(
        "-i",
        OUT / "picture.mp4",
        "-i",
        OUT / "score.wav",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-metadata",
        f"comment=Try the simulator at {url}",
        MEDIA / "robot-launch.mp4",
    )
    xml = ET.Element("xmeml", version="5")
    seq = tag(xml, "sequence", id="robot-promo")
    tag(seq, "name", "Robot launch v04")
    tag(seq, "duration", round(duration * 30))
    rate(seq)
    media = tag(seq, "media")
    video = tag(media, "video")
    picture(tag(video, "format"))
    vid = tag(video, "track")
    aud = tag(tag(media, "audio"), "track")
    cursor = 0
    for i, (_, length, _, _) in enumerate(shots):
        frames = round(length * 30)
        add_clip(vid, OUT / f"shot-{i + 1}.mp4", cursor, frames, "video")
        cursor += frames
    add_clip(aud, OUT / "score.wav", 0, cursor, "audio")
    ET.indent(xml)
    (OUT / "edit.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'
        + ET.tostring(xml, encoding="unicode")
    )
    (OUT / "cues.json").write_text(
        json.dumps({"source": str(SOURCE), "shots": shots, "music": str(music)}, indent=2)
    )


def add_clip(track, path, start, frames, kind):
    clip = tag(track, "clipitem", id=path.stem)
    tag(clip, "name", path.name)
    rate(clip)
    for key, value in {
        "duration": frames,
        "start": start,
        "end": start + frames,
        "in": 0,
        "out": frames,
    }.items():
        tag(clip, key, value)
    file = tag(clip, "file", id=f"file-{path.stem}")
    tag(file, "name", path.name)
    tag(file, "pathurl", path.as_uri())
    rate(file)
    tag(file, "duration", frames)
    info = tag(tag(file, "media"), kind)
    if kind == "video":
        picture(info)
    else:
        tag(info, "channelcount", 2)
        tag(tag(info, "samplecharacteristics"), "samplerate", 48000)
    source = tag(clip, "sourcetrack")
    tag(source, "mediatype", kind)
    tag(source, "trackindex", 1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wallpaper", type=Path, default=WALLPAPER)
    parser.add_argument("--music", type=Path)
    parser.add_argument("--url", default="https://robots.advay.ca/")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    shots = shot_list()
    render(args.wallpaper, shots)
    music = args.music or OUT / "instrumental.wav"
    if not args.music:
        write_score(music, [shot[1] for shot in shots])
    mix(music, args.url, shots)
