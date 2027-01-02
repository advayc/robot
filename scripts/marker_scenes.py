"""Render planar marker scenes. Only the training labels use segmentation IDs."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import mujoco as mj
import numpy as np
from PIL import Image


@dataclass(frozen=True)
class Split:
    seed: int
    count: int
    yaw: tuple[float, float]
    brightness: tuple[float, float]
    mix: tuple[float, float]


N = 128
SPAN = 2.1
RAD = 0.14
PALETTE = np.array([[255, 51, 68], [40, 201, 112], [51, 102, 255]], float) / 255.0
COLORS = ["red", "green", "blue"]


def marker_camera():
    parts = []
    for c in range(3):
        for dup in range(2):
            parts.append(
                f'<geom name="marker_{c}_{dup}" type="cylinder" pos="10 10 .004" size=".14 .002" rgba="1 1 1 1" contype="0" conaffinity="0"/>'
            )
    for j in range(5):
        parts.append(
            f'<geom name="distractor_{j}" type="box" pos="10 10 .008" size=".14 .14 .002" rgba="1 1 1 1" contype="0" conaffinity="0"/>'
        )
    for j in range(3):
        parts.append(
            f'<geom name="cover_{j}" type="box" pos="10 10 .015" size=".185 .185 .002" rgba=".58 .62 .65 1" contype="0" conaffinity="0"/>'
        )
    xml = (
        '<mujoco><visual><global offwidth="128" offheight="128"/><quality offsamples="4" shadowsize="0"/><headlight ambient=".7 .7 .7" diffuse=".3 .3 .3" specular="0 0 0"/></visual><worldbody><camera name="sensor" pos="0 0 8" quat=".70710678 0 0 -.70710678" projection="orthographic" fovy="4.2"/>'
        + "".join(parts)
        + "</worldbody></mujoco>"
    )
    return mj.MjModel.from_xml_string(xml), xml


def color_variant(rng, c, split):
    # Randomize reflectance before rendering so the camera sees the same lighting.
    power = rng.uniform(*split.brightness)
    mix = rng.uniform(*split.mix)
    return np.clip((PALETTE[c] * (1 - mix) + mix * rng.uniform(0.35, 0.75, 3)) * power, 0, 1)


def capture(m, d, renderer):
    """Read the color and object ID buffers from one MuJoCo pose."""
    mj.mj_forward(m, d)
    renderer.disable_segmentation_rendering()
    renderer.update_scene(d, camera="sensor")
    # Convert the top-down render to WebGL's bottom-up readback order.
    im = renderer.render()[::-1].copy()
    renderer.enable_segmentation_rendering()
    renderer.update_scene(d, camera="sensor")
    seg = renderer.render()[::-1, :, 0].copy()
    return im, seg


def visibility(labels):
    truth = {}
    for c in COLORS:
        v = [x for x in labels if x["color"] == c]
        truth[c] = "absent" if not v else "visible" if len(v) == 1 and v[0]["full"] else "uncertain"
    return truth


def scene(m, d, renderer, rng, group, index, split, overlap):
    # Preserve the draw order of each published random stream.
    sign = 1 if group == "train" else rng.choice([-1, 1])
    yaw = sign * rng.uniform(*split.yaw)
    span = {"train": 1.0, "val": 1.5, "heldout": 2.0}[group]
    origin = rng.uniform(-span, span, 2)
    rot = np.array([[np.cos(yaw), -np.sin(yaw)], [np.sin(yaw), np.cos(yaw)]])

    def world(local):
        return origin + rot @ local

    m.cam_pos[0] = [origin[0], origin[1], 8]
    a = yaw - np.pi / 2
    m.cam_quat[0] = [np.cos(a / 2), 0, 0, np.sin(a / 2)]

    if group == "heldout":
        ambient, diffuse = ((0.44, 0.82), (0.15, 0.34)) if overlap else ((0.45, 0.78), (0.15, 0.30))
    else:
        ambient, diffuse = (0.58, 0.78), (0.18, 0.35)
    m.vis.headlight.ambient[:] = rng.uniform(*ambient, 3)
    m.vis.headlight.diffuse[:] = rng.uniform(*diffuse, 3)
    m.geom_pos[:, :2] = origin + np.array([10.0, 10.0])
    m.geom_rgba[:] = [0.5, 0.5, 0.5, 1]
    m.geom_quat[:] = [1, 0, 0, 0]
    edge_range = (1.96, 2.15) if overlap else (2.02, 2.12)
    spacing = 0.30 if overlap else 0.38
    radius_range = (0.89, 1.11) if overlap else (0.91, 1.09)
    placed = []
    targets = []

    def sample_point(edge=False):
        for _ in range(80):
            p = rng.uniform(-1.83, 1.83, 2)
            if edge:
                p[rng.integers(2)] = rng.choice([-1, 1]) * rng.uniform(*edge_range)
            if all(np.linalg.norm(p - o) > spacing for o in placed):
                placed.append(p)
                return p
        return rng.uniform(-1.8, 1.8, 2)

    challenge = index % 8
    # 0 clean, 1 dim, 2 distractor, 3 partial, 4 full-cover, 5 duplicate, 6 clipped, 7 mixed.
    special = index % 3
    for c in range(3):
        count = 2 if challenge in (5, 7) and c == special else 1
        if challenge == 1 and c == special and rng.random() < 0.35:
            count = 0
        for dup in range(count):
            g = 2 * c + dup
            p = sample_point(challenge == 6 and c == special and dup == 0)
            # Close but distinct duplicate discs at independent angles. Overlap is
            # possible and explicitly labeled by actual depth-tested segmentation.
            if overlap and dup == 1 and rng.random() < 0.60:
                prev = targets[-1][2]
                a = rng.uniform(-np.pi, np.pi)
                p = np.clip(
                    prev + np.array([np.cos(a), np.sin(a)]) * rng.uniform(0.16, 0.36), -1.92, 1.92
                )
            # Disc radius varies slightly with fabrication/placement geometry; exact
            # test camera span and normal browser disc radius remain fixed.
            radius = RAD * rng.uniform(*radius_range)
            m.geom_pos[g] = [*world(p), 0.004]
            m.geom_size[g] = [radius, 0.002, 0]
            m.geom_rgba[g] = [*color_variant(rng, c, split), 1]
            targets.append((g, c, p, radius))
    if challenge in (2, 7, 3, 5):
        for j in range(1 + rng.integers(3)):
            g = 6 + j
            p = sample_point()
            c = int(rng.integers(3))
            m.geom_pos[g] = [*world(p), 0.008]
            # Near-color non-round decoys incl squares with similar area/aspect,
            # thin strips, and rotated boxes. No indistinguishable identical discs.
            if rng.random() < 0.55:
                m.geom_size[g] = [rng.uniform(0.11, 0.15), rng.uniform(0.11, 0.15), 0.002]
            else:
                m.geom_size[g] = [rng.uniform(0.05, 0.10), rng.uniform(0.18, 0.28), 0.002]
            theta = rng.uniform(-np.pi, np.pi)
            m.geom_quat[g] = [np.cos(theta / 2), 0, 0, np.sin(theta / 2)]
            m.geom_rgba[g] = [*color_variant(rng, c, split), 1]
    if challenge in (3, 4, 7) or (overlap and challenge == 5):
        g = 11 + special
        # Duplicate trials cover the second disc of the selected color.
        target_id = 2 * special + (challenge == 5)
        center = next((local.copy() for gid, _, local, _ in targets if gid == target_id), None)
        if center is not None:
            if challenge == 4:
                size = [0.185, 0.185, 0.002]
            elif challenge == 5 and rng.random() < 0.30:
                size = [0.14, 0.14, 0.002]
            else:
                offset, width = (
                    ((0.055, 0.17), (0.055, 0.12)) if overlap else ((0.04, 0.115), (0.065, 0.11))
                )
                axis = int(rng.integers(2))
                center[axis] += rng.choice([-1, 1]) * rng.uniform(*offset)
                size = [0.19, 0.19, 0.002]
                size[axis] = rng.uniform(*width)
                if overlap:
                    a = rng.uniform(-0.75, 0.75)
                    m.geom_quat[g] = [np.cos(a / 2), 0, 0, np.sin(a / 2)]
            m.geom_pos[g] = [*world(center), 0.015]
            m.geom_size[g] = size
            m.geom_rgba[g] = [*rng.uniform(0.35, 0.68, 3), 1]

    im, seg = capture(m, d, renderer)
    labels = []
    for g, c, local, rad in targets:
        pix = np.argwhere(seg == g)
        if not len(pix):
            continue
        expected = np.pi * (rad * N / (2 * SPAN)) ** 2
        edge = bool(np.any((pix == 0) | (pix == N - 1)))
        # Pixel truth from actual depth-tested segmentation ID camera.
        center = pix.mean(0) + 0.5
        ratio = len(pix) / expected
        full = ratio >= 0.79 and not edge
        labels.append(
            {
                "color": COLORS[c],
                "id": g,
                "full": bool(full),
                "edge": edge,
                "visibleFraction": float(ratio),
                "centerPx": center.tolist(),
                "trueCenterWorldLocal": local.tolist(),
                "radiusM": float(rad),
            }
        )
    # Actual rendered distractor pixels (not marker labels), used only for hard
    # labelled negatives during training, never exposed to inference.
    decoys = [np.argwhere(seg == g).mean(0).tolist() for g in range(6, 11) if np.any(seg == g)]
    return (
        im,
        seg.astype(np.int8),
        {
            "group": group,
            "index": index,
            "challenge": challenge,
            "cameraYaw": float(yaw),
            "cameraOrigin": origin.tolist(),
            "labels": labels,
            "decoyCentersPx": decoys,
            "truth": visibility(labels),
        },
    )


def render(out: Path, splits: dict[str, Split], *, overlap: bool):
    """The visibility bank adds overlapping discs and rotated occluders."""
    out.mkdir(parents=True, exist_ok=True)
    m, xml = marker_camera()
    d = mj.MjData(m)
    with mj.Renderer(m, width=N, height=N) as renderer:
        for group, split in splits.items():
            rng = np.random.default_rng(split.seed)
            images, masks, metadata = zip(
                *(scene(m, d, renderer, rng, group, i, split, overlap) for i in range(split.count))
            )
            arr = np.stack(images)
            np.savez_compressed(out / f"{group}.npz", rgb=arr, segmentation=np.stack(masks))
            (out / f"{group}.json").write_text(json.dumps(metadata, indent=2))
            Image.fromarray(arr[2][::-1]).save(out / f"{group}-render.png")
            counts = np.bincount([x["challenge"] for x in metadata])
            print(group, len(arr), hashlib.sha256(arr.tobytes()).hexdigest(), counts.tolist(), flush=True)
    (out / "scene.xml").write_text(xml)
