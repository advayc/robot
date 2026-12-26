"""Make the editable sequence, synthetic mechanical effects and MP4 from local renders."""

from __future__ import annotations

import argparse
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
from scipy import ndimage, signal
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "film/sequence.json").read_text())
CUT = ROOT / "artifacts/film" / CONFIG["edition"]
RATE = 48000
FPS = CONFIG["fps"]


def effects(folder):
    """Original foley driven by MuJoCo joint speeds and changes in the contact count."""
    roll = json.loads((folder / "rollout.json").read_text())
    x = np.array(roll["samples"])
    robot = roll["shot"]["robot"]
    seconds = roll["frameCount"] / FPS
    stretch = seconds / roll["duration"]
    t = x[:, 0] * stretch
    rng = np.random.default_rng(1042 + int(folder.name[:2]))
    n = round(RATE * seconds)
    time = np.arange(n) / RATE

    def noise(lo, hi):
        v = signal.sosfilt(
            signal.butter(3, [lo, hi], btype="bandpass", fs=RATE, output="sos"), rng.normal(size=n)
        )
        return v / v.std()

    def pan(v, side):
        return v[:, None] * np.sqrt(np.array([1 - side, 1 + side]))

    # Broadband brush and gearbox noise with a motor whine that changes with speed.
    vel = ndimage.gaussian_filter1d(x[:, 1], 1.75)
    speed = np.interp(time, t, vel / (np.percentile(vel, 90) + 1e-5)).clip(0, 1.35)
    amp = 1 - np.exp(-1.6 * speed)
    large = robot in ("spot", "arms")
    drive = (216 if large else 484) + (195 if large else 377) * speed
    drive *= 1 + 0.004 * noise(7, 38)
    rotor = np.cumsum(2 * np.pi / RATE * drive)
    motor = (
        np.sin(rotor) * 0.27
        + np.sin(rotor * 2.006) * 0.07
        + noise(240, 990) * 0.34
        + noise(1450, 4000) * 0.12
    ) * amp
    motor *= 0.040 if large else 0.047
    stereo = pan(motor, 0.18)
    stereo += pan(noise(74, 760) * 0.0018, -0.58) + pan(noise(78, 800) * 0.0018, 0.66)
    # Debounce the individual manifold points of the same contact.
    inc = np.maximum(0, np.diff(x[:, 2], prepend=x[0, 2]))
    idx = signal.find_peaks(
        ndimage.gaussian_filter1d(inc.astype(float), 1.8),
        height=0.33,
        distance=max(1, int((0.155 if robot != "arms" else 0.27) / np.median(np.diff(t)))),
    )[0]
    taps = noise(840 if large else 1700, 6100)
    impacts = noise(66 if large else 170, 295 if large else 600)
    hit_log = []
    for j in idx:
        center = round(t[j] * RATE)
        if center < 0.09 * RATE or center >= n:
            continue
        strength = min(1.0, 0.5 + inc[j] * 0.12) * (0.35 + 0.65 * amp[center])
        if robot == "arms":
            strength = 0.56
        length = min(n - center, int(0.116 * RATE))
        z = np.arange(length) / RATE
        clip = slice(center, center + length)
        tick = 0.022 * taps[clip] * np.exp(-z / 0.006) + 0.045 * impacts[clip] * np.exp(
            -z / (0.031 if large else 0.017)
        )
        stereo[clip] += pan(tick * strength, rng.uniform(-0.12, 0.42))
        hit_log.append(round(float(t[j]), 4))
    ramp = np.clip(np.minimum(time, seconds - time) / 0.035, 0, 1)
    stereo *= ramp[:, None]
    stereo *= min(0.55 / (np.abs(stereo).max() + 1e-6), 0.028 / (np.sqrt(np.mean(stereo**2)) + 1e-6))
    wavfile.write(folder / "motors.wav", RATE, np.round(stereo * 32767).astype("int16"))
    return dict(
        id=folder.name,
        seconds=seconds,
        sim_seconds=roll["duration"],
        contact_seconds=hit_log,
        peak_db=float(20 * np.log10(np.abs(stereo).max())),
        rms_db=float(10 * np.log10(np.mean(stereo**2))),
    )


def run(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)], check=True)


def tag(parent, key, text=None, **attrs):
    child = ET.SubElement(parent, key, **attrs)
    if text is not None:
        child.text = str(text)
    return child


def rate(node):
    r = tag(node, "rate")
    tag(r, "timebase", FPS)
    tag(r, "ntsc", "FALSE")


