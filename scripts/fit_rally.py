"""Fit a residual inverse impact policy from live MuJoCo string-bed contacts."""

import argparse
import hashlib
import json
from pathlib import Path

import torch
from torch import nn


def save_report(report, source, output, device, train, validation, history, best):
    record = {
        "device": device,
        "dataSHA256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "policySHA256": hashlib.sha256(output.read_bytes()).hexdigest(),
        "splitSeed": 74172,
        "train": train,
        "validation": validation,
        "stepsPerRound": 1600,
        "batchSize": 1024,
        "validationMAE": [
            {"yawRad": yaw, "pitchRad": pitch, "speedMps": speed} for yaw, pitch, speed in history
        ],
        "selectedRound": best,
    }
    report.write_text(json.dumps(record, indent=2) + "\n")


def fit(source, output, device, report):
    torch.manual_seed(74172)
    rows = torch.tensor(json.loads(source.read_text()), device=device)
    rows = rows[torch.randperm(len(rows), device=device)]
    n = int(len(rows) * 0.9)
    x, action = rows[:, :9], rows[:, 9:]
    delta = x[:, 6:9] - x[:, 3:6]
    impulse = delta.norm(dim=1)
    normal = delta / impulse[:, None]
    # Frictionless first guess with the rig's nominal normal restitution.
    base = torch.stack(
        [
            torch.atan2(normal[:, 0], normal[:, 1]),
            torch.atan2(normal[:, 2], normal[:, :2].norm(dim=1)),
            (normal * x[:, 3:6]).sum(dim=1) + impulse / 1.49,
        ],
        dim=1,
    )
    center = x[:n].mean(dim=0)
    scale = x[:n].std(dim=0)
    x = (x - center) / scale
    unit = torch.tensor([0.03, 0.04, 0.25], device=device)
    y = (action - base) / unit
    policy = nn.Sequential(
        nn.Linear(9, 48), nn.Tanh(), nn.Linear(48, 32), nn.Tanh(), nn.Linear(32, 3)
    ).to(device)
    optim = torch.optim.AdamW(policy.parameters(), lr=0.004, weight_decay=0.0001)
    loss = nn.SmoothL1Loss(beta=0.2)
    accelerator = torch.cuda.get_device_name() if device == "cuda" else device
    print("Device", accelerator)
    print("Training", n, "held out", len(rows) - n)
    best = float("inf")
    history = []
    for r, lr in enumerate((0.006, 0.003, 0.0015, 0.0007, 0.00025), 1):
        optim.param_groups[0]["lr"] = lr
        for _ in range(1600):
            ids = torch.randint(n, (1024,), device=device)
            objective = loss(policy(x[ids]), y[ids])
            optim.zero_grad(set_to_none=True)
            objective.backward()
            optim.step()
        with torch.no_grad():
            err = policy(x[n:]) - y[n:]
            mae = (err * unit).abs().mean(dim=0).tolist()
            value = err.abs().mean().item()
            print(f"Round {r}: MAE yaw, pitch (rad), speed (m/s)", mae, flush=True)
            history.append(mae)
            if value < best:
                best = value
                model = {
                    "center": center.tolist(),
                    "scale": scale.tolist(),
                    "unit": unit.tolist(),
                    "layers": [
                        {"weights": layer.weight.tolist(), "bias": layer.bias.tolist()}
                        for layer in policy
                        if isinstance(layer, nn.Linear)
                    ],
                    "round": r,
                }
    output.write_text(json.dumps(model, separators=(",", ":")) + "\n")
    if report:
        save_report(report, source, output, accelerator, n, len(rows) - n, history, model["round"])
    print("Best round", model["round"])
    print("Validation MAE", history)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    fit(args.source, args.output, args.device, args.report)
