"""Recut the recorded workbench into a four-part launch film."""

import argparse
import json
import subprocess
from pathlib import Path

from finish import ET, picture, rate, tag
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/film/promo-v01"
SOURCE = ROOT / "media/robot-demo.mp4"
SHOTS = [
    (7.35, 5, "Teach a new routine", "BIPED"),
    (16.0, 5, "Walk to a target", "QUADRUPED"),
    (25.0, 4.5, "Trot, then offer a paw", "SPOT"),
    (31.3, 9, "Sort all three cubes", "TWIN PANDA ARMS"),
]


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)


def plate(title, label, index):
    img = Image.new("RGB", (1920, 1080))
    draw = ImageDraw.Draw(img)
    for y in range(1080):
        t = y / 1080
        draw.line((0, y, 1920, y), fill=(15 + int(9 * t), 21 + int(15 * t), 31 + int(24 * t)))
    for x in range(0, 1920, 64):
        draw.line((x, 0, x, 1080), fill=(29, 40, 55))
    for y in range(0, 1080, 64):
        draw.line((0, y, 1920, y), fill=(29, 40, 55))
    fonts = Path("/System/Library/Fonts/Supplemental")
    bold = fonts / "Arial Bold.ttf"
    small = ImageFont.truetype(str(bold), 23)
    draw.text((88, 42), "ROBOT", font=small, fill="#ff9273")
    draw.text((88, 77), title, font=ImageFont.truetype(str(bold), 59), fill="#f1f5fa")
    draw.text((1832, 61), label, anchor="ra", font=small, fill="#b9c9dc")
    draw.text((88, 1012), "VISION  /  LANGUAGE  /  ACTION", font=small, fill="#b9c9dc")
    draw.rounded_rectangle((1649, 1016, 1832, 1024), 4, fill="#46566c")
    draw.rounded_rectangle((1649, 1016, 1649 + round(183 * (index + 1) / 4), 1024), 4, fill="#ff9273")
    path = OUT / f"plate-{index + 1}.png"
    img.save(path)
    return path


def render():
    names = []
    for i, (start, length, title, label) in enumerate(SHOTS):
        bg = plate(title, label, i)
        name = f"shot-{i + 1}.mp4"
        # Smooth push-in on the entire interface. Leave the command and status visible.
        zoom = f"1+0.095*(1-cos(PI*n/{round(length * 30) - 1}))/2"
        ffmpeg(
            "-loop",
            1,
            "-framerate",
            30,
            "-i",
            bg,
            "-ss",
            start,
            "-i",
            SOURCE,
            "-filter_complex_threads",
            2,
            "-filter_complex",
            f"[1:v]scale=w='trunc(1392*({zoom})/2)*2':h=-2:eval=frame[ui];"
            "[0:v][ui]overlay=x=(W-w)/2:y=580-h/2:eval=frame,format=yuv420p",
            "-an",
            "-t",
            length,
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


def mix(music, url):
    duration = sum(s[1] for s in SHOTS)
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
        ROOT / "public/media/robot-launch.mp4",
    )
    xml = ET.Element("xmeml", version="5")
    seq = tag(xml, "sequence", id="robot-promo")
    tag(seq, "name", "Robot launch v01")
    tag(seq, "duration", round(duration * 30))
    rate(seq)
    media = tag(seq, "media")
    video = tag(media, "video")
    picture(tag(video, "format"))
    vid = tag(video, "track")
    aud = tag(tag(media, "audio"), "track")
    cursor = 0
    for i, (_, length, _, _) in enumerate(SHOTS):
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
        json.dumps({"source": str(SOURCE), "shots": SHOTS, "music": str(music)}, indent=2)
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
    parser.add_argument("--music", type=Path)
    parser.add_argument("--url", default="")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    if args.music:
        mix(args.music, args.url)
    else:
        render()
