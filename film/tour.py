"""Cut the eleven silent simulation masters and emit a relinkable Premiere sequence."""

from pathlib import Path
import json
import subprocess
import sys
from xml.etree import ElementTree as ET

# Source in and exclusive out in 60 fps frames. Keep the ball in shot through each contact.
# Match the full-court rally to the close-up on the lift before the jump smash.
CUTS = [
    ("basketball", 1056, 1332),
    ("badminton", 0, 150),
    ("badminton", 615, 801),
    ("table-tennis", 434, 669),
    ("volleyball", 406, 637),
    ("dodgeball", 281, 509),
    ("penalties", 0, 203),
    ("baseball", 38, 278),
    ("biped", 18, 252),
    ("quad", 504, 804),
    ("spot", 522, 801),
    ("arms", 396, 594),
]


def frames(path):
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-of", "json", path
    ])
    stream, = json.loads(probe)["streams"]
    if (stream["width"], stream["height"], stream["avg_frame_rate"]) != (1920, 1080, "60/1"):
        raise ValueError(f"Expected a 1080p60 source at {path}")
    return int(stream["nb_frames"])


def tag(parent, name, value):
    ET.SubElement(parent, name).text = str(value)


def rate(parent):
    unit = ET.SubElement(parent, "rate")
    tag(unit, "timebase", 60)
    tag(unit, "ntsc", "FALSE")


def video_format(parent):
    spec = ET.SubElement(parent, "samplecharacteristics")
    rate(spec)
    tag(spec, "width", 1920)
    tag(spec, "height", 1080)
    tag(spec, "pixelaspectratio", "square")
    tag(spec, "fielddominance", "none")


def export(folder):
    xml = ET.Element("xmeml", version="5")
    seq = ET.SubElement(xml, "sequence", id="robot-tour")
    tag(seq, "name", "Robot · court and workbench")
    length = sum(end - start for _, start, end in CUTS)
    tag(seq, "duration", length)
    rate(seq)
    video = ET.SubElement(ET.SubElement(seq, "media"), "video")
    video_format(ET.SubElement(video, "format"))
    track = ET.SubElement(video, "track")
    command = ["ffmpeg", "-y", "-v", "error", "-filter_complex_threads", "2"]
    filters = []
    sources = {}
    offset = 0
    for i, (name, start, end) in enumerate(CUTS):
        src = (folder / (name + ".mp4")).resolve()
        first = name not in sources
        if first:
            sources[name] = (len(sources), frames(src))
            command.extend(["-threads", "2", "-i", src])
        index, duration = sources[name]
        if not 0 <= start < end <= duration:
            raise ValueError(f"Invalid cut for {src}")
        filters.append(
            f"[{index}:v]trim=start_frame={start}:end_frame={end},setpts=PTS-STARTPTS[c{i}]"
        )
        clip = ET.SubElement(track, "clipitem", id=f"cut-{i}")
        tag(clip, "name", src.name)
        tag(clip, "duration", duration)
        rate(clip)
        tag(clip, "start", offset)
        offset += end - start
        tag(clip, "end", offset)
        tag(clip, "in", start)
        tag(clip, "out", end)
        ref = ET.SubElement(clip, "file", id=f"source-{name}")
        if first:
            tag(ref, "name", src.name)
            tag(ref, "pathurl", src.as_uri())
            rate(ref)
            tag(ref, "duration", duration)
            video_format(ET.SubElement(ET.SubElement(ref, "media"), "video"))
    filters.append("".join(f"[c{i}]" for i in range(len(CUTS))) +
                   f"concat=n={len(CUTS)}:v=1:a=0[out]")
    movie = folder / "robot-tour.mp4"
    subprocess.run(command + [
        "-filter_complex", ";".join(filters), "-map", "[out]", "-an",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-threads", "4",
        "-crf", "18", "-g", "120", "-color_primaries", "bt709",
        "-color_trc", "bt709", "-colorspace", "bt709", "-movflags", "+faststart", movie,
    ], check=True)
    if frames(movie) != length:
        raise RuntimeError("Tour duration does not match the edit")
    ET.indent(xml)
    ET.ElementTree(xml).write(folder / "Robot-v07.xml", encoding="utf-8", xml_declaration=True)
    print(f"{movie} · {length} frames · {length / 60:.2f} s")


if __name__ == "__main__":
    export(Path(sys.argv[1] if len(sys.argv) > 1 else "artifacts/motion/v07"))
