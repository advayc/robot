"""Learned locomotion contract and actual CPU rollout tests."""
import numpy as np
import pytest

torch = pytest.importorskip("torch")
pytest.importorskip("mujoco")
from locomotion.env import Environments, ROBOTS, load_spec, observation, tensor
from locomotion.policy import ActorCritic
from locomotion.ppo import PPOConfig, advantages, ppo_update


@pytest.mark.parametrize("robot", ROBOTS)
def test_actual_models_and_observation_abi(robot):
    spec = load_spec(robot)
    p = tensor(spec.qpos0, "cpu").reshape(1, -1)
    v = torch.zeros((1, spec.model.nv))
    command = tensor([[spec.speed_scale, 0, 0]], "cpu")
    obs = observation(spec, p, v, command, torch.zeros(1))
    assert obs.shape == (1, 15 + 2*spec.model.nu)
    assert torch.allclose(obs[:, -5:], tensor([[1, 0, 0, 0, 1]], "cpu"))
    assert spec.manifest()["jointNames"] == spec.joint_names
    assert len(set(spec.qpos_indices)) == len(set(spec.dof_indices)) == spec.model.nu
    actor = ActorCritic(spec)
    with torch.no_grad():
        x = actor(obs)
        assert x.shape == (1, spec.model.nu)
        assert torch.isfinite(x).all()
        assert torch.all(x >= tensor(spec.minimum, "cpu"))
        assert torch.all(x <= tensor(spec.maximum, "cpu"))


def test_yaw_neutral_observation():
    spec = load_spec("biped")
    p = tensor(np.tile(spec.qpos0, (2, 1)), "cpu")
    # Both robots are upright; second robot faces +Y with world velocity +Y.
    p[0, 3:7] = tensor([1, 0, 0, 0], "cpu")
    p[1, 3:7] = tensor([2**-.5, 0, 0, 2**-.5], "cpu")
    v = torch.zeros((2, spec.model.nv))
    v[0, 0] = spec.speed_scale
    v[1, 1] = spec.speed_scale
    cmd = torch.zeros((2, 3))
    x = observation(spec, p, v, cmd, torch.zeros(2))
    assert torch.allclose(x[0], x[1], atol=1e-6)


def test_gae_distinguishes_timeout_and_terminal():
    r = tensor([[1], [1], [1], [1]], "cpu")
    v = tensor([[0.5], [0], [0], [0]], "cpu")
    nv = tensor([[0], [3], [99], [100]], "cpu")
    done = torch.tensor([[False], [True], [True], [False]])
    terminal = torch.tensor([[False], [False], [True], [False]])
    a = advantages(r, v, nv, done, terminal, gamma=.5, lam=.5)
    assert torch.allclose(a, tensor([[1.125], [2.5], [1], [51]], "cpu"))


def test_ppo_updates_real_mujoco_feedback_and_resume_boundary():
    torch.set_num_threads(1)
    torch.manual_seed(19)
    spec = load_spec("quad")
    model = ActorCritic(spec)
    model.warmstart(spec)
    env = Environments(spec, 2, "cpu", modes=["forward"], episode_seconds=.1)
    opt = torch.optim.Adam([p for p in model.parameters() if p.requires_grad], lr=1e-3)
    before = model.feedback[-1].weight.detach().clone()
    try:
        obs, metrics = ppo_update(env, model, opt, PPOConfig(horizon=16, minibatch=16, epochs=2), env.observe())
    finally:
        env.close()
    assert torch.isfinite(obs).all()
    assert metrics["completed_episodes"] >= 2
    assert metrics["minibatches"] > 0
    assert not torch.equal(before, model.feedback[-1].weight)
    assert not model.prior.weight.requires_grad


def test_explicit_cuda_does_not_silently_fallback():
    from locomotion.cli import set_device
    if not torch.cuda.is_available():
        with pytest.raises(RuntimeError, match="no CUDA"):
            set_device("cuda:0")


def test_configurable_reward_modifies_real_rollout_without_changing_physics():
    from locomotion.env import REWARD_DEFAULTS, reward_weights
    with pytest.raises(ValueError):
        reward_weights({**REWARD_DEFAULTS, "linear": float("nan")})
    with pytest.raises(ValueError):
        reward_weights({**REWARD_DEFAULTS, "linear": 0, "yaw": 0, "upright": 0})
    spec = load_spec("quad")
    a = Environments(spec, 1, "cpu", seed=12, modes=["stand"], randomize=False)
    b = Environments(spec, 1, "cpu", seed=12, modes=["stand"], randomize=False,
                     reward={**REWARD_DEFAULTS, "upright": 1.8})
    try:
        targets = tensor(spec.neutral, "cpu").reshape(1, -1)
        oa, ra, da, _ = a.advance(targets)
        ob, rb, db, _ = b.advance(targets)
        assert torch.allclose(oa, ob)
        assert torch.equal(da, db)
        assert not bool(da.any())
        assert (rb - ra).item() == pytest.approx(1.0, abs=.02)
    finally:
        a.close()
        b.close()
