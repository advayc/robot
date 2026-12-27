"""Train the shared 3v3 footwork controller and the wing/finish selector.

python training/half_court/team.py --device cuda --model src/arena/half-court/team.json \
    --report training/half_court/team-report.json

This is a reduced court. Optimize feedback gains by differentiating through
six force-limited, equal-mass players, then fit the return of each possible
pass and cut. The return measures creating space for a shot. Actual scoring,
ball contact at release and aerial motion belong to the finish controller.
"""

import argparse
import json
import math
from pathlib import Path

import torch
from torch import nn

DT = 1 / 16
DIAMETER = 0.745
ROUNDS = 5
NAMES = ("approach", "response", "anticipation", "spacing", "repulsion", "sidestep")
PLAYS = ("Jump shot", "Three-pointer", "Layup", "Dunk")


def length(x):
    return torch.linalg.vector_norm(x, dim=-1, keepdim=True).clamp_min(1e-6)


def limit(x, cap):
    return x * (cap / length(x)).clamp_max(1.0)


def controller(weights):
    # Optimize inside a stable operating range for both 16 Hz and 120 Hz.
    lower = weights.new_tensor([1.5, 5, 0, 0.75, 1, 0])
    span = weights.new_tensor([7, 10, 0.19, 0.37, 13, 1.5])
    return (lower + weights.sigmoid() * span).unbind()


def advance(x, v, goal, speed, gains):
    approach, response, anticipation, spacing, repulsion, sidestep = gains
    gap = x.unsqueeze(2) - x.unsqueeze(1)
    radius = length(gap)
    n = gap / radius
    closing = ((v.unsqueeze(2) - v.unsqueeze(1)) * n).sum(-1, keepdim=True).clamp_max(0)
    predicted = radius + anticipation * closing
    tangent = torch.stack((-n[..., 1], n[..., 0]), -1)
    direction = n + tangent * sidestep * (-closing).tanh()
    avoid = (direction * (spacing - predicted).relu()).sum(2) * repulsion
    delta = goal - x
    d = length(delta)
    desired = delta * (speed * torch.tanh(approach * d / speed) / d)
    acceleration = limit((limit(desired + avoid, speed) - v) * response, 17)
    v = v + DT * acceleration
    x = x + DT * v

    gap = x.unsqueeze(2) - x.unsqueeze(1)
    radius = length(gap)
    normal = gap / radius
    depth = (DIAMETER - radius).relu()
    closing = ((v.unsqueeze(2) - v.unsqueeze(1)) * normal).sum(-1, keepdim=True).clamp_max(0)
    # Inelastic equal-mass impulse. Stop gradients at discontinuous contacts.
    x = x + (0.5 * depth * normal).sum(2).detach()
    v = v - (0.5 * (depth > 0) * closing * normal).sum(2).detach()
    contact = (depth * normal).square().sum((-1, -2))
    return x, v, acceleration, contact


def setups(n, device):
    spots = torch.tensor([[-7.95, 0], [-5.66, 5.48], [-5.66, -5.48]], device=device)
    offense = spots + torch.randn(n, 3, 2, device=device) * 0.46
    defense = offense * 0.74 + torch.randn_like(offense) * 1.13
    # Occasionally send the on-ball defender to deny one side of the pass.
    deny = torch.rand(n, 1, device=device)
    defense[:, 0] = torch.where(
        deny < 0.36,
        0.5 * (offense[:, 0] + torch.where(deny < 0.18, offense[:, 1], offense[:, 2]))
        + 0.58 * torch.randn_like(defense[:, 0]),
        defense[:, 0],
    )
    # Staggered help from one wing creates both a crowded paint and a
    # weak-side outlet. The passer sees positions, never a coverage label.
    helper = torch.randint(1, 3, (n,), device=device)
    inside = torch.rand((n, 1), device=device) * 0.51
    defense[torch.arange(n, device=device), helper] *= 1 - inside
    return torch.cat((offense, defense), 1)


def footwork(x, gains):
    # Simultaneous changes of direction, crossing cuts and close-outs.
    v = 0.85 * torch.randn_like(x)
    targets = x.new_tensor([[-4.9, 2.7], [-3, -2.8], [-6, 0], [-2, 1.7], [-6.1, 4.8], [-4.8, -4.9]])
    goal = targets + 0.48 * torch.randn_like(x)
    speed = 3.25 + 1.75 * torch.rand_like(x[:, :, :1])
    cost = contact = 0
    for _ in range(42):
        x, v, a, hit = advance(x, v, goal, speed, gains)
        contact = contact + hit
        cost = cost + length(goal - x).mean() + 0.0007 * a.square().sum(-1).mean()
    terminal = length(goal - x).mean()
    loss = cost / 42 + 2.0 * terminal + 0.08 * length(v).mean() + 1.4 * contact.mean()
    return loss, terminal, (contact > 1e-6).float().mean()


