"""Typeset the exact tested Python source, with token-aware visual line wrapping."""

from __future__ import annotations

import builtins
import io
import keyword
import tokenize
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .studio import BG

WIDTH, HEIGHT = 1920, 1080
INK = (18, 25, 34)
SLATE = (71, 83, 96)
MUTED = (89, 101, 115)
BLUE = (9, 102, 147)
RULE = (173, 187, 198)
DIGIT = (7, 103, 139)
KEY = (133, 48, 109)
METHOD = (50, 58, 129)
LITERAL = (139, 66, 30)
W = 2
FONT_DIR = Path("/System/Library/Fonts")
ALT_DIR = Path("/usr/share/fonts/truetype/dejavu")


@lru_cache(maxsize=96)
def font(size, weight="Regular", mono=False):
    if FONT_DIR.is_dir():
        fname = "SFNSMono.ttf" if mono else "SFNS.ttf"
        f = ImageFont.truetype(str(FONT_DIR / fname), round(W * size))
        f.set_variation_by_name(weight)
        return f
    name = "DejaVuSans" + ("Mono" if mono else "")
    if weight in ("Semibold", "Bold", "Heavy"):
        name += "-Bold"
    return ImageFont.truetype(str(ALT_DIR / (name + ".ttf")), round(W * size))


def measure(text, size, weight="Regular", mono=False):
    return font(size, weight, mono).getlength(text) / W


class Plate:
    """Use a high-resolution, transparent layer for crisp reusable text."""

    def __init__(self, width=WIDTH, height=HEIGHT):
        self.size = width, height
        self.image = Image.new("RGBA", (width * W, height * W))
        self.draw = ImageDraw.Draw(self.image)

    def label(self, x, y, text, size, weight="Regular", color=INK, anchor="ls", mono=False, halo=0):
        f = font(size, weight, mono)
        self.draw.text(
            (round(x * W), round(y * W)),
            text,
            font=f,
            anchor=anchor,
            fill=color,
            stroke_width=round(W * halo),
            stroke_fill=BG,
        )
        return f.getlength(text) / W

    def rule(self, x0, x1, y, color=RULE, width=1.5):
        self.draw.line([(x0 * W, y * W), (x1 * W, y * W)], fill=color, width=int(width * W))

    def raster(self, scale=1):
        if scale == W:
            return self.image
        return self.image.resize(tuple(s * scale for s in self.size), Image.Resampling.LANCZOS)


def highlights(src):
    rows = src.splitlines()
    palette = [[INK] * len(row) for row in rows]
    methods = {"cos", "pi", "sin", "array", "minimum", "clip", "argmax", "f", "reshape"}
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        i, first = tok.start
        j, last = tok.end
        if tok.type == tokenize.STRING and j > i:
            for line in range(i - 1, j):
                start = first if line == i - 1 else 0
                stop = last if line == j - 1 else len(rows[line])
                palette[line][start:stop] = [LITERAL] * (stop - start)
            continue
        if j != i or not 1 <= i <= len(rows):
            continue
        val = tok.string
        if tok.type == tokenize.NUMBER:
            color = DIGIT
        elif tok.type == tokenize.STRING:
            color = LITERAL
        elif tok.type == tokenize.NAME and keyword.iskeyword(val):
            color = KEY
        elif tok.type == tokenize.NAME and (val in methods or hasattr(builtins, val)):
            color = METHOD
        else:
            continue
        palette[i - 1][first:last] = [color] * (last - first)
    return palette


