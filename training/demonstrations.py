"""Adapt the camera, locomotion and hand networks from exported local rollouts."""

from __future__ import annotations

import base64
import csv
import json
from pathlib import Path

import numpy as np
import torch
from network import SIZE, behaviour, camera_batch
from phrases import COLORS, MOTORS, ROBOTS
from sources import arm_examples
from torch.nn import functional as F


def align_hand(t, xyz, aperture):
    """Retarget complete pick/place cycles from a time series in SI units.

    A gripper travels from 40 mm (open, per finger) toward zero on closing.
    Use the *commanded* aperture so a successful pinch is counted as closed.
    """
    t = np.asarray(t, dtype=float)
    xyz = np.asarray(xyz, dtype=float)
    aperture = np.asarray(aperture, dtype=float)
    if len(t) < 5 or xyz.shape != (len(t), 3) or len(aperture) != len(t) or (np.diff(t) <= 0).any():
        raise ValueError("Supply time-ordered gripper samples.")
    if (
        not all(np.isfinite(a).all() for a in [t, xyz, aperture])
        or aperture.min() < 0
        or aperture.max() > 0.041
    ):
        raise ValueError("Use finite metre units and 0–0.04 m per finger.")
    grip = (aperture / 0.04).clip(0, 1)
    edges = np.diff((grip > 0.5).astype(int))
    closing, opening = np.flatnonzero(edges < 0) + 1, np.flatnonzero(edges > 0) + 1
    profiles = []
    last = 0
    for k, close in enumerate(closing):
        releases = opening[opening > close]
        if not len(releases):
            continue
        release = int(releases[0])
        following = int(closing[k + 1]) if k + 1 < len(closing) else len(t)
        left = max(last, int(t.searchsorted(t[close] - 2.25)))
        right = min(following, int(t.searchsorted(t[release] + 1.93)))
        last = right
        if close - left < 4 or right - release < 4 or release - close < 6:
            continue
        region = slice(left, right)
        start, end = xyz[close, :2], xyz[release, :2]
        axis = end - start
        if np.linalg.norm(axis) < 0.04:
            continue
        phase = np.interp(
            t[region], [t[left], t[close], t[release], t[right - 1]], [0.0, 0.30, 0.82, 1.0]
        )
        progress = (((xyz[region, :2] - start) @ axis) / (axis @ axis)).clip(0, 1)
        height = xyz[region, 2] - np.interp(phase, [0.30, 0.82], [xyz[close, 2], xyz[release, 2]])
        if height[(phase > 0.32) & (phase < 0.80)].max() < 0.05:
            continue
        profiles.append(np.column_stack([phase, grip[region], height, progress]).astype(np.float32))
    return profiles


def csv_hand(path: Path):
    with path.open(newline="") as f:
        rows = list(csv.DictReader(f))
    values = np.array([[float(row[k]) for k in ["t", "x", "y", "z", "opening"]] for row in rows])
    if not len(values):
        raise ValueError(f"{path} contains no samples")
    profiles = align_hand(values[:, 0], values[:, 1:4], values[:, 4])
    if not profiles:
        raise ValueError(f"{path} needs a complete pick, carry and release.")
    return profiles


