"""Decode both movies and verify their durations, motion, edit links and run logs."""

import json
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlparse
from xml.etree import ElementTree

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "film/sequence.json").read_text())
EDIT = ROOT / "artifacts/film" / CONFIG["edition"]
LAB = ROOT / "artifacts/workbench"
FPS = CONFIG["fps"]


def check_export(path, frames, sound):
    probe = subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", path])
    streams = json.loads(probe)["streams"]
    v = streams[0]
    # FFprobe reports full-range 8-bit 4:2:0 from browser JPEG frames as yuvj420p.
    assert v["codec_name"] == "h264" and v["pix_fmt"] in {"yuv420p", "yuvj420p"}
    if v["pix_fmt"] == "yuvj420p":
        assert v["color_range"] == "pc"
    assert (v["width"], v["height"]) == (1920, 1080)
    assert v["r_frame_rate"] == f"{FPS}/1"
    assert int(v["nb_frames"]) == frames
    assert abs(float(v["duration"]) - frames / FPS) < 1 / FPS
    if sound:
        a = streams[1]
        assert a["codec_name"] == "aac" and a["channels"] == 2
        assert abs(float(a["duration"]) - frames / FPS) < 1 / FPS
    else:
        assert len(streams) == 1
    # Decode every frame. Measure changes over the work area, away from the
    # status text and running timer, so a static viewport cannot pass alone.
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-xerror",
            "-threads",
            "3",
            "-i",
            path,
            "-map",
            "0:v",
            "-vf",
            "scale=240:135:flags=fast_bilinear,format=gray",
            "-f",
            "rawvideo",
            "-",
            *(["-map", "0:a", "-f", "null", "-"] if sound else []),
        ]
    )
    pixels = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 135, 240)
    assert len(pixels) == frames
    assert pixels.std(axis=(1, 2)).min() > 12, "Blank frame detected"
    print(path.name, len(pixels), "frames decoded,", round(frames / FPS, 2), "s")
    return pixels


def studio():
    edit = ElementTree.parse(EDIT / "edit.xml")
    assets = edit.findall(".//pathurl")
    assert len(assets) == 3 * len(CONFIG["shots"])
    for source in assets:
        target = Path(unquote(urlparse(source.text).path))
        assert target.is_relative_to(EDIT) and target.is_file(), target
    frames = 0
    for shot in CONFIG["shots"]:
        roll = json.loads((EDIT / shot["id"] / "rollout.json").read_text())
        assert roll["shot"] == shot and roll["decisions"]
        assert roll["frameCount"] == round(FPS * shot["seconds"])
        frames += roll["frameCount"]
    assert int(edit.findtext("./sequence/duration")) == frames
    check_export(ROOT / "media" / ("robot-" + CONFIG["edition"] + ".mp4"), frames, True)


def workbench():
    data = json.loads((LAB / "robot-demo.json").read_text())
    assert data["fps"] == FPS
    pixels = check_export(ROOT / "media/robot-demo.mp4", data["frame"], False)
    samples = []
    for event in data["events"]:
        take = event["take"]
        samples.extend(json.loads((LAB / f"robot-demo-{take}.json").read_text()))
        assert samples[-1]["state"] == "done"
    assert [r["frame"] for r in samples] == list(range(len(pixels)))
    assert not any(r["state"] == "error" for r in samples)
    robot = pixels[:, 25:113, 22:151].astype(np.int16)
    # Look for real image changes over successive 1/6 s windows of each motion.
    for name, phase in [("Biped", "Wave"), ("Quadruped", "Walk"), ("Spot", "Paw"), ("Twin arms", "Lift")]:
        indices = [
            r["frame"]
            for r in samples
            if r["body"] == name and r["state"] == "running" and r["activity"] == phase
        ]
        assert len(indices) >= 6, (name, phase, len(indices))
        changes = [(np.abs(robot[i] - robot[i - 5]) > 12).sum() for i in indices if i - 5 in indices]
        assert changes and max(changes) > 10, (name, phase, "motion missing in the captured view")
        print(name, phase, len(indices), "captured frames")


if __name__ == "__main__":
    studio()
    workbench()