def wrap(src, columns):
    """Prefer Python expression boundaries. Long byte literals can flow across lines."""
    ink = highlights(src)
    lines = []
    for line, palette in zip(src.splitlines(), ink):
        fragments = []
        a = 0
        while a < len(line):
            pad = 0 if a == 0 else 2
            b = a + columns - pad
            if line.startswith("f=lambda t,x,b,g:") and columns >= 28:
                # Indent the three parts of Fetch's one-line list expression.
                ends = (line.index("20*"), line.index("+(0,"), line.index("23-"), len(line))
                b = next(k for k in ends if k > a)
                if b - a + pad <= columns:
                    fragments.append(line[a:b])
                    lines.append((pad, line[a:b], palette[a:b]))
                    a = b
                    continue
                b = a + columns - pad
            if b < len(line):

                def penalty(i):
                    if palette[i] == LITERAL and palette[i - 1] == LITERAL:
                        return b - i + 18
                    c = line[i - 1]
                    if c in ", " or line[i] == ";":
                        return b - i
                    if line[i] in "+-@*/" or c in "([{=":
                        return b - i + 4
                    if line[i] in "([":
                        return b - i + 10
                    return b - i + 26

                b = min(range(a + max(1, int(0.45 * columns)), b + 1), key=penalty)
            else:
                b = len(line)
            fragments.append(line[a:b])
            lines.append((pad, line[a:b], palette[a:b]))
            a = b
        assert "".join(fragments) == line
    return lines


def source(plate, blob, box, largest=42):
    src = blob.decode("utf8")
    compile(src, "<on-screen controller>", "exec")
    x, y, w, h = box
    # Maximise the type size while preserving the actual line breaks and bytes.
    for size in range(largest, 17, -1):
        cell = measure("0", size, mono=True)
        lines = wrap(src, int(w / cell))
        lead = round(1.19 * size)
        if (len(lines) - 1) * lead + size * 1.15 <= h:
            break
    else:
        raise ValueError("The full source must fit without cropping or ellipses")
    pad = max(0, (h - len(lines) * lead) * 0.14)
    for j, (indent, s, colors) in enumerate(lines):
        a = 0
        assert (indent + len(s)) * cell <= w + 0.01
        if indent and len(blob) > 160:
            # A neutral return arrow lives in the gutter, outside the source column.
            cy = (y + size * 0.56 + j * lead + pad) * W
            cx = (x - 20) * W
            r = cell * 0.39 * W
            gray = (145, 160, 171)
            pen = max(2, round(0.082 * size * W))
            plate.draw.line(
                [(cx - r, cy - r * 1.1), (cx - r, cy), (cx + 0.58 * r, cy)], fill=gray, width=pen
            )
            plate.draw.line(
                [(cx, cy - r * 0.6), (cx + 0.65 * r, cy), (cx, cy + r * 0.6)], fill=gray, width=pen
            )
        while a < len(s):
            b = a + 1
            while b < len(s) and colors[b] == colors[a]:
                b += 1
            plate.label(
                x + cell * (indent + a),
                y + size * 0.88 + j * lead + pad,
                s[a:b],
                size,
                "Regular",
                colors[a],
                mono=True,
            )
            a = b
    return size, len(lines)


SPORT = {
    "basketball": "Basketball",
    "setshot": "Two-hand set shot",
    "baseball": "Baseball",
    "badminton": "Badminton",
    "soccer": "Soccer",
    "dodgeball": "Dodgeball",
    "tabletennis": "Table tennis",
    "volleyball": "Volleyball",
    "fetch": "Pick and place",
    "hand": "Fingertip reach",
    "hammer": "Hammer",
}
MODELS = {"fetch": "Fetch", "hand": "Shadow Hand", "hammer": "Adroit Hand"}


def cover(name, blob, code_width, speed, scale=1):
    p = Plate()
    a = 62
    face = MODELS.get(name, "Unitree G1")
    width = p.label(a - 2, 104, face, 72, "Semibold")
    explain = f"{len(blob):,} bytes of Python"
    size = min(54, int((code_width - width - 35) / measure(explain, 52, "Semibold") * 52))
    assert size >= 40, (name, size)
    p.label(a + width + 34, 103, explain, size, "Semibold", BLUE)
    p.rule(a, a + code_width, 142)
    source(p, blob, (a, 175, code_width - 4, 768), 47 if name == "fetch" else 42)
    w = p.label(a, 1022, SPORT[name], 35, "Semibold")
    p.label(a + w + 20, 1022, "·   MuJoCo simulation", 33, "Regular", SLATE)
    p.label(a + code_width, 1022, speed, 32, "Medium", SLATE, anchor="rs")
    return p.raster(scale)


def white(scale=1):
    return Image.new("RGB", (WIDTH * scale, HEIGHT * scale), BG)
