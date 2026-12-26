"""Generate editable Excalidraw scenes and matching accessible SVG previews.

Both outputs are derived from the same element geometry; no rasterized diagram
is embedded. Open a .excalidraw file in the Excalidraw editor to move, rewrite,
or re-export any element. Run this script to reproduce the checked-in originals.
"""
from __future__ import annotations

import html
import json
import math
from pathlib import Path
from typing import Sequence

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "media" / "diagrams"
CANVAS = "#fdfdfc"
INK = "#1c232a"
MUTED = "#52606c"
LINE = "#c8d0d6"
CARD = "#f3f5f6"
ACCENT = "#b42e10"
ACCENT_BG = "#fff2ec"
GREEN = "#17644a"
GREEN_BG = "#eaf7f1"
BLUE = "#315b85"
BLUE_BG = "#ebf3fa"


class Scene:
    def __init__(self, title: str, desc: str, width: int = 1080, height: int = 640):
        self.title = title
        self.desc = desc
        self.width = width
        self.height = height
        self.elements: list[dict] = []

    def item(self, kind: str, x: float, y: float, w: float, h: float, **kwargs) -> dict:
        n = len(self.elements) + 1
        el = dict(
            id=f"robot-{n:03}", type=kind, x=x, y=y, width=w, height=h,
            angle=0, strokeColor=INK, backgroundColor="transparent",
            fillStyle="solid", strokeWidth=2, strokeStyle="solid", roughness=0,
            opacity=100, groupIds=[], frameId=None, index="a"+"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"[n],
            roundness=None, seed=10001+n, version=1, versionNonce=20001+n,
            isDeleted=False, boundElements=[], updated=0, link=None, locked=False,
        )
        el.update(kwargs)
        self.elements.append(el)
        return el

    def text(self, x, y, width, label, size=20, color=INK, align="left", group=None):
        rows = label.splitlines()
        self.item("text", x, y, width, len(rows)*size*1.26,
                  strokeColor=color, strokeWidth=1, fontSize=size, fontFamily=2,
                  text=label, originalText=label, rawText=label,
                  textAlign=align, verticalAlign="top", lineHeight=1.26,
                  containerId=None, autoResize=False, groupIds=[group] if group else [])

    def rect(self, x, y, w, h, fill=CARD, stroke=LINE, group=None, dash=False):
        self.item("rectangle", x, y, w, h, strokeColor=stroke, backgroundColor=fill,
                  strokeWidth=2, strokeStyle="dashed" if dash else "solid",
                  roundness={"type": 3, "value": 12}, groupIds=[group] if group else [])

    def box(self, x, y, w, h, title, body, fill=CARD, stroke=LINE, text_color=INK):
        group = f"card-{len(self.elements)+1}"
        self.rect(x, y, w, h, fill, stroke, group)
        self.text(x+15, y+16, w-30, title, 23, text_color, group=group)
        self.text(x+15, y+50, w-30, body, 19, MUTED, group=group)

    def arrow(self, coords: Sequence[tuple[float, float]], color=MUTED, dashed=False):
        x, y = coords[0]
        pts = [[a-x, b-y] for a, b in coords]
        self.item(
            "arrow", x, y, max(a for a, _ in pts)-min(a for a, _ in pts),
            max(b for _, b in pts)-min(b for _, b in pts),
            points=pts, lastCommittedPoint=None, startBinding=None, endBinding=None,
            startArrowhead=None, endArrowhead="arrow", elbowed=False, strokeColor=color,
            strokeWidth=2.5, strokeStyle="dashed" if dashed else "solid",
            backgroundColor="transparent",
        )

    def as_file(self):
        return dict(
            type="excalidraw", version=2, source="https://excalidraw.com",
            elements=self.elements,
            appState={"viewBackgroundColor": CANVAS, "gridSize": None}, files={},
        )

    def check(self):
        ids = [e["id"] for e in self.elements]
        assert len(ids) == len(set(ids))
        for e in self.elements:
            assert e["type"] in ("text", "rectangle", "arrow")
            if e["type"] == "arrow":
                points = [(e["x"]+x, e["y"]+y) for x, y in e["points"]]
                assert all(0 <= x <= self.width and 0 <= y <= self.height for x, y in points)
                assert len(points) >= 2 and points[-1] != points[-2]
            else:
                assert 0 <= e["x"] < e["x"] + e["width"] <= self.width
                assert 0 <= e["y"] < e["y"] + e["height"] <= self.height

    def save(self, stem):
        self.check()
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"{stem}.excalidraw").write_text(
            json.dumps(self.as_file(), ensure_ascii=False, indent=2)+"\n"
        )
        (OUT / f"{stem}.svg").write_text(self.svg())

    def svg(self):
        esc = html.escape
        body = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.width}" height="{self.height}" '
                f'viewBox="0 0 {self.width} {self.height}" role="img" aria-labelledby="title desc">',
                f'<title id="title">{esc(self.title)}</title>',
                f'<desc id="desc">{esc(self.desc)}</desc>',
                f'<rect width="{self.width}" height="{self.height}" fill="{CANVAS}"/>']
        for e in self.elements:
            x, y, w, h = (e[k] for k in ("x", "y", "width", "height"))
            color = e["strokeColor"]
            dash = ' stroke-dasharray="7 6"' if e["strokeStyle"] == "dashed" else ""
            if e["type"] == "rectangle":
                r = e["roundness"]["value"]
                body.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" '
                            f'fill="{e["backgroundColor"]}" stroke="{color}" stroke-width="{e["strokeWidth"]}"{dash}/>')
            elif e["type"] == "text":
                size = e["fontSize"]
                anchor = {"left": "start", "center": "middle", "right": "end"}[e["textAlign"]]
                xpos = x + (w/2 if anchor == "middle" else w if anchor == "end" else 0)
                body.append(f'<text x="{xpos}" y="{y+size*.90}" fill="{color}" font-family="Helvetica, Arial, sans-serif" '
                            f'font-size="{size}" text-anchor="{anchor}">')
                for i, row in enumerate(e["text"].splitlines()):
                    dy = 0 if i == 0 else size*e["lineHeight"]
                    body.append(f'<tspan x="{xpos}" dy="{dy}">{esc(row)}</tspan>')
                body.append("</text>")
            else:
                points = [(x+px, y+py) for px, py in e["points"]]
                poly = " ".join(f"{px},{py}" for px, py in points)
                body.append(f'<polyline points="{poly}" fill="none" stroke="{color}" '
                            f'stroke-width="{e["strokeWidth"]}" stroke-linejoin="round" stroke-linecap="round"{dash}/>')
                if e["endArrowhead"]:
                    a, b = points[-2], points[-1]
                    theta = math.atan2(b[1]-a[1], b[0]-a[0])
                    left = (b[0]-10*math.cos(theta-.5), b[1]-10*math.sin(theta-.5))
                    right = (b[0]-10*math.cos(theta+.5), b[1]-10*math.sin(theta+.5))
                    body.append(f'<path d="M{left[0]:.2f} {left[1]:.2f} L{b[0]} {b[1]} '
                                f'L{right[0]:.2f} {right[1]:.2f}" fill="none" stroke="{color}" '
                                f'stroke-width="{e["strokeWidth"]}" stroke-linejoin="round" stroke-linecap="round"/>')
        return "\n".join([*body, "</svg>", ""])


