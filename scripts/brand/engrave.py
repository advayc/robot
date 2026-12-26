"""Convert the biped render into a two-tone ASCII engraving (rows + accent mask)."""
import json, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

src = Path(sys.argv[1] if len(sys.argv) > 1 else ".cache/brand")
cols = int(sys.argv[2]) if len(sys.argv) > 2 else 62
color = Image.open(src / "color.png").convert("RGB")
mask = np.asarray(Image.open(src / "mask.png").convert("L"), float) / 255
rgb = np.asarray(color, float) / 255
lum = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
fg = lum < 0.985
ys, xs = np.where(fg)
pad = 6
y0, y1, x0, x1 = ys.min() - pad, ys.max() + pad, xs.min() - pad, xs.max() + pad
lum, mask, fg = lum[y0:y1, x0:x1], mask[y0:y1, x0:x1], fg[y0:y1, x0:x1]
# Local contrast so part boundaries survive the downsample.
img = Image.fromarray((lum * 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(4, 140, 2))
lum = np.asarray(img, float) / 255
h, w = lum.shape
cw = w / cols
ch = cw * 1.9
rows = int(h / ch)
ramp = " .:-=+*xX#%@"
# Equalize foreground tones so blue, red and yellow parts read as distinct values.
vals = np.sort((1 - lum)[fg])
def tone(ink):
    return np.searchsorted(vals, ink) / len(vals)
out, acc = [], []
for r in range(rows):
    line, a = "", ""
    for c in range(cols):
        ya, yb, xa, xb = int(r * ch), int((r + 1) * ch), int(c * cw), int((c + 1) * cw)
        cov = fg[ya:yb, xa:xb].mean()
        if cov < 0.18:
            line += " "; a += "0"; continue
        ink = 1 - lum[ya:yb, xa:xb][fg[ya:yb, xa:xb]].mean()
        ink = 0.12 + 0.86 * tone(ink) ** 1.15
        accent = mask[ya:yb, xa:xb].mean() > 0.5
        if accent:
            ink = 0.45 + 0.55 * ink  # Yellow parts are bright; give the accent enough ink to read.
        line += ramp[1 + round(ink * (len(ramp) - 2))]
        a += "1" if accent else "0"
    out.append(line.rstrip()); acc.append(a[: len(line.rstrip())])
while out and not out[-1].strip(): out.pop(); acc.pop()
json.dump({"rows": out, "accent": acc}, open(src / "engraving.json", "w"))
print("\n".join(out))