def distance_to_lane(points, start, end):
    h = points - start[:, None]
    route = (end - start)[:, None]
    along = ((h * route).sum(-1, keepdim=True) / length(route).square()).clamp(0, 1)
    return length(h - along * route).amin(1)


def options(x):
    # Candidate rows always start with the passer, receiver and weak-side wing.
    x = torch.stack((x, x[:, [0, 2, 1, 3, 4, 5]]), 1).reshape(-1, 6, 2)
    x = x.repeat_interleave(4, dim=0)
    play = torch.arange(4, device=x.device).repeat(len(x) // 4)
    passer, wing = x[:, 0], x[:, 1]
    side = wing[:, 1:2].sign()
    angle = torch.where(play < 2, 0.67, 0.54)
    target = torch.stack((-angle.cos(), angle.sin() * side[:, 0]), 1)
    target = target * x.new_tensor([4.45, 7.88, 2.25, 1.48])[play, None]
    guards = x[:, 3:]
    order = length(guards - wing[:, None]).argsort(dim=1)
    guards = guards.gather(1, order.expand(-1, -1, 2))
    x = torch.cat((x[:, :3], guards), 1)
    mirrored = torch.stack(((x[:, :, 0] + 5) / 4, x[:, :, 1] * side / 5), dim=-1)
    features = torch.cat(
        (
            mirrored.flatten(1),
            distance_to_lane(guards, passer, wing) / 2,
            distance_to_lane(guards, wing, target) / 2,
            length(guards - target[:, None]).amin(1) / 3,
            length(guards[:, 0] - wing) / 3,
            length(wing - target) / 6,
            torch.eye(4, device=x.device)[play],
        ),
        dim=1,
    )
    return x, target, play, side, features


@torch.no_grad()
def trials(start, gains):
    x, target, play, side, features = options(start)
    passer, wing = x[:, 0], x[:, 1]
    # A ballistic chest pass. A defender within arm's reach of the ball can
    # intercept it. Assess clearance along the whole flight, including height.
    heading = (wing - passer) / length(wing - passer)
    origin = passer + 0.42 * heading
    dest = wing - 0.44 * heading
    span = dest - origin
    t = torch.linspace(0, 1, 15, device=x.device)[None, :, None]
    heights = 1.36 + 4.905 * (length(span)[:, None] / 10.4).square() * t * (1 - t)
    flight = origin[:, None] + span[:, None] * t
    dist2 = (flight[:, :, None] - x[:, None, 3:]).square().sum(-1)
    clear = (dist2 + (heights - 1.62).square()).amin((1, 2)).sqrt()
    pass_value = torch.sigmoid((clear - 0.64) * 12)

    # A guard already shading the lane stays in the paint on penetration.
    v = torch.zeros_like(x)
    goal = x.clone()
    goal[:, 0, 0], goal[:, 0, 1] = -6.6, -2.6 * side[:, 0]
    goal[:, 1] = target
    goal[:, 2, 0], goal[:, 2, 1] = -1.62, -4.56 * side[:, 0]
    # Nearest defender closes out. The other two protect the weak side.
    first = length(x[:, 4] - goal[:, 0]) < length(x[:, 5] - goal[:, 0])
    goal[:, 4] = torch.where(first, goal[:, 0], goal[:, 2]) * 0.73
    goal[:, 5] = torch.where(first, goal[:, 2], goal[:, 0]) * 0.73
    drive = play[:, None] >= 2
    shade = (length(x[:, 4:]) < 4.25) & drive[:, None, :]
    paint = torch.cat((-0.6 * torch.ones_like(side), -0.65 * side), dim=1)
    goal[:, 4:] = torch.where(shade, paint[:, None], goal[:, 4:])
    forward = -target / length(target)
    offset = forward * torch.where(drive, 0.38, 1.44)
    offset[:, 1:] += side * torch.where(drive, 1.23, 0.68)
    speed = x.new_tensor([3.58, 3.52, 3.58, 3.95, 3.95, 3.95])[None, :, None].repeat(len(x), 1, 1)
    speed[:, 1] = torch.where(drive, 4.85, 3.52)
    risk = torch.zeros_like(pass_value)
    result = torch.zeros_like(pass_value)
    done = torch.zeros_like(play, dtype=torch.bool)
    for k in range(42):
        goal[:, 3] = x[:, 1] + offset
        x, v, _, hit = advance(x, v, goal, speed, gains)
        nearest = length(x[:, 3:] - x[:, 1:2]).amin(1)[:, 0]
        risk += DT * torch.sigmoid((0.95 - nearest) * 10) + hit[:, 1].sqrt() * 2
        if k < 4:
            continue
        ready = length(target - x[:, 1])[:, 0] < 0.18
        # Reward timely clean releases, discounted by pressure and contact.
        room = 0.25 + 0.75 * torch.sigmoid(5 * (nearest - 1.18))
        value = pass_value * room * (-risk - 0.045 * k * DT).exp()
        result = torch.where(ready & ~done, value, result)
        done |= ready
    return features, result


def layers(model):
    return [
        {"weight": layer.weight.tolist(), "bias": layer.bias.tolist()}
        for layer in model
        if isinstance(layer, nn.Linear)
    ]


def train(args):
    device = torch.device(args.device)
    torch.set_num_threads(2)
    torch.manual_seed(args.seed)
    n = args.batch
    params = nn.Parameter(torch.full((6,), -1.8, device=device))
    model = nn.Sequential(
        nn.Linear(21, 24), nn.Tanh(), nn.Linear(24, 16), nn.Tanh(), nn.Linear(16, 1)
    ).to(device)
    run = torch.optim.Adam([params], lr=0.145)
    fit = torch.optim.AdamW(model.parameters(), lr=0.007)
    test = setups(n, device)
    report = {
        "device": torch.cuda.get_device_name() if device.type == "cuda" else "CPU",
        "torch": torch.__version__,
        "seed": args.seed,
        "rounds": [],
        "footwork_trials_per_round": max(n // 4, 1) * args.updates,
        "pass_and_cut_trials_per_round": n * 8,
        "heldout_formations": n,
    }
    for r in range(ROUNDS + 1):
        if r:
            for _ in range(args.updates):
                run.zero_grad()
                loss, _, _ = footwork(setups(max(n // 4, 1), device), controller(params))
                loss.backward()
                nn.utils.clip_grad_norm_([params], 1.0)
                run.step()
            feats, labels = trials(setups(n, device), controller(params))
            for _ in range(120):
                idx = torch.randint(len(feats), (1024,), device=device)
                value = model(feats[idx]).flatten()
                loss = (value - labels[idx]).square().mean()
                fit.zero_grad()
                loss.backward()
                fit.step()
        with torch.no_grad():
            gains = controller(params)
            with torch.random.fork_rng(devices=[0] if device.type == "cuda" else []):
                torch.manual_seed(args.seed + 7)
                _, error, hits = footwork(test, gains)
            feats, labels = trials(test, gains)
            pred = model(feats).view(-1, 8)
            target = labels.view(-1, 8)
            greedy = target.gather(1, pred.argmax(1, keepdim=True)).mean()
            record = {
                "round": r,
                "footwork_error_m": error.item(),
                "footwork_contact_fraction": hits.item(),
                "value_rmse": (pred - target).square().mean().sqrt().item(),
                "random_opening_return": target.mean().item(),
                "greedy_opening_return": greedy.item(),
                "sampled_opening_return": (pred.mul(3).softmax(1) * target).sum(1).mean().item(),
            }
            if not all(math.isfinite(v) for v in record.values()):
                raise ValueError("Non-finite policy rollout")
            report["rounds"].append(record)
            print(json.dumps(record), flush=True)
    return {"gains": dict(zip(NAMES, [g.item() for g in gains])), "layers": layers(model)}, report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", default="cpu", choices=["cpu", "cuda"])
    parser.add_argument("--model", type=Path, default=Path("team.json"))
    parser.add_argument("--report", type=Path, default=Path("team-report.json"))
    parser.add_argument("--seed", type=int, default=52123)
    parser.add_argument("--batch", type=int, default=4096)
    parser.add_argument("--updates", type=int, default=10)
    args = parser.parse_args()
    policy, metrics = train(args)
    args.model.write_text(json.dumps(policy, separators=(",", ":")) + "\n")
    args.report.write_text(json.dumps(metrics, indent=2) + "\n")
