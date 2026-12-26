"""Write the pixel face mark used for the favicon and wordmark."""
from pathlib import Path
rows = [
    "...##########...",
    "..############..",
    "..##..####..##..",
    "..##..####..##..",
    "..############..",
    "..##.######.##..",
    "..###......###..",
    "...##########...",
]
path = []
for y, row in enumerate(rows):
    x = 0
    while x < len(row):
        if row[x] == "#":
            s = x
            while x < len(row) and row[x] == "#": x += 1
            path.append(f"M{s} {y+4}h{x-s}v1h-{x-s}z")
        else:
            x += 1
d = "".join(path)
Path("scripts/brand/mark-path.txt").write_text(d)
for name, bg, fg in [("mark.svg", "#d83612", "#ffffff")]:
    Path("public/brand/" + name).write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" role="img" aria-label="Robot">'
        f'<rect width="16" height="16" rx="2.5" fill="{bg}"/>'
        f'<path d="{d}" fill="{fg}" shape-rendering="crispEdges"/></svg>\n')
print(d)
