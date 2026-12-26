"""Shared language queries, pixel features, and embodiment-conditioned action heads."""

import torch
import torch.nn.functional as F
from phrases import MOTORS, REFS, ROBOTS, SKILLS, STRIDE
from torch import nn

SIZE = 96
# sRGB values used for the physical props, in class order.
PALETTE = ["e04036", "2169de", "0dac69", "ffd425", "9357df", "ff821e"]


class Policy(nn.Module):
    def __init__(self):
        super().__init__()
        self.routines = []
        self.semantic = nn.Sequential(
            nn.Linear(384 + 4, 192),
            nn.LayerNorm(192),
            nn.GELU(),
            nn.Dropout(0.19),
            nn.Linear(192, len(SKILLS)),
        )
        self.comparison = nn.Sequential(nn.Linear(384, 64), nn.GELU(), nn.Linear(64, 3))
        self.words = nn.Sequential(nn.Linear(384, 72), nn.GELU(), nn.Linear(72, len(REFS) + 1))
        # A pointwise color encoder preserves every pixel for sub-cell center of mass.
        self.vision = nn.Sequential(
            nn.Conv2d(3, 32, 1), nn.ReLU(), nn.Conv2d(32, 32, 1), nn.ReLU(), nn.Conv2d(32, 7, 1)
        )
        self.actor = nn.Sequential(
            nn.Linear(9, 80), nn.SiLU(), nn.Linear(80, 80), nn.SiLU(), nn.Linear(80, len(MOTORS))
        )
        self.arm = nn.Sequential(
            nn.Linear(9, 64), nn.SiLU(), nn.Linear(64, 48), nn.SiLU(), nn.Linear(48, 3)
        )
        coords = (torch.arange(SIZE, dtype=torch.float32) + 0.5) * 2 / SIZE - 1
        yy, xx = torch.meshgrid(coords, coords, indexing="ij")
        self.register_buffer("grid", torch.stack([xx, yy], dim=-1).reshape(-1, 2))
        self.register_buffer("stride", torch.tensor(STRIDE))

    def extend(self, routines):
        """Add one supervised output per user-defined task without replacing base actions."""
        if not routines:
            return
        old = self.semantic[-1]
        count = len(SKILLS) + len(routines)
        projection = nn.Linear(old.in_features, count)
        with torch.no_grad():
            projection.weight[: old.out_features].copy_(old.weight)
            projection.bias[: old.out_features].copy_(old.bias)
        self.semantic[-1] = projection
        self.routines = routines
        robots = torch.tensor([ROBOTS.index(r["robot"]) for r in routines])
        self.register_buffer("owners", F.one_hot(robots, len(ROBOTS)).float(), persistent=False)
        # Each ONNX file carries the UTF-8 program table used for its new classes.
        table = torch.zeros((len(routines), 600), dtype=torch.int32)
        self.has_motion = any("motion" in r for r in routines)
        if self.has_motion:
            from movement import MAX_JOINTS, SAMPLES, fit

            curves = torch.zeros((len(routines), SAMPLES, MAX_JOINTS))
            timing = torch.zeros((len(routines), 2))
        for i, r in enumerate(routines):
            if "motion" in r:
                seconds, curve = fit(r["robot"], r["motion"])
                n = curve.shape[1]
                curves[i, :, :n] = torch.from_numpy(curve)
                timing[i] = torch.tensor([seconds, n])
                continue
            data = list(r["plan"].encode())
            table[i, : len(data)] = torch.tensor(data)
        self.register_buffer("programs", table, persistent=False)
        if self.has_motion:
            self.register_buffer("curves", curves, persistent=False)
            self.register_buffer("timing", timing, persistent=False)

    def language(self, tokens, mask, body):
        summary = (tokens * mask[:, :, None]).sum(1) / mask.sum(1, keepdim=True).clamp(min=1)
        feature = F.normalize(summary, dim=-1)
        logits = self.semantic(torch.cat([feature * 7, body], dim=1))
        if self.routines:
            valid = body @ self.owners.T
            logits = torch.cat(
                [logits[:, : len(SKILLS)], logits[:, len(SKILLS) :] + (valid - 1) * 1000], dim=1
            )
        words = self.words(tokens)
        # Ordered attention binds a source and a destination, including swapped pairs.
        probs = F.softmax(words, dim=-1)
        gate = (1 - probs[:, :, 0]) * mask
        prior = torch.cumsum(gate, dim=1) - gate
        attn = torch.stack([torch.exp(-7 * prior.square()), torch.exp(-7 * (prior - 1).square())], dim=1)
        slots = torch.bmm(attn * gate[:, None, :], probs[:, :, 1:])
        slots = slots / slots.sum(-1, keepdim=True).clamp(min=1)
        slots = torch.cat([(1 - slots.sum(-1, keepdim=True)).clamp(min=0), slots], dim=-1)
        return logits, words, slots, feature, self.comparison(feature * 7)

    def see(self, rgb):
        # Camera readback has its first row at the bottom, as in WebGL.
        logits = self.vision(rgb)
        weights = F.softmax(logits, dim=1)[:, 1:].flatten(2).square()
        area = weights.sum(2)
        centers = (weights @ self.grid) / area[:, :, None].clamp(min=0.001)
        return centers, area, weights

    def ground(self, centers, area, slots, pose, body):
        # Spatial words select from detected regions using proprioception.
        distance = (centers - pose[:, None, :2]).square().sum(-1)
        missing = (area < 5).float() * 100
        close = (distance + missing).argmin(1)
        far = (distance - missing).argmax(1)
        refs = (
            slots[:, :, 1:7]
            + slots[:, :, 7:8] * F.one_hot(close, 6).float()[:, None, :]
            + slots[:, :, 8:9] * F.one_hot(far, 6).float()[:, None, :]
        )
        # Body-relative lateral distance. The tabletop's left arm is at -Y.
        side = centers[:, :, 1] * pose[:, None, 2] - centers[:, :, 0] * pose[:, None, 3]
        side = side * (1 - 2 * body[:, 3:4])
        left = (side - missing).argmax(1)
        right = (side + missing).argmin(1)
        refs = (
            refs
            + slots[:, :, 9:10] * F.one_hot(left, 6).float()[:, None, :]
            + slots[:, :, 10:11] * F.one_hot(right, 6).float()[:, None, :]
        )
        return torch.bmm(refs, centers), refs

    def action(self, xy, pose, body, face):
        delta = xy - pose[:, :2]
        length = delta.norm(dim=1).clamp(min=1.0e-6)
        ahead = (delta * pose[:, 2:4]).sum(1) / length
        side = (delta[:, 1] * pose[:, 2] - delta[:, 0] * pose[:, 3]) / length
        steps = length / (body @ self.stride)
        features = torch.cat(
            [torch.stack([ahead, side, side.abs(), (steps / 3).clamp(max=1), face], dim=1), body], dim=1
        )
        return self.actor(features)

    def hand(self, t):
        angles = t * torch.arange(1, 5, dtype=t.dtype, device=t.device)[None, :] * torch.pi
        z = self.arm(torch.cat([t, torch.sin(angles), torch.cos(angles)], dim=1))
        return torch.cat([torch.sigmoid(z[:, :1]), z[:, 1:2] * 0.2, torch.sigmoid(z[:, 2:])], dim=1)

    def forward(self, tokens, mask, rgb, body, pose, phases):
        logits, _, slots, feature, order = self.language(tokens, mask, body)
        centers, area, _ = self.see(rgb)
        # Commit to the selected symbols before planning. Low-probability
        # alternatives must not shift the physical location of the destination.
        selected = F.one_hot(slots.argmax(-1), len(REFS) + 1).float()
        goals, refs = self.ground(centers, area, selected, pose, body)
        # The comparison head ranks a pair of visual referents. The controller
        # additionally verifies visibility and can zoom in to resolve ties.
        dist = (goals - pose[:, None, :2]).square().sum(-1)
        comparison = order.argmax(-1)
        second = ((comparison == 1) & (dist[:, 1] < dist[:, 0])) | (
            (comparison == 2) & (dist[:, 1] > dist[:, 0])
        )
        chosen = torch.where(second[:, None], goals[:, 1], goals[:, 0])
        # Predicted visual references are directly in the action path.
        acts = F.one_hot(logits[:, : len(SKILLS)].argmax(-1), len(SKILLS)).float()
        both = acts[:, SKILLS.index("between") : SKILLS.index("between") + 1]
        home = acts[:, SKILLS.index("home") : SKILLS.index("home") + 1]
        target = (1 - home) * ((1 - both) * chosen + both * goals.mean(1))
        motor = self.action(target, pose, body, acts[:, SKILLS.index("face")])
        outputs = (logits, slots, centers, area, refs, goals, motor, feature, self.hand(phases), order)
        if self.routines:
            index = logits[:, len(SKILLS) :].argmax(-1)
            outputs = (*outputs, torch.index_select(self.programs, 0, index))
            if self.has_motion:
                return (
                    *outputs,
                    torch.index_select(self.curves, 0, index),
                    torch.index_select(self.timing, 0, index),
                )
        return outputs


