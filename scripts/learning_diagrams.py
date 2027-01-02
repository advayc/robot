"""Render accessible SVGs from the editable Excalidraw learning diagrams.

Edit public/media/diagrams/<stem>.excalidraw for geometry and labels. Use
unrotated text, rectangles and straight or segmented arrows. The manifest
scripts/learning_diagrams.json lists the managed stems, canvas sizes and
accessible text.
"""

from __future__ import annotations

import argparse
import json
import math
import re
from html import escape
from pathlib import Path

MANIFEST = Path(__file__).resolve().with_suffix(".json")
DIAGRAMS = MANIFEST.parents[1] / "public" / "media" / "diagrams"
DATA_ERRORS = (AttributeError, KeyError, TypeError, ValueError, OverflowError)


def number(value, field: str, *, positive=False):
    if type(value) not in (int, float) or not math.isfinite(value) or (positive and value <= 0):
        raise ValueError(f"invalid {field}: {value!r}")
    return value


def color(value: str) -> str:
    if value != "transparent" and not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError(f"unsupported color {value!r}")
    return value


def require_options(element: dict, **options) -> None:
    for key, allowed in options.items():
        if element.get(key) not in allowed:
            raise ValueError(f"unsupported {key}={element.get(key)!r}")


def render_element(e: dict, width: int, height: int) -> str:
    kind = e["type"]
    if kind not in ("text", "rectangle", "arrow"):
        raise ValueError(f"unsupported element type {kind!r}")
    require_options(
        e,
        angle=(0,),
        roughness=(0,),
        opacity=(100,),
        fillStyle=("solid",),
        strokeStyle=("solid", "dashed"),
        frameId=(None,),
    )
    x, y = number(e["x"], "x"), number(e["y"], "y")
    stroke = color(e["strokeColor"])
    dash = ' stroke-dasharray="7 6"' if e["strokeStyle"] == "dashed" else ""
    if kind == "arrow":
        require_options(
            e,
            startArrowhead=(None,),
            endArrowhead=(None, "arrow"),
            roundness=(None,),
            elbowed=(None, False),
        )
        points = [(x + number(px, "point x"), y + number(py, "point y")) for px, py in e["points"]]
        if len(points) < 2 or points[-1] == points[-2]:
            raise ValueError("arrow needs at least two points and a nonzero final segment")
        if not all(0 <= px <= width and 0 <= py <= height for px, py in points):
            raise ValueError("arrow outside canvas")
        weight = number(e["strokeWidth"], "strokeWidth", positive=True)
        style = f'fill="none" stroke="{stroke}" stroke-width="{weight}" stroke-linejoin="round" stroke-linecap="round"'
        poly = " ".join(f"{px},{py}" for px, py in points)
        line = f'<polyline points="{poly}" {style}{dash}/>'
        if not e.get("endArrowhead"):
            return line
        (ax, ay), (bx, by) = points[-2:]
        theta = math.atan2(by - ay, bx - ax)
        left = (bx - 10 * math.cos(theta - 0.5), by - 10 * math.sin(theta - 0.5))
        right = (bx - 10 * math.cos(theta + 0.5), by - 10 * math.sin(theta + 0.5))
        path = f"M{left[0]:.2f} {left[1]:.2f} L{bx} {by} L{right[0]:.2f} {right[1]:.2f}"
        return f'{line}\n<path d="{path}" {style}/>'

    w, h = number(e["width"], "width", positive=True), number(e["height"], "height", positive=True)
    if x < 0 or y < 0 or x + w > width or y + h > height:
        raise ValueError(f"{kind} outside canvas")
    if kind == "rectangle":
        corner = e["roundness"]
        radius = 0
        if corner is not None:
            require_options(corner, type=(3,))
            radius = number(corner["value"], "corner radius", positive=True)
        weight = number(e["strokeWidth"], "strokeWidth", positive=True)
        fill = color(e["backgroundColor"])
        return (
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="{weight}"{dash}/>'
        )

    require_options(
        e,
        fontFamily=(2,),
        verticalAlign=("top",),
        containerId=(None,),
        textAlign=("left", "center", "right"),
    )
    size = number(e["fontSize"], "fontSize", positive=True)
    spacing = size * number(e["lineHeight"], "lineHeight", positive=True)
    anchor = {"left": "start", "center": "middle", "right": "end"}[e["textAlign"]]
    xpos = x + (w / 2 if anchor == "middle" else w if anchor == "end" else 0)
    lines = [
        f'<text x="{xpos}" y="{y + size * 0.90}" fill="{stroke}" font-family="Helvetica, Arial, sans-serif" '
        f'font-size="{size}" text-anchor="{anchor}">'
    ]
    for i, row in enumerate(e["text"].splitlines()):
        lines.append(f'<tspan x="{xpos}" dy="{spacing if i else 0}">{escape(row)}</tspan>')
    return "\n".join([*lines, "</text>"])


def render(scene: dict, metadata: dict) -> str:
    if scene["type"] != "excalidraw" or scene["version"] != 2 or not isinstance(scene["elements"], list):
        raise ValueError("expected an Excalidraw v2 scene")
    width = number(metadata["width"], "canvas width", positive=True)
    height = number(metadata["height"], "canvas height", positive=True)
    title, desc = metadata["title"], metadata["desc"]
    if not title.strip() or not desc.strip():
        raise ValueError("missing accessible title or description")
    canvas = color(scene["appState"]["viewBackgroundColor"])
    body = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}" role="img" aria-labelledby="title desc">',
        f'<title id="title">{escape(title)}</title>',
        f'<desc id="desc">{escape(desc)}</desc>',
        f'<rect width="{width}" height="{height}" fill="{canvas}"/>',
    ]
    ids = set()
    for index, element in enumerate(scene["elements"]):
        if element.get("isDeleted"):
            continue
        identifier = element.get("id")
        if not identifier or identifier in ids:
            raise ValueError(f"element {index} has missing or duplicate id {identifier!r}")
        ids.add(identifier)
        try:
            body.append(render_element(element, width, height))
        except DATA_ERRORS as error:
            raise ValueError(f"element {identifier}: {error}") from error
    if not ids:
        raise ValueError("no visible elements")
    return "\n".join([*body, "</svg>", ""])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "stem", nargs="?", help="diagram name without extension, e.g. control-loop (default: all)"
    )
    stem = parser.parse_args().stem
    path = MANIFEST
    try:
        manifest = json.loads(path.read_bytes())
        if not isinstance(manifest, dict) or not manifest:
            raise ValueError("expected a nonempty mapping of diagram stems to metadata")
        if stem is not None and stem not in manifest:
            raise ValueError(f"unknown diagram {stem!r}, use a listed stem without its extension")
        # Validate the entire selection before touching any preview. Other diagrams
        # in this directory have custom SVGs and are deliberately absent from the manifest.
        outputs = {}
        for name in [stem] if stem is not None else manifest:
            if not re.fullmatch(r"[a-z0-9-]+", name):
                raise ValueError(f"invalid diagram stem {name!r}")
            path = DIAGRAMS / f"{name}.excalidraw"
            scene = json.loads(path.read_bytes())
            outputs[path.with_suffix(".svg")] = render(scene, manifest[name]).encode("utf-8")
        for path, data in outputs.items():
            path.write_bytes(data)
    except DATA_ERRORS + (OSError,) as error:
        parser.error(f"{path.name}: {error}")


if __name__ == "__main__":
    main()
