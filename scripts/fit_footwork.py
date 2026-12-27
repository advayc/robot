"""Learn step parameters from matched MuJoCo traversals of the same displacement."""

import argparse
import hashlib
import json
from pathlib import Path

import torch
from torch import nn


def cost(t):
    """Penalize load spikes, slip, loss of support, torque and missed plants."""
    return (
        t["effort"]
        + t["peak"] / 12
        + 1.8 * max(0, t["peakLoad"] / 560 - 1)
        + 65 * t["slip"]
        + 45 * t["unloaded"]
        + 360 * t["tracking"]
        + 1000 * t["error"]
    )


def fit(files, output, report, device):
    torch.manual_seed(84136)
    inputs, actions, costs = [], [], []
    for source in files:
        for group in json.loads(source.read_text()):
            inputs.append(group["x"])
            actions.append([t["action"] for t in group["trials"]])
            costs.append([cost(t) for t in group["trials"]])
    # Keep every action for the same movement in one partition.
    if len(inputs) < 20 or any(len(t) != 8 for t in actions):
        raise ValueError("Expected at least 20 movements with eight trials each")
    order = torch.randperm(len(inputs), device=device)
    features, commands, penalties = [
        torch.tensor(values, dtype=torch.float32, device=device)[order]
        for values in [inputs, actions, costs]
    ]
    train = int(len(inputs) * 0.9)
    center, scale = features[:train].mean(0), features[:train].std(0).clamp_min(1e-4)
    features = (features - center) / scale
    # Rank commands within a movement. Fitting unscaled absolute costs here
    # would give the few near-limit approaches most of the gradient.
    log_cost = penalties.log()
    ranks = (log_cost - log_cost.mean(1, keepdim=True)) / log_cost.std(1, keepdim=True).clamp_min(0.08)
    preferences = (-2 * ranks).softmax(1)
    actor = nn.Sequential(
        nn.Linear(10, 24), nn.Tanh(), nn.Linear(24, 16), nn.Tanh(), nn.Linear(16, 5), nn.Tanh()
    ).to(device)
    opt = torch.optim.AdamW(actor.parameters(), lr=0.003)
    history = []
    best = float("inf")

    def score(index):
        action = actor(features[index])
        return 2.5 * (commands[index] * action[:, None]).sum(-1)

    for epoch in range(5):
        for _ in range(160):
            batch = torch.randint(train, (128,), device=device)
            loss = nn.functional.cross_entropy(score(batch), preferences[batch])
            opt.zero_grad()
            loss.backward()
            opt.step()
        with torch.no_grad():
            validation = score(slice(train, None))
            value = nn.functional.cross_entropy(validation, preferences[train:]).item()
            chosen = penalties[train:].gather(1, validation.argmax(1, keepdim=True))
            history.append(
                {"round": epoch + 1, "validationCrossEntropy": value, "rankedCost": chosen.mean().item()}
            )
            print(history[-1])
            if value < best:
                best = value
                selected = epoch + 1
                weights = {
                    "center": center.tolist(),
                    "scale": scale.tolist(),
                    "layers": [
                        {"weights": layer.weight.tolist(), "bias": layer.bias.tolist()}
                        for layer in actor
                        if isinstance(layer, nn.Linear)
                    ],
                }
                output.write_text(json.dumps(weights, indent=2) + "\n")

    def digest(p):
        return hashlib.sha256(p.read_bytes()).hexdigest()

    record = {
        "device": torch.cuda.get_device_name() if device == "cuda" else device,
        "torch": torch.__version__,
        "samplesSHA256": [digest(p) for p in files],
        "weightsSHA256": digest(output),
        "seed": 84136,
        "stepsPerRound": 160,
        "batchSize": 128,
        "numTrainMoves": train,
        "numValidationMoves": len(inputs) - train,
        "rolloutsPerMove": commands.shape[1],
        "untunedCost": penalties[train:, 0].mean().item(),
        "selectedRound": selected,
        "history": history,
    }
    report.write_text(json.dumps(record, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    args = parser.parse_args()
    fit(args.files, args.output, args.report, args.device)
