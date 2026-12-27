"""Train, adapt, export and evaluate the shared simulation policy."""

from __future__ import annotations

import argparse
import copy
import json
import random
import re
import time
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from language import HIDDEN, LENGTH, encode
from network import PALETTE, SIZE, Policy, behaviour, camera_batch
from phrases import COLORS, MOTORS, ORDERS, REFS, ROBOTS, SKILLS, STRIDE, Example, make, refs
from safetensors import safe_open
from safetensors.torch import load_model, save_model
from sources import MODEL, ROOT, arm_examples, require_replay
from torch.nn import functional as F

torch.set_num_threads(4)
SEED = 411
CHECKPOINT = ROOT / "checkpoints/policy.safetensors"


def text_batch(data):
    tokens, masks, labels = encode([d.phrase for d in data])
    body = F.one_hot(torch.tensor([ROBOTS.index(d.robot) for d in data]), 4).float()
    skill = torch.tensor([SKILLS.index(d.skill) if d.skill in SKILLS else int(d.skill) for d in data])
    order = torch.tensor(
        [
            0
            if not d.goal
            else 1
            if re.search(r"\b(closer|nearer)\b", d.phrase)
            else 2
            if re.search(r"\b(farther|further|more distant)\b", d.phrase)
            else 0
            for d in data
        ]
    )
    return torch.from_numpy(tokens), torch.from_numpy(masks), body, skill, torch.from_numpy(labels), order


def train_text(model, data, epochs=16, extra=None):
    t, m, b, s, w, o = text_batch(data)
    params = (
        list(model.semantic.parameters())
        + list(model.words.parameters())
        + list(model.comparison.parameters())
    )
    if extra:
        # New cues need a fresh class boundary. Keep smaller updates in the
        # shared representation so short base cues survive a few-shot lesson.
        opt = torch.optim.AdamW(
            [
                {"params": model.semantic[-1].parameters(), "lr": 0.0008},
                {"params": model.semantic[:-1].parameters()},
                {"params": model.words.parameters()},
                {"params": model.comparison.parameters()},
            ],
            lr=0.00008,
        )
    else:
        opt = torch.optim.AdamW(params, lr=0.0025)
    schedule = None if extra else torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.00015)
    weights = torch.tensor([0.14] + [1.0] * len(REFS))
    custom = None
    if extra:
        custom = text_batch(extra)
    for i in range(epochs):
        losses = []
        for rows in torch.randperm(len(t)).split(96):
            batch = [x[rows] for x in (t, m, b, s, w, o)]
            if custom is not None:
                ids = torch.randint(len(extra), (min(24, 6 * len(extra)),))
                batch = [torch.cat((a, c[ids])) for a, c in zip(batch, custom)]
            x, mask, body, skill, tags, order = batch
            logits, words, _, _, comparison = model.language(x.float(), mask, body)
            cls = F.cross_entropy(logits, skill)
            token = F.cross_entropy(words[mask.bool()], tags[mask.bool()], weight=weights)
            opt.zero_grad()
            loss = cls + token + F.cross_entropy(comparison, order)
            loss.backward()
            opt.step()
            losses.append(loss.item())
        if schedule:
            schedule.step()
        if (i + 1) % 4 == 0:
            print("language", i + 1, round(float(np.mean(losses)), 5), flush=True)
    return float(np.mean(losses))


def train_heads(model):
    demos = arm_examples()
    # Last two demonstrations are never used for optimization.
    train = torch.from_numpy(np.concatenate(demos[:-2]))
    test = torch.from_numpy(np.concatenate(demos[-2:]))
    opt = torch.optim.AdamW(
        [
            {"params": model.actor.parameters(), "lr": 0.006},
            {"params": model.vision.parameters(), "lr": 0.006},
            {"params": model.arm.parameters(), "lr": 0.004},
        ]
    )
    stats = {}
    for i in range(2400):
        motion, labels = behaviour(768)
        camera, cls = camera_batch(1024)
        phase, grip, height, travel = train[torch.randint(len(train), (256,))].T
        motor = F.cross_entropy(model.action(*motion), labels)
        vision = F.cross_entropy(model.vision(camera).squeeze().T, cls)
        plan = model.hand(phase[:, None])
        arm = (
            F.binary_cross_entropy(plan[:, 0], grip)
            + F.smooth_l1_loss(plan[:, 1] * 10, height * 10)
            + F.mse_loss(plan[:, 2], travel)
        )
        opt.zero_grad()
        (motor + vision + arm).backward()
        opt.step()
        if (i + 1) % 400 == 0:
            print("control", i + 1, *(round(x.item(), 4) for x in (motor, vision, arm)), flush=True)
    with torch.no_grad():
        expected = test[:, 1:]
        pred = model.hand(test[:, 0:1])
        stats["hand"] = {
            "train_frames": len(train),
            "test_frames": len(test),
            "test_episodes": [8, 9],
            "gripper_state_accuracy": float(
                ((pred[:, 0] > 0.5) == (expected[:, 0] > 0.5)).float().mean()
            ),
            "height_mae_mm": float((pred[:, 1] - expected[:, 1]).abs().mean() * 1000),
            "transfer_fraction_mae": float((pred[:, 2] - expected[:, 2]).abs().mean()),
        }
    return stats


