"""Learn vertical push-off and a state-feedback palm force for each finish.

Each row of a batch is an independent 88 kg player carrying a .62 kg ball.
Differentiate the ground contact, nine-tick hand contact, free flight and
inelastic bank. No release velocity labels. The browser independently tests
the policies against a solid ring, backboard, other bodies and floor.
"""

import argparse
import json
from pathlib import Path

import torch
from torch import nn

GRAVITY = 9.81
RIM = 3.048
GLASS = 0.381 - 0.12
DT = 1 / 120
PLAYER = 88
MASS = 0.62
CONTACT = 9
# Load, push and total ticks, target rise, time to hoop after separation.
STROKES = [
    (15, 14, 55, 0.385, 0.982),
    (15, 14, 55, 0.35, 1.25),
    (16, 16, 67, 0.61, 0.596),
    (12, 16, 74, 0.975, 0.082),
]
# Observation normalization in a court frame reflected about the lane.
# Last two columns of the position/velocity groups are local height and
# vertical speed relative to the athlete during the upward drive.
CENTERS = [
    [-3.05, 2.56, 2.03, 0.19, -0.18, 1.03],
    [-5.75, 4.77, 2.03, 0.19, -0.18, 1.03],
    [-1.01, 0.62, 2.08, 1.38, -0.78, 0.72],
    [-0.24, 0.14, 2.37, 1.65, -0.85, -0.22],
]
WIDTHS = [
    [0.97, 0.97, 0.07, 0.75, 0.75, 1.00],
    [1.53, 1.53, 0.07, 0.75, 0.75, 1.00],
    [0.59, 0.59, 0.07, 1.25, 1.25, 1.00],
    [0.24, 0.24, 0.05, 1.05, 1.1, 0.65],
]


class Stroke(nn.Module):
    def __init__(self, device):
        super().__init__()
        self.push = nn.Parameter(torch.full((4, 1), 2.5, device=device))
        # Skip connection lets the actor respond linearly to incoming momentum.
        self.affine = nn.Parameter(torch.zeros((4, 7, 3), device=device))
        self.down = nn.Parameter(torch.randn(4, 7, 16, device=device) / 4)
        self.up = nn.Parameter(torch.zeros(4, 16, 3, device=device))
        self.stance = torch.tensor(STROKES, device=device)
        self.center = torch.tensor(CENTERS, device=device)
        self.width = torch.tensor(WIDTHS, device=device)
        self.bank = (torch.arange(4, device=device) == 2)[:, None]
        self.axis = torch.tensor([0.0, 0.0, 1.0], device=device)

    def forward(self, noise):
        load, stance, release, rise, flight = self.stance.T.unsqueeze(-1)
        free = (release - load - stance - CONTACT) * DT
        speed = (self.push - 1) * GRAVITY * stance * DT
        jump = speed * free - GRAVITY * free.square() / 2
        vz = speed - GRAVITY * free
        peak = speed.square() / (2 * GRAVITY)
        # Ball in world coordinates, including platform momentum.
        center = self.center + torch.cat([jump * self.axis, vz * self.axis], dim=-1)
        observation = center[:, None] + noise * self.width[:, None]
        pos, velocity = observation.chunk(2, dim=-1)
        x = torch.cat((noise, torch.ones_like(noise[..., :1])), dim=-1)
        force = 55 * (x @ self.affine + 0.04 * torch.tanh(x @ self.down) @ self.up)
        force = force * (84 / force.norm(dim=2, keepdim=True).clamp_min(84))
        # Exact constant force propagation over consecutive 120 Hz ticks.
        contact = DT * CONTACT
        a = force / MASS - GRAVITY * self.axis
        end = pos + contact * (velocity + contact * a / 2)
        v = velocity + contact * a
        # As a shooter relocates, let the flight time grow with range.
        # The shorter arc on close pull-ups keeps the release playable.
        lateral = pos[..., :2].norm(dim=-1, keepdim=True)
        reference = self.center[:, None, :2].norm(dim=-1, keepdim=True)
        slope = self.axis.new_tensor([0.084, 0.068, 0.052, 0.0])[:, None, None]
        t = flight.unsqueeze(-1) + (lateral - reference) * slope
        at_hoop = end + t * (v - GRAVITY * t * self.axis / 2)
        x, y, z = at_hoop.unbind(-1)
        x = torch.where(self.bank, GLASS - 0.73 * (x - GLASS), x)
        error = x.square() + y.square() + (z - RIM).square()
        # Test the actual descending crossing, independently of desired timing.
        h = v[..., 2].square() + 2 * GRAVITY * (end[..., 2] - RIM)
        crossing = (v[..., 2] + h.clamp(min=0).sqrt()) / GRAVITY
        cx = end[..., 0] + crossing * v[..., 0]
        cy = end[..., 1] + crossing * v[..., 1]
        banked = (cx > GLASS) & (end[..., 0] < GLASS)
        cx = torch.where(banked, GLASS - 0.73 * (cx - GLASS), cx)
        good = (h > 0) & (crossing > 0) & (banked == self.bank) & (cx.square() + cy.square() < 0.095**2)
        objective = error.mean(1) / flight.flatten().square() + 100 * (peak - rise).square().flatten()
        return objective.sum(), good.float().mean(1), center, peak, error.mean(1).sqrt()


