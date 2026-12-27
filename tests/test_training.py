"""Offline verification of the published weights, personal training and data format."""

import base64
import copy
import csv
import hashlib
import json
import subprocess
from collections import Counter

import numpy as np
import onnxruntime as ort
import pytest
import torch
from demonstrations import align_hand, csv_hand, read
from gaits import TASKS, controls
from holdout import PROMPTS, conversation, measure, normalized
from language import HIDDEN, LENGTH
from movement import configuration, fit
from network import SIZE
from phrases import COLORS, MOTORS, ROBOTS, SKILLS, make
from safetensors.torch import save_model
from sources import MODEL, ROOT
from train import CHECKPOINT, export, extra_data, restore


def test_export_matches_released_checkpoint_and_text_encoder():
    encoder = MODEL / "model_quint8_avx2.onnx"
    assert (
        hashlib.sha256(encoder.read_bytes()).hexdigest()
        == "b941bf19f1f1283680f449fa6a7336bb5600bdcd5f84d10ddc5cd72218a0fd21"
    )
    model = restore(CHECKPOINT).eval()
    meta = json.loads((MODEL / "policy.json").read_text())
    assert meta["skills"] == SKILLS and meta["actions"] == MOTORS and meta["robots"] == ROBOTS
    assert meta["colors"] == COLORS
    session = ort.InferenceSession(str(MODEL / "policy.onnx"), providers=["CPUExecutionProvider"])
    torch.manual_seed(18)
    for body in torch.eye(4).split(1):
        inputs = dict(
            tokens=torch.randn(1, LENGTH, HIDDEN),
            mask=(torch.arange(LENGTH) < 8).float()[None],
            rgb=torch.rand(1, 3, SIZE, SIZE),
            body=body,
            pose=torch.tensor([[0.2, 0.1, 0, 1]]),
            phases=torch.linspace(0, 1, 129)[:, None],
        )
        with torch.no_grad():
            expected = model(**inputs)
        actual = session.run(None, {k: v.numpy() for k, v in inputs.items()})
        assert len(actual) == len(expected)
        for x, y in zip(actual, expected):
            np.testing.assert_allclose(x, y.numpy(), rtol=0.002, atol=0.0006)


def test_released_instruction_corpus_and_conversation_split():
    training = make()
    stats = json.loads((CHECKPOINT.parent / "training.json").read_text())
    assert len(training) == stats["train_commands"]
    assert Counter(row.skill for row in training) == stats["skills"]
    prompts = conversation()
    assert set(prompts) == set(ROBOTS)
    existing = {normalized(text) for group in PROMPTS.values() for _, text, *_ in group}
    for group in prompts.values():
        assert len(group) == 30 and sum(row[0] == "unknown" for row in group) == 5
        assert not existing.intersection(normalized(row[1]) for row in group)
    # measure also rejects duplicates after case and punctuation normalization,
    # including examples that were used to train a different robot.
    report = measure(CHECKPOINT, prompts)
    published = json.loads((ROOT / "reports/simulator/conversation.json").read_text())
    for key in ("n", "correct", "exact_by_robot"):
        assert report[key] == published[key]
    with pytest.raises(ValueError, match="Duplicate phrase"):
        measure(CHECKPOINT, {"biped": [("go", training[0].phrase.upper() + "!")]})


def test_adaptation_report_identifies_the_bundled_models():
    report = json.loads((ROOT / "reports/adaptation.json").read_text())
    assert report["base_sha256"] == hashlib.sha256((MODEL / "policy.onnx").read_bytes()).hexdigest()
    assert report["output_sha256"] == hashlib.sha256((ROOT / report["output"]).read_bytes()).hexdigest()
    assert report["training_recall"]["recalled"] == report["training"]["custom"]


def test_custom_classes_round_trip(tmp_path):
    original = restore(CHECKPOINT).eval()
    original_weights = original.semantic[-1].weight.detach().clone()
    first, routines = extra_data(ROOT / "examples/teaching.jsonl")
    assert len(first) == 9 and len(routines) == 3
    original.extend(routines)
    poses, combined = extra_data(ROOT / "examples/poses.jsonl", routines)
    original.extend(combined)
    assert len(poses) == 1 and original.has_motion
    torch.testing.assert_close(original.semantic[-1].weight[: len(SKILLS)], original_weights)
    path = tmp_path / "custom.safetensors"
    save_model(original, str(path), metadata={"routines": json.dumps(combined)})
    reloaded = restore(path)
    assert reloaded.routines == combined
    torch.testing.assert_close(reloaded.curves, original.curves)
    export(reloaded, tmp_path)
    session = ort.InferenceSession(str(tmp_path / "policy.onnx"), providers=["CPUExecutionProvider"])
    assert [item.name for item in session.get_outputs()][-3:] == ["programs", "curves", "timing"]
    assert (tmp_path / "policy.onnx").stat().st_size < 8 * 1024 * 1024


def test_demonstrations_match_the_compiled_joint_order():
    specs = json.loads((ROOT / "src/model/joints.json").read_text())
    for robot, n in [("biped", 7), ("quad", 4), ("quad", 6), ("spot", 12), ("arms", 18)]:
        joints, neutral, limits = configuration(robot, n)
        assert specs[robot + str(n)] == dict(
            joints=joints, neutral=neutral.tolist(), limits=limits.tolist()
        )
    row = json.loads((ROOT / "examples/poses.jsonl").read_text())
    duration, curve = fit("biped", row["motion"])
    assert duration == pytest.approx(3.25)
    assert curve.shape == (129, 7)
    assert curve[:, 5].min() < -2.40
    np.testing.assert_allclose(curve[-1], np.zeros(7), atol=0.004)
    bad = copy.deepcopy(row["motion"])
    bad["joints"].reverse()
    with pytest.raises(ValueError):
        fit("biped", bad)
    bad = copy.deepcopy(row["motion"])
    bad["poses"][0]["targets"][1] = 2.4
    with pytest.raises(ValueError):
        fit("biped", bad)


