"""Check cue recall and embedded routines in an exported policy, entirely offline."""

import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from language import encode
from movement import fit
from network import SIZE
from phrases import ROBOTS, SKILLS
from sources import ROOT
from train import extra_data, restore


def check(directory: Path, paths):
    # The safetensors metadata is the list of intended routines. Predictions
    # below come from the ONNX file that the simulator will actually import.
    routines = restore(directory / "policy.safetensors").routines
    rows = []
    for path in paths:
        batch, expected = extra_data(path, routines)
        if len(expected) != len(routines):
            raise ValueError(f"{path} contains a routine that is missing from this checkpoint.")
        rows.extend(batch)
    session = ort.InferenceSession(str(directory / "policy.onnx"), providers=["CPUExecutionProvider"])
    tokens, mask, _ = encode([row.phrase for row in rows], cache=False)
    outputs = [item.name for item in session.get_outputs()]
    errors = []
    for i, row in enumerate(rows):
        feed = dict(
            tokens=tokens[i : i + 1].astype(np.float32),
            mask=mask[i : i + 1],
            rgb=np.zeros((1, 3, SIZE, SIZE), dtype=np.float32),
            body=np.eye(len(ROBOTS), dtype=np.float32)[[ROBOTS.index(row.robot)]],
            pose=np.array([[0.0, 0.0, 1.0, 0.0]], dtype=np.float32),
            phases=np.linspace(0.0, 1.0, 129, dtype=np.float32)[:, None],
        )
        result = dict(zip(outputs, session.run(None, feed), strict=True))
        logits = result["skill"][0]
        predicted = int(logits.argmax())
        confidence = float(1 / np.exp(logits - logits[predicted]).sum())
        target = SKILLS.index(row.skill) if row.skill in SKILLS else int(row.skill)
        if predicted != target or confidence < 0.5:
            errors.append(
                dict(
                    row=i + 1,
                    robot=row.robot,
                    expected=target,
                    predicted=predicted,
                    score=round(confidence, 3),
                )
            )
            continue
        if predicted >= len(SKILLS):
            item = routines[target - len(SKILLS)]
            program = bytes(result["programs"][0].astype("uint8")).rstrip(b"\0").decode("utf8")
            if program != item.get("plan", ""):
                raise ValueError(f"Unexpected program at example {i + 1}.")
            if "motion" in item:
                seconds, positions = fit(row.robot, item["motion"])
                n = positions.shape[1]
                np.testing.assert_allclose(result["timing"][0], [seconds, n], atol=1e-5)
                np.testing.assert_allclose(result["curves"][0, :, :n], positions, atol=1e-5)
    return dict(examples=len(rows), recalled=len(rows) - len(errors), errors=errors)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("examples", type=Path, nargs="+")
    parser.add_argument("--policy", type=Path, default=ROOT / "artifacts/tuned")
    parser.add_argument("--strict", action="store_true", help="Fail if any training cue was missed")
    args = parser.parse_args()
    report = check(args.policy, args.examples)
    print(json.dumps(report, indent=2))
    if args.strict and report["errors"]:
        raise SystemExit(1)
