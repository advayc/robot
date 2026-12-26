"""Physical basketball model, portable policy and held-out evidence checks."""
import json
import math
from pathlib import Path

import numpy as np
import pytest

from sports.env import CpuBasketball, XML, policy_power, digest, summarize
from sports.cli import held_out

ROOT = Path(__file__).resolve().parents[1]


def test_model_power_changes_real_shot():
    env = CpuBasketball()
    # A failed low-power shot and the successful calibrated shot share the same reset.
    low, scored = env.batch([2.6, 2.6], [.2, .5])
    assert low.valid and scored.valid
    assert low.contact and scored.contact
    assert not low.scored and scored.scored
    assert low.peak_height < scored.peak_height
    assert low.crossing_error is None
    assert scored.crossing_error <= .157
    assert env.rollout(2.6, .5) == scored


def test_contact_and_radius_are_required():
    assert not summarize(2.6, .5, False, 0., 3., 300, True).scored
    assert not summarize(2.6, .5, True, .18, 3., 300, True).scored
    assert not summarize(2.6, .5, True, 0., 3., 300, False).scored
    assert summarize(2.6, .5, True, .12, 3., 300, True).scored


@pytest.mark.parametrize("x", [2.19, 3.01, float("inf"), float("nan")])
def test_reject_unsupported_distance(x):
    with pytest.raises(ValueError):
        policy_power([.5, 0., 0.], x)


@pytest.mark.parametrize("coeffs", [[.1, .5], [0., 0., 0., 0.], [0., float("nan"), 0.]])
def test_reject_invalid_coefficients(coeffs):
    with pytest.raises(ValueError):
        policy_power(coeffs, 2.6)


def test_policy_power_is_bounded():
    assert policy_power([4., 0., 0.], 2.6) == 1.
    assert policy_power([-4., 0., 0.], 2.6) == 0.


def test_export_replays_exact_reference_holdout():
    policy = json.loads(XML.with_name("basketball-policy.json").read_text())
    report = json.loads((ROOT/"reports/sports/basketball-report.json").read_text())
    assert policy == report["policy"]
    assert report["modelSha256"] == policy["modelSha256"] == digest()
    assert policy["trainingBackend"]["backend"] == "cpu-mujoco"
    assert "cudaHoldout" not in report
    assert report["training"]["seed"] != report["cpuHoldout"]["seed"]
    assert report["training"]["totalRollouts"] == 2984
    repeat = held_out(policy["coefficients"], report["cpuHoldout"]["seed"], 60)
    for name in ("learned", "constant", "uniform_random"):
        old, new = report["cpuHoldout"][name], repeat[name]
        assert new["trials"] == new["valid_trials"] == new["contact_trials"] == 60
        assert new["scored"] == old["scored"]
        assert math.isclose(new["mean_reward"], old["mean_reward"], abs_tol=1e-6)
        assert math.isclose(new["mean_crossing_error_m"], old["mean_crossing_error_m"], abs_tol=1e-6)
        assert np.allclose([s["distance"] for s in old["cases"]],
                           [s["distance"] for s in new["cases"]])
    assert repeat["learned"]["scored"] == 60
    assert repeat["learned"]["scored"] > repeat["constant"]["scored"]
    assert repeat["learned"]["scored"] > repeat["uniform_random"]["scored"]


def test_t4_evidence_preserves_cpu_policy_and_separate_pilot():
    import hashlib
    evidence = ROOT / "reports/sports"
    files = {
        "basketball-t4-cpu-policy-evaluation.json": "c26e87d7c04d344a8b6b798e7057657551ce6a60b2eb9001ddef31f829041b5b",
        "basketball-t4-training-pilot-report.json": "944cb903790fc548d55b6c60002760d8adf0a53a021192e388ef602b8ec1581f",
        "basketball-t4-training-pilot-policy.json": "71ce503463bdbd407d7da8a94a227043c9bb7b7ba49516a339373c7f08e9a3ea",
    }
    for filename, sha in files.items():
        assert hashlib.sha256((evidence / filename).read_bytes()).hexdigest() == sha
    existing = json.loads(XML.with_name("basketball-policy.json").read_text())
    gpu_eval, pilot, pilot_policy = [json.loads((evidence / f).read_text()) for f in files]
    assert gpu_eval["policy"] == existing
    assert existing["trainingBackend"]["backend"] == "cpu-mujoco"
    assert gpu_eval["holdout"]["seed"] == 9317
    assert gpu_eval["holdout"]["backend"]["device"] == "Tesla T4"
    assert gpu_eval["holdout"]["learned"]["scored"] == 12
    assert pilot_policy == pilot["policy"] and pilot_policy != existing
    assert pilot_policy["trainingBackend"]["backend"] == "cuda-mujoco-warp"
    assert pilot["modelSha256"] == gpu_eval["modelSha256"] == digest()
    assert pilot["training"]["totalRollouts"] == 85
    assert pilot["training"]["iterations"] == 2
    for name in ("cpuHoldout", "cudaHoldout"):
        assert [pilot[name][k]["scored"] for k in ("learned", "constant", "uniform_random")] == [9, 10, 2]
        assert all(pilot[name][k]["contact_trials"] == pilot[name][k]["valid_trials"] == 12 for k in ("learned", "constant", "uniform_random"))
    repeat = held_out(pilot_policy["coefficients"], pilot["cpuHoldout"]["seed"], 12)
    assert [repeat[k]["scored"] for k in ("learned", "constant", "uniform_random")] == [9, 10, 2]
