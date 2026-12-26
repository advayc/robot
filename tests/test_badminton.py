"""Regression tests for actual racket contact, flight and held-out examples."""
import json
import math
from pathlib import Path

import numpy as np
import pytest

from sports import badminton
from sports.badminton import Badminton, action, digest
from sports.badminton_cli import holdout

ROOT = Path(__file__).resolve().parents[1]


def test_actual_active_contact_and_in_bounds_landing():
    env = Badminton()
    shot = env.rollout(6.,2.7,1.85,.255)
    assert shot.valid and shot.contact and shot.active_contact and shot.scored
    assert shot.net_clearance > 0.
    assert badminton.LAND_X[0] <= shot.landing_x <= badminton.LAND_X[1]
    assert env.rollout(6.,2.7,1.85,.255) == shot


def test_passive_racket_contact_cannot_score():
    shot = Badminton().rollout(9.,2.7,2.3,.42)
    assert shot.valid and shot.contact and not shot.active_contact
    assert shot.net_clearance > 0. and shot.landing_x > 0.
    assert not shot.scored


def test_missed_shuttle_and_drag_changes_flight(monkeypatch):
    env = Badminton()
    missed = env.rollout(9.,2.9,1.45,.42)
    assert missed.valid and not missed.contact and not missed.scored
    with_drag = env.rollout(6.,2.7,1.85,.255)
    monkeypatch.setattr(badminton, "DRAG", 0.)
    no_drag = env.rollout(6.,2.7,1.85,.255)
    assert with_drag != no_drag
    assert no_drag.valid


def test_invalid_observations_and_bounded_coefficients():
    coeff = [[2.,0.,0.],[.3,0.,0.]]
    assert action(coeff,7.5,2.7) == (2.,.3)
    assert action([[5.,0.,0.],[-1.,0.,0.]],7.5,2.7) == (2.5,.08)
    for v,z in [(5.,2.7),(10.,2.7),(7.,3.),(float("nan"),2.7)]:
        with pytest.raises(ValueError):
            action(coeff,v,z)
    with pytest.raises(ValueError):
        action([[2.,0.],[.3,0.]],7.5,2.7)


def test_export_replays_independent_holdout():
    policy = json.loads((ROOT/"public/arena/badminton-policy.json").read_text())
    report = json.loads((ROOT/"reports/sports/badminton-report.json").read_text())
    assert report["policy"] == policy
    assert policy["modelSha256"] == report["modelSha256"] == digest()
    assert policy["physicsContract"] == badminton.PHYSICS_CONTRACT
    assert report["training"]["seed"] != report["cpuHoldout"]["seed"]
    assert report["backend"]["backend"] == "cpu-mujoco"
    assert "cudaHoldout" not in report
    old = report["cpuHoldout"]
    actual = holdout(Badminton(),policy["coefficients"],old["seed"],60)
    for name in ("learned","constant","uniform_random"):
        assert actual[name]["valid_trials"] == actual[name]["trials"] == 60
        assert actual[name]["scored"] == old[name]["scored"]
        assert math.isclose(actual[name]["mean_reward"],old[name]["mean_reward"],abs_tol=1e-6)
        assert np.allclose([s["speed"] for s in actual[name]["cases"]],
                           [s["speed"] for s in old[name]["cases"]])
        assert all(s["contact"] and s["active_contact"] and not s["net_hit"]
                   and s["stroke_velocity"]>.15 and s["net_clearance"]>0
                   for s in actual[name]["cases"] if s["scored"])
    assert actual["learned"]["scored"] > actual["constant"]["scored"]
    assert actual["learned"]["scored"] > actual["uniform_random"]["scored"]