def picture(parent):
    info = tag(parent, "samplecharacteristics")
    rate(info)
    for key, val in [
        ("width", CONFIG["width"]),
        ("height", CONFIG["height"]),
        ("anamorphic", "FALSE"),
        ("pixelaspectratio", "square"),
        ("fielddominance", "none"),
    ]:
        tag(info, key, val)


def timeline():
    xml = ET.Element("xmeml", version="5")
    seq = tag(xml, "sequence", id="robot-motion-lab")
    tag(seq, "name", "Robot " + CONFIG["edition"])
    tag(seq, "duration", sum(round(s["seconds"] * FPS) for s in CONFIG["shots"]))
    rate(seq)
    media = tag(seq, "media")
    video = tag(media, "video")
    picture(tag(video, "format"))
    audio = tag(media, "audio")
    af = tag(tag(audio, "format"), "samplecharacteristics")
    tag(af, "depth", 16)
    tag(af, "samplerate", RATE)
    tag(audio, "numOutputChannels", 2)
    tracks = [tag(video, "track"), tag(video, "track"), tag(audio, "track")]
    for tr in tracks:
        tag(tr, "enabled", "TRUE")
        tag(tr, "locked", "FALSE")
    start = 0
    for shot in CONFIG["shots"]:
        frames = round(shot["seconds"] * FPS)
        for j, (name, track) in enumerate(zip(["camera.mp4", "type.mov", "motors.wav"], tracks)):
            path = (CUT / shot["id"] / name).resolve()
            assert path.is_file()
            k = path.parent.name + "-" + path.stem
            clip = tag(track, "clipitem", id=k)
            tag(clip, "name", k)
            tag(clip, "duration", frames)
            rate(clip)
            for key, val in [("start", start), ("end", start + frames), ("in", 0), ("out", frames)]:
                tag(clip, key, val)
            if j == 1:
                tag(clip, "alphatype", "straight")
            file = tag(clip, "file", id="media-" + k)
            tag(file, "name", path.name)
            tag(file, "pathurl", path.as_uri())
            rate(file)
            tag(file, "duration", frames)
            streams = tag(file, "media")
            if j == 2:
                stream = tag(streams, "audio")
                info = tag(stream, "samplecharacteristics")
                tag(info, "samplerate", RATE)
                tag(info, "depth", 16)
                tag(stream, "channelcount", 2)
            else:
                picture(tag(streams, "video"))
            source = tag(clip, "sourcetrack")
            tag(source, "mediatype", "audio" if j == 2 else "video")
            tag(source, "trackindex", 1)
        start += frames
    ET.indent(xml)
    out = CUT / "edit.xml"
    out.write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'
        + ET.tostring(xml, encoding="unicode")
        + "\n"
    )
    assert len(ET.parse(out).findall(".//clipitem")) == 3 * len(CONFIG["shots"])


def finish(test=False):
    logs = []
    for shot in CONFIG["shots"][: 1 if test else None]:
        folder = CUT / shot["id"]
        logs.append(effects(folder))
        out = folder / ("proof.mp4" if test else "mixed.mov")
        opts = ["-t", "5", "-c:a", "aac", "-b:a", "192k"] if test else ["-c:a", "pcm_s16le"]
        run(
            "-i",
            folder / "camera.mp4",
            "-i",
            folder / "type.mov",
            "-i",
            folder / "motors.wav",
            "-filter_complex",
            "[0:v][1:v]overlay=alpha=straight:format=yuv420[out]",
            "-map",
            "[out]",
            "-map",
            "2:a",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-threads",
            "3",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            15,
            *opts,
            out,
        )
        print(out.relative_to(ROOT), flush=True)
    if test:
        return
    timeline()
    (CUT / "cues.json").write_text(json.dumps(logs, indent=2) + "\n")
    manifest = CUT / "clips.ffconcat"
    manifest.write_text(
        "ffconcat version 1.0\n" + "".join("file '" + s["id"] + "/mixed.mov'\n" for s in CONFIG["shots"])
    )
    dest = ROOT / "media"
    dest.mkdir(exist_ok=True)
    final = dest / ("robot-" + CONFIG["edition"] + ".mp4")
    run(
        "-f",
        "concat",
        "-safe",
        0,
        "-i",
        manifest,
        "-map",
        "0:v",
        "-map",
        "0:a",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-metadata",
        "title=Robot — Four simulated bodies",
        final,
    )
    run("-i", final, "-f", "null", "-")
    print("Reopened", final)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--test", action="store_true")
    finish(parser.parse_args().test)
