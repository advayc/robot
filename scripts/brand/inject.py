"""Insert the engraving into pages that contain <!-- engraving --> markers."""
import html, json, sys
from pathlib import Path
data = json.load(open(".cache/brand/engraving.json"))
lines = []
for i, (row, acc) in enumerate(zip(data["rows"], data["accent"])):
    out, cur, buf = "", None, ""
    for ch, a in zip(row, acc.ljust(len(row), "0")):
        flag = a == "1" and ch != " "
        if flag != cur and buf:
            out += f"<b>{html.escape(buf)}</b>" if cur else html.escape(buf)
            buf = ""
        cur = flag; buf += ch
    if buf: out += f"<b>{html.escape(buf)}</b>" if cur else html.escape(buf)
    lines.append(f'<span style="--i:{i}">{out}</span>')
block = "\n".join(lines)
Path("public/brand/engraving.json").write_text(json.dumps(data) + "\n")
for page in sys.argv[1:]:
    p = Path(page); s = p.read_text()
    a, b = "<!-- engraving -->", "<!-- /engraving -->"
    i, j = s.index(a) + len(a), s.index(b)
    p.write_text(s[:i] + block + s[j:])