def render(batch, rng, noise=0.018):
    """Randomized, non-overlapping overhead targets, independently permuted every episode."""
    coords = np.array(
        [[-0.62, -0.44], [0.0, -0.48], [0.62, -0.54], [-0.61, 0.45], [0.0, 0.50], [0.63, 0.52]],
        np.float32,
    )
    points = np.stack([rng.permutation(coords) for _ in range(batch)]) + rng.uniform(
        -0.12, 0.12, (batch, 6, 2)
    )
    rgb = rng.uniform(0.5, 0.98, (batch, 1, 1, 1)) + rng.normal(0, 0.012, (batch, SIZE, SIZE, 3))
    palette = np.array([list(bytes.fromhex(c)) for c in PALETTE]) / 255
    for i in range(batch):
        for k, (x, y) in enumerate(points[i]):
            r = rng.uniform(0.06, 0.135)
            u, v = np.meshgrid(
                *[
                    np.arange(
                        max(0, int((a + 1 - r) * SIZE / 2)), min(SIZE, int((a + 1 + r) * SIZE / 2) + 1)
                    )
                    for a in [x, y]
                ]
            )
            ex, ey = (u + 0.5) * 2 / SIZE - 1 - x, (v + 0.5) * 2 / SIZE - 1 - y
            mask = ex**2 + ey**2 < r * r if rng.random() < 0.5 else np.maximum(abs(ex), abs(ey)) < r
            color = palette[k] * rng.uniform(0.69, 1.14) + rng.normal(0, noise, (mask.sum(), 3))
            rgb[i, v[mask], u[mask]] = color
    return torch.tensor(rgb.clip(0, 1).transpose(0, 3, 1, 2), dtype=torch.float32), torch.tensor(
        points, dtype=torch.float32
    )


def align(model, data):
    """Fit motor decisions on rendered observations and text after unimodal pre-training."""
    subset = [
        d
        for d in data
        if d.skill in ["go", "face", "between"]
        and d.source in COLORS
        and d.robot != "arms"
        and (d.skill == "between" or not d.goal)
    ]
    t, m, b, s, _, _ = text_batch(subset)
    model.eval()
    opt = torch.optim.AdamW(
        [
            {"params": model.actor.parameters(), "lr": 0.0004},
            {"params": model.vision.parameters(), "lr": 0.00005},
        ]
    )
    teacher_net = copy.deepcopy(model).requires_grad_(False)
    rng = np.random.default_rng(773)
    for step in range(100):
        rows = rng.integers(len(subset), size=12)
        rgb, truth = render(len(rows), rng)
        body = b[rows]
        images, area, _ = model.see(rgb)
        with torch.no_grad():
            _, _, slots, _, _ = model.language(t[rows].float(), m[rows], body)
            correct = torch.stack([truth[i, COLORS.index(subset[j].source)] for i, j in enumerate(rows)])
            for i, j in enumerate(rows):
                if subset[j].skill == "between":
                    correct[i] = (correct[i] + truth[i, COLORS.index(subset[j].goal)]) / 2
            pose = torch.rand(len(rows), 4) * 1.4 - 0.7
            pose[:, 2:] = F.normalize(pose[:, 2:], dim=1)
            face = (s[rows] == SKILLS.index("face")).float()
            teacher = teacher_net.action(correct, pose, body, face).softmax(1)
        goals, _ = model.ground(images, area, slots, pose, body)
        target = torch.where((s[rows] == SKILLS.index("between"))[:, None], goals.mean(1), goals[:, 0])
        # Distill the same controller across clean and noisy visual observations.
        policy = model.action(target, pose, body, face)
        loss = F.cross_entropy(policy, teacher) + 50 * (images - truth).square().mean()
        opt.zero_grad()
        loss.backward()
        opt.step()
    model.train()


