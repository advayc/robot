"""Fit a jump and swing command to measured MuJoCo exchanges."""

import argparse
import hashlib
import json
from pathlib import Path

import torch
from torch import nn


def fit(args):
    inputs = [json.loads(p.read_bytes()) for p in args.trials]
    if len(inputs) < 2 or len({p["seed"] for p in inputs}) != len(inputs):
        raise ValueError("Reserve a separate seed for validation")
    device = args.device
    torch.manual_seed(85329)
    rows = torch.tensor([row for p in inputs for row in p["rows"]], device=device)
    n = len(rows) - len(inputs[-1]["rows"])
    if n < 128 or len(rows) - n < 32:
        raise ValueError("Need more valid impacts")
    # Contact height, incoming velocity, measured exit velocity. The inverse
    # model selects yaw, pitch, normal speed and leg extension speed.
    x, y = rows[:, :7], rows[:, 7:11]
    center, scale = x[:n].mean(dim=0), x[:n].std(dim=0)
    bias, unit = y[:n].mean(dim=0), y[:n].std(dim=0)
    x, y = (x - center) / scale, (y - bias) / unit
    model = nn.Sequential(nn.Linear(7, 32), nn.Tanh(), nn.Linear(32, 24), nn.Tanh(), nn.Linear(24, 4)).to(
        device
    )
    optim = torch.optim.AdamW(model.parameters(), lr=0.005)
    objective = nn.SmoothL1Loss(beta=0.12)
    steps = 800
    report = {
        "device": torch.cuda.get_device_name() if device == "cuda" else device,
        "seed": 85329,
        "shards": [
            {
                "seed": shard["seed"],
                "attempts": shard["attempts"],
                "accepted": len(shard["rows"]),
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            }
            for path, shard in zip(args.trials, inputs, strict=True)
        ],
        "train": n,
        "selectionSeed": inputs[-1]["seed"],
        "validation": len(rows) - n,
        "batchSize": 512,
        "stepsPerRound": steps,
        "validationMAE": [],
    }
    print(report["device"], "train", n, "validation", len(rows) - n)
    best = float("inf")
    for r, lr in enumerate((0.005, 0.0025, 0.0012, 0.0006, 0.0002), 1):
        optim.param_groups[0]["lr"] = lr
        for _ in range(steps):
            ids = torch.randint(n, (512,), device=device)
            loss = objective(model(x[ids]), y[ids])
            optim.zero_grad(set_to_none=True)
            loss.backward()
            optim.step()
        with torch.no_grad():
            error = (model(x[n:]) - y[n:]).abs()
            yaw, pitch, speed, push = (error * unit).mean(dim=0).tolist()
            metrics = dict(yawRad=yaw, pitchRad=pitch, faceMps=speed, extensionMps=push)
            report["validationMAE"].append(metrics)
            print("Round", r, metrics, flush=True)
            score = error.mean().item()
            if score < best:
                best = score
                report["selectedRound"] = r
                policy = {
                    "center": center.tolist(),
                    "scale": scale.tolist(),
                    "bias": bias.tolist(),
                    "unit": unit.tolist(),
                    "layers": [
                        {"weights": layer.weight.tolist(), "bias": layer.bias.tolist()}
                        for layer in model
                        if isinstance(layer, nn.Linear)
                    ],
                }
    args.output.write_text(json.dumps(policy, separators=(",", ":")) + "\n")
    report["policySHA256"] = hashlib.sha256(args.output.read_bytes()).hexdigest()
    args.report.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("trials", nargs="+", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    fit(parser.parse_args())
