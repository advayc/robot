"""Exercise the renderer without writing to the published drawings or previews."""

import json
import shutil
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree

import pytest

ROOT = Path(__file__).resolve().parents[1]
DIAGRAMS = ROOT / "public/media/diagrams"
CUSTOM = {"g1-basketball-carry-pass", "g1-basketball-reciprocal", "g1-basketball-triple"}


@pytest.fixture
def drawings(tmp_path):
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for name in ("learning_diagrams.py", "learning_diagrams.json"):
        shutil.copy(ROOT / "scripts" / name, scripts)
    folder = tmp_path / "public/media/diagrams"
    folder.mkdir(parents=True)
    for source in DIAGRAMS.glob("*.excalidraw"):
        shutil.copy(source, folder)
    return folder


def cli(folder, *args):
    script = folder.parents[2] / "scripts/learning_diagrams.py"
    return subprocess.run(
        [sys.executable, "-O", script, *args], cwd=folder, capture_output=True, text=True
    )


def test_rebuild_from_sources_alone(drawings):
    result = cli(drawings)
    assert result.returncode == 0, result.stderr
    sources = set(DIAGRAMS.glob("*.excalidraw"))
    previews = {path.with_suffix(".svg") for path in sources if path.stem not in CUSTOM}
    assert {path.name for path in drawings.iterdir()} == {path.name for path in sources | previews}
    for path in sources | previews:
        assert (drawings / path.name).read_bytes() == path.read_bytes(), path.name


def test_one_edited_source_changes_only_its_preview(drawings, tmp_path):
    source = drawings / "control-loop.excalidraw"
    scene = json.loads(source.read_bytes())
    scene["elements"][0].update(x=47, text="Camera <1> & robot")
    source.write_text(json.dumps(scene))
    manifest = tmp_path / "scripts/learning_diagrams.json"
    metadata = json.loads(manifest.read_bytes())
    metadata[source.stem].update(title="Input & motion", desc="Camera <1>", width=1200)
    manifest.write_text(json.dumps(metadata))
    result = cli(drawings, source.stem)
    assert result.returncode == 0, result.stderr
    assert list(drawings.glob("*.svg")) == [source.with_suffix(".svg")]
    svg = ElementTree.parse(source.with_suffix(".svg")).getroot()
    assert svg.get("width") == "1200"
    assert svg.findtext("{*}title") == "Input & motion"
    assert svg.findtext("{*}desc") == "Camera <1>"
    label = svg.find(".//{*}tspan")
    assert (label.get("x"), label.text) == ("47", "Camera <1> & robot")
    assert json.loads(source.read_bytes()) == scene


def test_custom_preview_is_protected(drawings):
    preview = drawings / "g1-basketball-triple.svg"
    preview.write_bytes(b"bespoke")
    assert cli(drawings, preview.stem).returncode != 0
    assert cli(drawings).returncode == 0
    assert preview.read_bytes() == b"bespoke"


@pytest.mark.parametrize(
    "kind, edit",
    [
        ("text", {"type": "ellipse"}),
        ("text", {"angle": 1}),
        ("text", {"fontFamily": 1}),
        ("rectangle", {"roundness": {"type": 2}}),
        ("rectangle", {"width": -1}),
        ("arrow", {"points": [[0, 0], [0, 0]]}),
        ("arrow", {"points": [[0, 0], [2000, 0]]}),
        ("arrow", {"endArrowhead": "diamond"}),
    ],
)
def test_unsupported_edit_aborts_batch_before_writing(drawings, kind, edit):
    source = drawings / "volleyball-receiver-curriculum.excalidraw"
    scene = json.loads(source.read_bytes())
    element = next(item for item in scene["elements"] if item["type"] == kind)
    element.update(edit)
    source.write_text(json.dumps(scene))
    preview = source.with_suffix(".svg")
    preview.write_bytes(b"original")
    result = cli(drawings)
    assert result.returncode != 0
    assert source.name in result.stderr and element["id"] in result.stderr
    assert list(drawings.glob("*.svg")) == [preview]
    assert preview.read_bytes() == b"original"
