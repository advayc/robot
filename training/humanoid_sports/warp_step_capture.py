"""Capture exactly one Warp step without advancing simulation during capture."""
from __future__ import annotations

import numpy as np


def capture_physics_step(wp, *, device, stream, step, clock, synchronize):
    """Return replay callable; a capture that advances time or fails is rejected.

    The supplied data object must remain alive and unchanged in memory for the
    graph's lifetime. Callers write the next control to that same data buffer
    before each replay; all contact/scoring checks still occur after every step.
    """
    synchronize()
    before=np.array(clock(),copy=True)
    with wp.ScopedCapture(device=device,stream=stream) as capture:
        step()
    synchronize()
    if capture.graph is None:
        raise RuntimeError("Warp physics graph was not captured")
    after=np.array(clock(),copy=True)
    if not np.array_equal(before,after):
        raise RuntimeError("Warp graph capture advanced simulation time; refusing unsafe replay")
    graph=capture.graph

    def launch():
        wp.capture_launch(graph,stream=stream)

    return launch