def calibrate(model):
    # Revisit the full steering distribution. Render alignment alone undersamples
    # small bearings and close-range stop decisions at the end of a route.
    opt = torch.optim.AdamW(model.actor.parameters(), lr=0.0025, weight_decay=0.0005)
    steps = 2600
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, steps, eta_min=0.00012)
    for i in range(steps):
        states, labels = behaviour(1024)
        loss = F.cross_entropy(model.action(*states), labels)
        opt.zero_grad()
        loss.backward()
        opt.step()
        schedule.step()
        if (i + 1) % 650 == 0:
            print("calibrate", i + 1, round(loss.item(), 5), flush=True)


def export(model, dest):
    dest.mkdir(exist_ok=True, parents=True)
    model.eval()
    inputs = (
        torch.randn(1, LENGTH, HIDDEN),
        torch.ones(1, LENGTH),
        torch.rand(1, 3, SIZE, SIZE),
        torch.tensor([[1.0, 0, 0, 0]]),
        torch.tensor([[0.0, 0, 1.0, 0]]),
        torch.linspace(0, 1, 129)[:, None],
    )
    names = ["tokens", "mask", "rgb", "body", "pose", "phases"]
    outputs = ["skill", "slots", "centers", "area", "refs", "goals", "motor", "features", "hand", "order"]
    if model.routines:
        outputs.append("programs")
        if model.has_motion:
            outputs.extend(["curves", "timing"])
    # Fixed batch size lets the same graph run on mobile WASM without dynamic shape operators.
    torch.onnx.export(
        model,
        inputs,
        str(dest / "policy.onnx"),
        input_names=names,
        output_names=outputs,
        dynamo=False,
        opset_version=17,
    )
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(dest / "policy.onnx"), options, providers=["CPUExecutionProvider"])
    out = session.run(None, dict(zip(names, [x.numpy() for x in inputs])))
    with torch.no_grad():
        for name, a, c in zip(outputs, out, model(*inputs)):
            np.testing.assert_allclose(a, c.numpy(), rtol=0.002, atol=0.0006, err_msg=name)
    spec = {
        "schema": 2,
        "orders": ORDERS,
        "robots": ROBOTS,
        "skills": SKILLS,
        "colors": COLORS,
        "refs": REFS,
        "palette": PALETTE,
        "actions": MOTORS,
        "strides": STRIDE,
        "imageSize": SIZE,
        "length": LENGTH,
        "features": HIDDEN,
        "phases": 129,
    }
    (dest / "policy.json").write_text(json.dumps(spec, indent=2) + "\n")


def restore(path):
    with safe_open(str(path), framework="pt") as f:
        routines = json.loads((f.metadata() or {}).get("routines", "[]"))
    model = Policy()
    model.extend(routines)
    load_model(model, str(path))
    return model


STOP_CUE = re.compile(
    r"(?:please )?(?:stop(?: moving| walking| there| the robot| everything)?|halt|freeze|abort|"
    r"cancel(?: that| it| the (?:command|routine))?|never ?mind|stay still|hold still|do nothing|"
    r"do not move|don['’]t move|don['’]t do anything|no more)(?: right now| now)?(?: please)?[.!?]*"
)