def control_scene():
    s = Scene("Control loop: language to motion", "An instruction and RGB image feed the VLA and guarded planner, then select the default gait or opt-in ONNX PPO controller. Both provide joint targets to MuJoCo WebAssembly physics; observations and live joint feedback close the loop.")
    s.text(40, 22, 1000, "01 /  LANGUAGE TO MOTION", 24, ACCENT)
    s.box(45, 76, 274, 115, "1. Input", "Natural language\n96 × 96 RGB camera", CARD)
    s.box(397, 76, 270, 115, "2. VLA + planner", "Skill and target\nRoute / boundary checks", CARD)
    s.box(745, 76, 290, 115, "3. Choose controller", "Compatible robot, skill\nand starting envelope", CARD)
    s.arrow([(319, 134), (397, 134)])
    s.arrow([(667, 134), (745, 134)])
    s.arrow([(890, 191), (890, 233), (264, 233), (264, 282)])
    s.arrow([(890, 233), (816, 233), (816, 282)], color=ACCENT)
    s.text(335, 242, 320, "Qualified and explicitly enabled?", 18, MUTED, "center")
    s.box(104, 282, 320, 114, "Default: gait / IK", "Existing fitted movements\nand inverse kinematics", BLUE_BG, "#9eb6cf", BLUE)
    s.box(656, 282, 320, 114, "Opt-in: ONNX PPO", "Live state → continuous\nbounded joint targets", ACCENT_BG, "#ddad9d", ACCENT)
    s.arrow([(264, 396), (264, 444), (474, 444), (474, 477)])
    s.arrow([(816, 396), (816, 444), (606, 444), (606, 477)], color=ACCENT)
    s.box(363, 477, 354, 114, "4. MuJoCo physics", "WASM: motors, contacts, gravity\nActual simulated motion", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(363, 537), (24, 537), (24, 164), (45, 164)], color=BLUE, dashed=True)
    s.arrow([(717, 537), (1048, 537), (1048, 348), (976, 348)], color=ACCENT, dashed=True)
    s.text(45, 550, 280, "Next camera frame", 18, BLUE)
    s.text(752, 550, 280, "Live joint and base state", 18, ACCENT)
    s.save("control-loop")


