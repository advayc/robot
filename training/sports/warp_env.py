"""Opt-in batched NVIDIA CUDA physics. No CPU fallback is permitted.

Reference export/evaluation always uses native CPU MuJoCo as a separate check.
"""
from __future__ import annotations

import mujoco as mj
import numpy as np

from .env import (XML, HOOP_Z, ARM_STOP, STEPS, summarize, valid_shot)


class WarpBasketball:
    def __init__(self):
        try:
            import mujoco_warp as mjw
            import torch
            import warp as wp
        except ImportError as exc:
            raise RuntimeError("Install requirements-sports-warp.txt and CUDA PyTorch") from exc
        if not torch.cuda.is_available() or not wp.is_cuda_available():
            raise RuntimeError("Warp basketball requires a CUDA GPU; no CPU fallback")
        self.wp, self.mjw, self.torch = wp, mjw, torch
        self.device = wp.get_device("cuda:0")
        self.stream = wp.stream_from_torch(torch.cuda.current_stream("cuda:0"))
        self.model = mj.MjModel.from_xml_path(str(XML))
        self.paddle = self.model.geom("paddle").id
        self.ball = self.model.geom("basketball").id
        self.arm = int(self.model.jnt_qposadr[self.model.joint("arm_slide").id])
        self.ball_pos = int(self.model.jnt_qposadr[self.model.joint("ball_free").id])
        self.hoop = int(self.model.body_mocapid[self.model.body("hoop").id])
        self._metadata = {"backend": "cuda-mujoco-warp", "mujoco": mj.__version__,
                          "warp": wp.__version__, "torch": torch.__version__,
                          "device": torch.cuda.get_device_name(0)}
        with wp.ScopedDevice(self.device), wp.ScopedStream(self.stream):
            self.gpu_model = mjw.put_model(self.model)

    @property
    def metadata(self):
        return self._metadata

    def batch(self, distances, powers):
        if len(distances) != len(powers) or len(distances) == 0:
            raise ValueError("Expected nonempty paired distances and powers")
        for x, a in zip(distances, powers):
            valid_shot(x, a)
        torch, wp, mjw = self.torch, self.wp, self.mjw
        n = len(distances)
        # Every candidate gets a new independent world at the exact same reset state.
        with wp.ScopedDevice(self.device), wp.ScopedStream(self.stream):
            d = mjw.put_data(self.model, mj.MjData(self.model), nworld=n, nconmax=128, njmax=128)
            qpos = wp.to_torch(d.qpos)
            qvel = wp.to_torch(d.qvel)
            control = wp.to_torch(d.ctrl)
            mocap = wp.to_torch(d.mocap_pos)
            dist = torch.tensor(distances, device="cuda", dtype=torch.float32)
            power = torch.tensor(powers, device="cuda", dtype=torch.float32)
            mocap[:, self.hoop, 0] = dist
            mocap[:, self.hoop, 1] = 0.
            mocap[:, self.hoop, 2] = HOOP_Z
            mjw.forward(self.gpu_model, d)

            geom = wp.to_torch(d.contact.geom)
            # Warp allocates a packed array of contacts sized to world count.
            # worldid is mutable: view it each step, not a converted stale copy.
            world_view = wp.to_torch(d.contact.worldid)
            nacon = wp.to_torch(d.nacon)
            penetration = wp.to_torch(d.contact.dist)
            slots = torch.arange(len(geom), device="cuda")
            prev = qpos[:, self.ball_pos:self.ball_pos+3].clone()
            peak = prev[:, 2].clone()
            error = torch.full((n,), float("nan"), device="cuda")
            contact = torch.zeros(n, dtype=torch.bool, device="cuda")
            stopped = contact.clone()
            done = contact.clone()
            valid = ~done
            step_count = torch.full((n,), STEPS, dtype=torch.long, device="cuda")
            elapsed = wp.to_torch(d.time)
            for i in range(1, STEPS+1):
                stopped |= qpos[:, self.arm] >= ARM_STOP
                control[:, 0] = torch.where(stopped | done, 0., power)
                mjw.step(self.gpu_model, d)
                world = world_view.long()
                active = (slots < nacon.reshape(-1)[0]) & (penetration <= 0.) & (
                    ((geom[:, 0] == self.paddle) & (geom[:, 1] == self.ball)) |
                    ((geom[:, 1] == self.paddle) & (geom[:, 0] == self.ball)))
                counts = torch.zeros(n, dtype=torch.int32, device="cuda")
                counts.scatter_add_(0, world.clamp(0, n-1), active.to(torch.int32))
                contact |= (counts > 0) & ~done
                pos = qpos[:, self.ball_pos:self.ball_pos+3]
                good = torch.isfinite(qpos).all(1) & torch.isfinite(qvel).all(1)
                # Overflowed packed contact data cannot support score certification.
                if hasattr(d, "overflow"):
                    good &= ~wp.to_torch(d.overflow).reshape(-1).bool().any()
                good &= (elapsed.reshape(-1) - i*self.model.opt.timestep).abs() < .001
                valid &= good | done
                peak = torch.where(done, peak, torch.maximum(peak, pos[:, 2]))
                cross = ~done & good & (prev[:, 2] > HOOP_Z) & (pos[:, 2] <= HOOP_Z)
                ratio = (prev[:, 2]-HOOP_Z)/(prev[:, 2]-pos[:, 2]).clamp_min(1e-12)
                xy = prev[:, :2] + ratio[:, None]*(pos[:, :2]-prev[:, :2])
                crossing_error = torch.sqrt((xy[:, 0]-dist)**2 + xy[:, 1]**2)
                error = torch.where(cross, crossing_error, error)
                landed = (pos[:, 2] <= .1205) & (pos[:, 2] < prev[:, 2])
                terminal = ~done & (cross | landed | ~good)
                step_count = torch.where(terminal, i, step_count)
                done |= terminal
                prev.copy_(pos)
                if i % 32 == 0 and done.all().item():
                    break
            errors = error.cpu().numpy()
            return [summarize(x, a, c, None if np.isnan(e) else e, p, s, v)
                    for x, a, c, e, p, s, v in zip(distances, powers, contact.cpu().numpy(),
                                                 errors, peak.cpu().numpy(), step_count.cpu().numpy(),
                                                 valid.cpu().numpy())]