def train(args):
    torch.manual_seed(args.seed)
    device = args.device
    model = Stroke(device)
    adam = torch.optim.Adam(
        [
            {"params": [model.push], "lr": 0.021},
            {"params": [model.affine, model.down, model.up], "lr": 0.012},
        ]
    )
    hardware = torch.cuda.get_device_name() if device == "cuda" else "CPU"
    gen = torch.Generator(device=device).manual_seed(args.seed + 1)
    validation = torch.rand((4, 8192, 6), device=device, generator=gen) * 2 - 1
    log = []
    for i, (difficulty, rate) in enumerate(
        zip([0.36, 0.57, 0.77, 0.96, 1.16], [1, 0.47, 0.21, 0.085, 0.022], strict=True)
    ):
        for group, lr in zip(adam.param_groups, [0.021, 0.012], strict=True):
            group["lr"] = rate * lr
        for _ in range(args.updates):
            noise = (torch.rand(4, args.batch, 6, device=device) * 2 - 1) * difficulty
            loss = model(noise)[0]
            adam.zero_grad(set_to_none=True)
            loss.backward()
            adam.step()
        with torch.no_grad():
            _, good, center, peak, rms = model(validation)
            entry = {
                "round": i + 1,
                "width": difficulty,
                "hitFraction": good.tolist(),
                "apexM": peak.flatten().tolist(),
                "targetRmsM": rms.tolist(),
            }
            print(entry, flush=True)
            log.append(entry)
    out = {
        "load": model.stance[:, 0].int().tolist(),
        "pushTicks": model.stance[:, 1].int().tolist(),
        "release": model.stance[:, 2].int().tolist(),
        "contact": CONTACT,
        "mass": MASS,
        "playerMass": PLAYER,
        "pushN": (model.push.flatten() * PLAYER * GRAVITY).tolist(),
        "center": center.tolist(),
        "width": WIDTHS,
        **{k: getattr(model, k).tolist() for k in ["affine", "down", "up"]},
    }
    args.output.mkdir(exist_ok=True, parents=True)
    (args.output / "finish.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
    report = {
        "hardware": hardware,
        "torch": torch.__version__,
        "seed": args.seed,
        "statesPerRoundPerPlay": args.batch * args.updates,
        "validationPerPlay": validation.shape[1],
        "metric": "Descending crossing within 95 mm of center, required bank for layups. No ring or opponents in this training metric.",
        "plays": ["Jump shot", "Three-pointer", "Layup", "Dunk"],
        "rounds": log,
    }
    (args.output / "finish-training.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--device", choices=["cuda", "cpu"], default="cuda" if torch.cuda.is_available() else "cpu"
    )
    parser.add_argument("--updates", type=int, default=480)
    parser.add_argument("--batch", type=int, default=4096)
    parser.add_argument("--seed", type=int, default=27191)
    parser.add_argument("--output", type=Path, default=Path("."))
    train(parser.parse_args())