def compute_scene():
    s = Scene("Colab training and local deployment", "Public robot XML defines simulation. PyTorch PPO trains on explicitly selected CUDA or CPU, with CPU MuJoCo or optional GPU-batched Warp physics. Checkpoint and export, validate the exact ONNX on held-out simulation, then import the matching manifest into the browser worker for WebGPU with WASM fallback. Browser MuJoCo physics remains WASM.")
    s.text(40, 22, 1000, "02 /  TRAIN, QUALIFY, DEPLOY", 24, ACCENT)
    s.rect(27, 65, 1026, 248, "#f6f8f8", LINE)
    s.text(44, 78, 970, "COLAB  /  EXPLICIT GPU RUNTIME SELECTION", 18, GREEN)
    s.box(46, 119, 291, 128, "A. Simulation worlds", "MuJoCo C: CPU\nWarp: CUDA GPU batch\n(opt-in)", GREEN_BG, "#a5cbbb", GREEN)
    s.box(394, 119, 291, 128, "B. PyTorch PPO", "CUDA optimizer if selected\nState and reward updates", GREEN_BG, "#a5cbbb", GREEN)
    s.box(742, 119, 291, 128, "C. Checkpoint + export", "Resume from weights\nONNX + robot manifest", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(337, 183), (394, 183)], color=GREEN)
    s.arrow([(685, 183), (742, 183)], color=GREEN)
    s.arrow([(539, 247), (539, 278), (192, 278), (192, 247)], color=GREEN, dashed=True)
    s.text(290, 281, 300, "Next actuator targets", 17, GREEN)
    s.box(335, 344, 410, 104, "D. Held-out qualification", "Exact ONNX simulation trials\n+ supported skill report", ACCENT_BG, "#ddad9d", ACCENT)
    s.arrow([(887, 247), (887, 330), (540, 330), (540, 344)], color=ACCENT)
    s.text(43, 326, 280, "MODEL + PHYSICS BOUND BY HASH", 16, MUTED)
    s.rect(27, 471, 1026, 151, "#f6f8f8", LINE)
    s.text(43, 478, 985, "BROWSER  /  LOCAL INFERENCE, NOT CUDA", 18, BLUE)
    s.box(46, 508, 291, 106, "E. Import pair", "ONNX and matching JSON\nValidate compatibility", BLUE_BG, "#9eb6cf", BLUE)
    s.box(394, 508, 291, 106, "F. Inference worker", "WebGPU if available\nWASM fallback", BLUE_BG, "#9eb6cf", BLUE)
    s.box(742, 508, 291, 106, "G. MuJoCo WASM", "Bounded joint controls\nSimulate and observe", BLUE_BG, "#9eb6cf", BLUE)
    s.arrow([(540, 448), (540, 461), (18, 461), (18, 560), (46, 560)], color=ACCENT)
    s.arrow([(337, 561), (394, 561)], color=BLUE)
    s.arrow([(685, 561), (742, 561)], color=BLUE)
    s.save("training-pipeline")


if __name__ == "__main__":
    control_scene()
    compute_scene()