def test_movement_regression_matches_browser():
    if not (ROOT / "node_modules/tsx").exists():
        pytest.skip("npm ci enables cross-language parity")
    code = """
      import {readFileSync} from 'node:fs'
      import {fitMovement} from './src/model/movement.ts'
      const files=['examples/poses.jsonl','examples/editor.jsonl']
      const rows=files.flatMap(f=>readFileSync(f,'utf8').trim().split('\\n'))
      console.log(JSON.stringify(rows.map(r=>Array.from(fitMovement(JSON.parse(r).motion).trajectory))))
    """
    output = subprocess.check_output(
        ["node", "--import", "tsx", "--input-type=module", "-e", code], cwd=ROOT, text=True
    )
    rows = [
        json.loads(line)
        for f in ("poses", "editor")
        for line in (ROOT / f"examples/{f}.jsonl").read_text().splitlines()
    ]
    for item, actual in zip(rows, json.loads(output), strict=True):
        _, expected = fit(item["robot"], item["motion"])
        np.testing.assert_allclose(expected.flatten(), actual, atol=2e-6)


@pytest.mark.parametrize("robot", ["biped", "quad", "quad4"])
def test_gait_knots_reproduce_every_control(robot):
    published = json.loads((ROOT / f"public/robots/{robot}.json").read_text())
    assert published.keys() == TASKS.keys()
    for name, target in published.items():
        spec = json.loads((ROOT / f"checkpoints/gaits/{robot}-{name}.json").read_text())
        u = controls([spec["knots"]], robot, spec["ticks"], spec["coast"]).round(7)
        np.testing.assert_array_equal(u[0], target["ctrl"])


@pytest.mark.parametrize(
    "example",
    [
        {"phrase": "stop", "skill": "wave"},
        {"phrase": "please stop moving now!", "skill": "wave"},
        {"phrase": "cancel that", "skill": "wave"},
        {"phrase": "my trick", "plan": "my trick"},
        {"phrase": "a", "skill": "wave", "plan": "wave"},
        {"phrase": "my trick", "skill": "unknown action"},
        {"phrase": "hello " * 21 + "foo " * 10, "skill": "wave"},
        {"phrase": "hello", "plan": "z" * 601},
        {"phrase": "test", "motion": {"joints": []}},
    ],
)
def test_bad_examples_are_rejected(tmp_path, example):
    path = tmp_path / "bad.jsonl"
    path.write_text(json.dumps({"robot": "biped", **example}))
    with pytest.raises(ValueError):
        extra_data(path)


def test_camera_recording_reads_rgb_and_prefers_corrected_expert_label(tmp_path):
    path = tmp_path / "test.json"
    rgb = np.zeros((SIZE, SIZE, 3), np.uint8)
    rgb[0, 1] = [2, 10, 230]
    data = {
        "format": "robot-demonstration-1",
        "robot": "spot",
        "images": [base64.b64encode(rgb.tobytes()).decode()],
        "camera": {"width": SIZE, "height": SIZE, "halfSpan": 2.7, "encoding": "base64-rgb8-bottom-up"},
        "decisions": [
            dict(
                pose={"x": 0.0, "y": 0.0, "yaw": 0.0},
                labels=[{"color": "blue", "x": 1.35, "y": -1.35}],
                skill="go",
                image=0,
                executed="walk",
                expert="turnR",
                targets=["blue", None],
            )
        ],
    }
    path.write_text(json.dumps(data))
    scenes, profiles = read([path])
    assert len(scenes) == 1 and not profiles
    np.testing.assert_array_equal(scenes[0][0], rgb)
    assert scenes[0][-1] == MOTORS.index("turnR")
    np.testing.assert_allclose(scenes[0][-2], [0.5, -0.5])
    data["decisions"][0]["labels"] = []
    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="missing a target"):
        read([path])
    data["camera"]["encoding"] = "jpeg"
    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="camera"):
        read([path])


def test_arm_csv_requires_lift_transport_and_release(tmp_path):
    file = tmp_path / "tcp.csv"
    t = np.arange(100) / 20
    xyz = np.zeros((len(t), 3))
    xyz[:, 0] = np.interp(t, [1.55, 3.45], [0, 0.14])
    xyz[:, 2] = np.interp(t, [1.15, 1.55, 3.45, 4.0], [0.02, 0.16, 0.16, 0.02])
    grip = np.where((t >= 1.15) & (t < 4.0), 0.0, 0.04)
    with file.open("w") as f:
        writer = csv.writer(f)
        writer.writerow(["t", "x", "y", "z", "opening"])
        writer.writerows(np.column_stack([t, xyz, grip]))
    (demo,) = csv_hand(file)
    assert demo[:, 2].max() == pytest.approx(0.14)
    assert demo[-1, 3] == pytest.approx(1.0)
    assert not align_hand(t, xyz, np.zeros_like(grip))
    assert not align_hand(t, np.zeros_like(xyz), grip)
    with pytest.raises(ValueError, match="time-ordered"):
        align_hand(t[::-1], xyz, grip)
    with pytest.raises(ValueError, match="metre"):
        align_hand(t, xyz, grip * 1e3)
