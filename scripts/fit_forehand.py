"""Distill free-racket search into a policy. Standalone, needs PyTorch only."""

import argparse
import hashlib
import json
from pathlib import Path

import torch
from torch import nn


def targets(rows, device):
    def tensor(x):
        return torch.tensor(x, dtype=torch.float64, device=device)

    attempts = [row["attempts"] for row in rows]
    leads = sorted(set(a["lead"] for a in attempts[0]))
    if any([a["lead"] for a in row] != [x for x in leads for _ in range(5)] for row in attempts):
        raise ValueError("Incomplete forehand action grid")
    # For each possible lead, estimate the best steer and value with a soft
    # maximum. Reject misses and illegal impacts. Penalize abrupt arm motion.
    def grid(name, default=0.0):
        return tensor([[a[name] if a[name] is not None else default for a in row]
                       for row in attempts]).reshape(len(rows), len(leads), -1)

    angles = grid("yaw")
    clearance = grid("clearance", -0.2)
    valid = clearance > 0
    value = clearance.clamp(max=0.32) - 0.001 * (grid("jerk") - 350)
    value = torch.where(valid, value, -0.2)
    weight = (value / 0.045).softmax(dim=-1)
    yaw = (weight * angles).sum(-1)
    quality = (weight * value).sum(-1)
    return tensor([r["obs"] for r in rows]), leads, yaw, quality, valid.any(-1)


class Forehand(nn.Module):
    def __init__(self, choices):
        super().__init__()
        self.hidden = nn.Linear(4, 8)
        self.action = nn.Linear(12, 2 * choices)

    def forward(self, x):
        features = torch.cat((x, self.hidden(x).tanh()), dim=-1)
        return self.action(features).chunk(2, dim=-1)


def layer(linear):
    return {"weight": linear.weight.detach().tolist(), "bias": linear.bias.detach().tolist()}


def fit(rows, device):
    torch.set_num_threads(1)
    torch.manual_seed(237947)
    x, leads, yaw, quality, valid = targets(rows, device)
    # Keep feature scaling constant across rounds. Angle in radians and
    # predicted interception point in metres, in the MuJoCo world frame.
    center = x.new_tensor([0.47, -0.51, 0.71, 0.815])
    scale = x.new_tensor([0.12, 0.05, 0.04, 0.05])
    x = (x - center) / scale
    model = Forehand(len(leads)).to(device=device, dtype=x.dtype)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.012, weight_decay=0.015)
    checkpoints = []
    for stage in range(1, 6):
        n = stage * (len(rows) // 5)
        for _ in range(300):
            predicted, scores = model(x[:n])
            steering = ((predicted - yaw[:n] / 0.24).square() * valid[:n]).mean()
            selection = (scores - quality[:n]).square().mean()
            loss = steering + selection + 0.001 * model.action.weight.square().sum()
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

        with torch.no_grad():
            predicted, scores = model(x[:n])
            error = (predicted * 0.24 - yaw[:n]).abs()[valid[:n]].mean().item()
            checkpoints.append({
                "n": n,
                "yawMAE": error,
                "center": center.tolist(),
                "scale": scale.tolist(),
                "leads": leads,
                "hidden": layer(model.hidden),
                "action": layer(model.action),
            })
            print(f"Round {stage} observations {n} mean absolute yaw error {error:.6f} rad", flush=True)
    if device == "cuda":
        assert all(p.is_cuda and optimizer.state[p]["exp_avg"].is_cuda for p in model.parameters())
        torch.cuda.synchronize()
    return checkpoints


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path, nargs="+")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--weights", type=Path, help="Write one set of inference weights separately")
    parser.add_argument("--checkpoint", type=int, choices=range(1, 6), default=5)
    parser.add_argument("--device", choices=["cpu", "cuda"], required=True)
    args = parser.parse_args()
    rows = sorted([r for p in args.data for r in json.loads(p.read_text())], key=lambda r: r["i"])
    if [r["i"] for r in rows] != list(range(130)):
        raise ValueError("Expected 130 unique observations")
    gpu = torch.cuda.get_device_name(0) if args.device == "cuda" else None
    print(f"PyTorch {torch.__version__} on {gpu or args.device}", flush=True)
    result = {
        "device": args.device,
        "gpu": gpu,
        "torch": torch.__version__,
        "cuda": torch.version.cuda,
        "dataSHA256": hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest(),
        "checkpoints": fit(rows, args.device),
    }
    args.output.write_text(json.dumps(result, allow_nan=False) + "\n")
    if args.weights:
        selected = result["checkpoints"][args.checkpoint - 1]
        model = {k: selected[k] for k in ("center", "scale", "leads", "hidden", "action")}
        args.weights.write_text(json.dumps(model, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