def read(paths):
    scenes = []
    profiles = []
    for path in paths:
        if path.suffix.lower() == ".csv":
            profiles.extend(csv_hand(path))
            continue
        run = json.loads(path.read_text())
        if run.get("format") != "robot-demonstration-1":
            raise ValueError(f"{path} is not a Robot demonstration.")
        robot = run["robot"]
        camera = run["camera"]
        if (
            camera["width"] != SIZE
            or camera["height"] != SIZE
            or camera["encoding"] != "base64-rgb8-bottom-up"
        ):
            raise ValueError(f"Unexpected camera type in {path}.")
        r = camera["halfSpan"]
        if not np.isfinite(r) or r <= 0:
            raise ValueError("Invalid camera calibration.")
        imgs = [
            np.frombuffer(base64.b64decode(x, validate=True), np.uint8).reshape(SIZE, SIZE, 3)
            for x in run["images"]
        ]
        if robot == "arms":
            samples = run["samples"]
            for side in [0, 1]:
                hand = [s["hands"][side] for s in samples]
                profiles.extend(
                    align_hand(
                        [s["t"] for s in samples],
                        [[h[v] for v in "xyz"] for h in hand],
                        [h["opening"] for h in hand],
                    )
                )
        for row in run["decisions"]:
            y = row["pose"]["yaw"]
            pose = [row["pose"]["x"] / r, row["pose"]["y"] / r, np.cos(y), np.sin(y)]
            centers = np.zeros((len(COLORS), 2), np.float32)
            visible = np.zeros(len(COLORS), bool)
            for point in row["labels"]:
                j = COLORS.index(point["color"])
                centers[j] = point["x"] / r, point["y"] / r
                visible[j] = True
            targets = [COLORS.index(t) for t in row["targets"] if t]
            task = row["skill"]
            action = row.get("expert", row.get("executed"))
            action = (
                MOTORS.index(action)
                if action and robot != "arms" and task in ("go", "between", "face", "home")
                else -1
            )
            if action >= 0 and task != "home" and (not targets or not visible[targets].all()):
                raise ValueError("A steering label is missing a target.")
            if not np.isfinite(centers).all() or not np.isfinite(pose).all():
                raise ValueError("Nonfinite camera labels.")
            goal = (
                np.zeros(2)
                if task == "home" or not targets
                else centers[targets[: 2 if task == "between" else 1]].mean(0)
            )
            scenes.append(
                (
                    imgs[row["image"]],
                    centers,
                    visible,
                    pose,
                    ROBOTS.index(robot),
                    task == "face",
                    goal,
                    action,
                )
            )
    if not profiles and not scenes:
        raise ValueError("There are no usable observations.")
    return scenes, profiles


def adapt(model, paths, steps):
    """Replay original demonstrations during adaptation to limit forgetting."""
    scenes, profiles = read(paths)
    params = []
    drivers = []
    if scenes:
        rgb, truth, seen, pose, robot, face, goal, action = (
            torch.from_numpy(np.asarray(xs)) for xs in zip(*scenes)
        )
        images = rgb.float().permute(0, 3, 1, 2) / 255
        body = F.one_hot(robot, 4).float()
        drivers = torch.where(action >= 0)[0]
        params.append({"params": model.vision.parameters(), "lr": 0.000035})
        if len(drivers):
            params.append({"params": model.actor.parameters(), "lr": 0.000075})
    if profiles:
        hand = torch.from_numpy(np.concatenate(profiles))
        replay = torch.from_numpy(np.concatenate(arm_examples()[:-2]))
        params.append({"params": model.arm.parameters(), "lr": 0.00020})
    opt = torch.optim.AdamW(params, weight_decay=0.001)
    for i in range(steps):
        losses = []
        if scenes:
            rows = torch.randint(len(images), (min(len(images), 5),))
            centers, area, _ = model.see(images[rows])
            valid = seen[rows] & (area > 5)
            # Ground-truth centroids are labels for training only. Occluded objects
            # have no visual supervision until they are visible again.
            delta = (centers - truth[rows]).square().sum(2)
            visual = (delta * valid).sum() / valid.sum().clamp(min=1)
            px, classes = camera_batch(384)
            losses.append(30 * visual + 0.08 * F.cross_entropy(model.vision(px).squeeze().T, classes))
            if len(drivers):
                idx = drivers[torch.randint(len(drivers), (16,))]
                pred = model.action(goal[idx].float(), pose[idx].float(), body[idx], face[idx].float())
                baseline, prior = behaviour(256)
                losses.append(
                    0.2 * F.cross_entropy(pred, action[idx])
                    + F.cross_entropy(model.action(*baseline), prior)
                )
        if profiles:
            new = hand[torch.randint(len(hand), (96,))]
            old = replay[torch.randint(len(replay), (128,))]
            phase, grip, height, travel = torch.cat((new, old)).T
            pred = model.hand(phase[:, None])
            losses.append(
                F.binary_cross_entropy(pred[:, 0], grip)
                + F.smooth_l1_loss(pred[:, 1] * 10, height * 10)
                + F.mse_loss(pred[:, 2], travel)
            )
        loss = sum(losses)
        if not torch.isfinite(loss):
            raise ValueError("Nonfinite training loss. Check your demonstration units.")
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
    return {
        "recordings": len(paths),
        "camera_observations": len(scenes),
        "steering_labels": len(drivers),
        "pick_place_cycles": len(profiles),
        "frames": sum(map(len, profiles)),
        "steps": steps,
    }