def extra_data(file: Path, existing=None):
    routines = list(existing or [])
    rows = []
    for i, line in enumerate(file.read_text().splitlines(), 1):
        if not line.strip():
            continue
        x = json.loads(line)
        phrase = x["phrase"].strip().lower()
        if (
            not phrase
            or len(phrase) > 130
            or x.get("robot") not in ROBOTS
            or sum(k in x for k in ("skill", "plan", "motion")) != 1
            or STOP_CUE.fullmatch(phrase)
        ):
            raise ValueError(f"Invalid training example at line {i}")
        a, b = refs(phrase)
        if "plan" in x or "motion" in x:
            if "motion" in x:
                from movement import validate

                validate(x["robot"], x["motion"])
                item = {"robot": x["robot"], "motion": x["motion"]}
            else:
                plan = x["plan"].strip()
                if not plan or len(plan.encode()) > 600 or chr(0) in plan or plan.lower() == phrase:
                    raise ValueError(f"Invalid plan at line {i}")
                item = {"robot": x["robot"], "plan": plan}
            if item not in routines:
                routines.append(item)
            skill = str(len(SKILLS) + routines.index(item))
        elif x["skill"] in SKILLS:
            skill = x["skill"]
        else:
            raise ValueError(f"Unknown skill at line {i}")
        rows.append(Example(phrase, skill, x["robot"], a, b))
    if not rows:
        raise ValueError("Training file is empty")
    counts = {}
    for row in rows:
        key = (row.robot, row.phrase)
        if key in counts and counts[key] != row.skill:
            raise ValueError(f"Conflicting labels for {key}")
        counts[key] = row.skill
    if len(routines) > 1024 or (any("motion" in r for r in routines) and len(routines) > 480):
        raise ValueError("Too many distinct routines to fit in a browser policy.")
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
    tok.no_truncation()
    tok.no_padding()
    if any(len(t.ids) > LENGTH for t in tok.encode_batch([row.phrase for row in rows])):
        raise ValueError("Shorten the training cues to 30 WordPiece tokens or less.")
    return rows, routines


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--examples",
        type=Path,
        nargs="+",
        help="Fine-tune the released policy with phrase, robot and skill or plan JSONL",
    )
    parser.add_argument(
        "--demonstrations",
        type=Path,
        nargs="+",
        help="Browser demonstrations (.json) or arm recordings (.csv)",
    )
    parser.add_argument("--steps", type=int, default=160, help="Adaptation steps for trajectory data")
    parser.add_argument("--base", type=Path, default=CHECKPOINT)
    parser.add_argument(
        "--out", type=Path, help="Output directory. Adaptation defaults to artifacts/tuned."
    )
    parser.add_argument("--epochs", type=int)
    opts = parser.parse_args()
    if opts.steps < 1 or (opts.epochs is not None and opts.epochs < 1):
        parser.error("Use positive steps and epochs.")
    adapting = opts.examples or opts.demonstrations
    torch.manual_seed(SEED)
    np.random.seed(SEED)
    random.seed(SEED)
    require_replay()
    data = make()
    model = Policy()
    start = time.perf_counter()
    out = opts.out or (ROOT / "artifacts/tuned" if adapting else MODEL)
    out.mkdir(parents=True, exist_ok=True)
    path = out / "policy.safetensors" if adapting or opts.out else CHECKPOINT
    path.parent.mkdir(parents=True, exist_ok=True)
    stats = {"seed": SEED, "train_commands": len(data), "skills": dict(Counter(d.skill for d in data))}
    if adapting:
        model = restore(opts.base)
    if opts.examples:
        extra = []
        routines = model.routines
        for file in opts.examples:
            add, routines = extra_data(file, routines)
            extra += add
        label_by_cue = {}
        for row in extra:
            key = (row.robot, row.phrase)
            if key in label_by_cue and label_by_cue[key] != row.skill:
                raise ValueError(f"Conflicting labels for {key}")
            label_by_cue[key] = row.skill
        if len(routines) > len(model.routines):
            model.extend(routines)
        stats["custom_routines"] = len(routines)
        stats["custom_movements"] = sum("motion" in r for r in routines)
        # Replay the base commands alongside the custom phrases to limit forgetting.
        stats["language_epochs"] = opts.epochs or 8
        train_text(model, data, stats["language_epochs"], extra)
        stats["custom"] = len(extra)
    if opts.demonstrations:
        from demonstrations import adapt

        stats["demonstrations"] = adapt(model, opts.demonstrations, opts.steps)
    if not adapting:
        stats["language_epochs"] = opts.epochs or 20
        train_text(model, data, stats["language_epochs"])
        # Keep control training reproducible when adding new language templates.
        torch.manual_seed(SEED + 1)
        stats.update(train_heads(model))
        align(model, data)
        calibrate(model)
    save_model(model, str(path), metadata={"routines": json.dumps(model.routines)})
    export(model, out)
    stats["trainable_parameters"] = sum(p.numel() for p in model.parameters())
    print(json.dumps(stats, indent=2))
    (path.parent / "training.json").write_text(json.dumps(stats, indent=2) + "\n")
    print("Exported", out, "in", round(time.perf_counter() - start, 1), "seconds")


if __name__ == "__main__":
    run()
