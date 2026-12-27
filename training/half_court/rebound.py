"""Learn ground forces for the last plant before an overhead rebound.

Inputs are displacement to the predicted meeting point, run velocity, time
left and hand rise. Only contact forces can be changed. The objective is the
3D separation between the hands and the descending ball at the interception.
"""

import argparse
import json
from pathlib import Path

import torch
from torch import nn

DT, G, MASS = 1 / 120, 9.81, 88
PLANT = 14
DURATION = PLANT * DT
CENTER = [0, 0, 0, 0, 0.36, 0.455]
WIDTH = [1.3, 1.3, 3.5, 3.5, 0.115, 0.195]


def sample(n, span, device, generator):
    def rand(cols):
        return (torch.rand((n, cols), device=device, generator=generator) * 2 - 1) * span

    time = 0.36 + 0.115 * rand(1)
    rise = 0.455 + 0.195 * rand(1)
    velocity = 3.5 * rand(2)
    # Include both balls within the normal step and balls just out of reach.
    delta = velocity * time + 0.61 * rand(2)
    return torch.cat((delta, velocity, time, rise), 1)


def rollout(actions, states):
    delta, velocity, time, height = states.split([2, 2, 1, 1], dim=1)
    a = 17 * actions[:, :2]
    a = a / (a.norm(dim=1, keepdim=True) / 17).clamp_min(1)
    force = (3100 + 1200 * actions[:, 2:]).clamp(1900, 4300)
    vz = DURATION * (force / MASS - G)
    air = time - DURATION
    # Sum v += a*dt followed by x += v*dt for all grounded steps, then
    # coast through the air. Vertical extension ends at loss of support.
    body = velocity * time + a * DURATION * (air + (DURATION + DT) / 2)
    jump = air * (vz - G * air / 2)
    error = torch.cat((body - delta, jump - height), 1)
    return error.norm(dim=1), error[:, 2].abs(), vz - G * air


def train(device, seed):
    torch.manual_seed(seed)
    generator = torch.Generator(device=device).manual_seed(seed)
    holdout = sample(16384, 1, device, torch.Generator(device=device).manual_seed(seed + 1))
    center = holdout.new_tensor(CENTER)
    scale = holdout.new_tensor(WIDTH)
    model = nn.Sequential(nn.Linear(6, 32), nn.Tanh(), nn.Linear(32, 24), nn.Tanh(), nn.Linear(24, 3)).to(
        device
    )
    adam = torch.optim.AdamW(model.parameters(), lr=0.006)

    def evaluate(actions):
        err, z, speed = rollout(actions, holdout)
        return dict(
            meanSeparationM=err.mean().item(),
            meanHeightErrorM=z.mean().item(),
            within15cm=(err < 0.15).float().mean().item(),
            meanAbsVerticalSpeedMps=speed.abs().mean().item(),
        )

    report = dict(
        device=torch.cuda.get_device_name() if device == "cuda" else "CPU",
        torch=torch.__version__,
        seed=seed,
        heldOutSeed=seed + 1,
        heldOut=len(holdout),
        updatesPerRound=480,
        batch=4096,
        fixed=evaluate(holdout.new_zeros(len(holdout), 3)),
        rounds=[],
    )
    for i, (width, rate) in enumerate(
        [(0.45, 0.006), (0.65, 0.003), (0.85, 0.002), (1, 0.001), (1, 0.00035)]
    ):
        adam.param_groups[0]["lr"] = rate
        for _ in range(report["updatesPerRound"]):
            obs = sample(report["batch"], width, device, generator)
            act = model((obs - center) / scale)
            err, _, vz = rollout(act, obs)
            loss = err.square().mean() + 0.00022 * vz.square().mean() + 0.00015 * act.square().mean()
            adam.zero_grad(set_to_none=True)
            loss.backward()
            adam.step()
        with torch.no_grad():
            metrics = evaluate(model((holdout - center) / scale))
            report["rounds"].append(dict(round=i + 1, span=width, **metrics))
            print(report["rounds"][-1], flush=True)
    return dict(
        plantTicks=PLANT,
        center=CENTER,
        scale=WIDTH,
        layers=[
            dict(weight=layer.weight.tolist(), bias=layer.bias.tolist())
            for layer in model
            if isinstance(layer, nn.Linear)
        ],
    ), report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--device", choices=["cuda", "cpu"], default="cuda" if torch.cuda.is_available() else "cpu"
    )
    parser.add_argument("--seed", type=int, default=27731)
    parser.add_argument("--model", type=Path, default=Path("rebound.json"))
    parser.add_argument("--report", type=Path, default=Path("rebound-report.json"))
    args = parser.parse_args()
    model, report = train(args.device, args.seed)
    args.model.write_text(json.dumps(model, separators=(",", ":")) + "\n")
    args.report.write_text(json.dumps(report, indent=2) + "\n")