def camera_batch(n, generator=None):
    """Sample sRGB under exposure, chroma, shadow, neutral floor and edge variation."""

    def rand(*s):
        return torch.rand(s, generator=generator)

    idx = torch.randint(0, 7, (n,), generator=generator)
    base = torch.tensor(
        [[0.47, 0.47, 0.47]] + [[k / 255 for k in bytes.fromhex(col)] for col in PALETTE]
    )[idx]
    gray = rand(n, 1)
    rgb = base * (0.55 + 0.69 * rand(n, 1))
    rgb = rgb + (1 - rgb) * (0.17 * rand(n, 1))
    rgb += 0.038 * torch.randn((n, 3), generator=generator)
    # Shadowed and unpainted material examples.
    bg = gray + (rand(n, 3) - 0.5) * 0.105
    rgb = torch.where((idx > 0)[:, None], rgb, bg)
    return rgb.clamp(0, 1).T.reshape(1, 3, n, 1), idx


def behaviour(n, generator=None):
    """Imitate a short-horizon steering teacher in randomized robot coordinates."""

    def rand(*s):
        return torch.rand(s, generator=generator)

    rid = torch.randint(0, 3, (n,), generator=generator)
    body = F.one_hot(rid, len(ROBOTS)).float()
    # Oversample small heading errors and the final approach.
    angle = (rand(n) * 2 - 1) * torch.where(rand(n) < 0.75, 0.54, torch.pi)
    steps = rand(n) * torch.where(rand(n) < 0.5, 1.5, 9.0)
    face = (rand(n) < 0.25).float()
    yaw = rand(n) * 2 * torch.pi
    pose = torch.stack([rand(n) - 0.5, rand(n) - 0.5, yaw.cos(), yaw.sin()], dim=1)
    target = (
        pose[:, :2]
        + torch.stack([(yaw + angle).cos(), (yaw + angle).sin()], dim=1)
        * (steps * torch.tensor(STRIDE)[rid])[:, None]
    )
    a = angle.abs()
    side = (angle < 0).long()
    labels = torch.where(steps < 0.93, 2, 1)
    labels = torch.where(a > 0.077, 7 + side, labels)
    labels = torch.where(a > 0.119, 5 + side, labels)
    labels = torch.where((steps > 1.1) & (face == 0) & (a > 0.119) & (a < 0.29), 9 + side, labels)
    labels = torch.where(a > torch.tensor([0.432, 0.325, 0.32])[rid], 3 + side, labels)
    labels = torch.where((face > 0) & (a > 0.043) & (a < 0.12), 7 + side, labels)
    labels = torch.where(((face > 0) & (a <= 0.043)) | ((face == 0) & (steps < 0.438)), 0, labels)
    return (target, pose, body, face), labels
