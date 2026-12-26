"""Small inspectable PPO implementation with correct terminal/time-limit GAE."""
from __future__ import annotations

from dataclasses import dataclass

import torch


@dataclass
class PPOConfig:
    horizon: int = 256
    gamma: float = .99
    gae_lambda: float = .95
    clip: float = .2
    value_coef: float = .5
    entropy_coef: float = .001
    max_grad_norm: float = .5
    epochs: int = 4
    minibatch: int = 256
    target_kl: float = .025


def advantages(reward, value, next_value, done, terminal, gamma=.99, lam=.95):
    # At a time limit bootstrap from its *final observation*, not the reset state.
    # A true terminal has zero bootstrap; neither boundary propagates advantage
    # into the next episode's trajectory.
    result = torch.zeros_like(reward)
    last = torch.zeros_like(reward[-1])
    for i in reversed(range(reward.shape[0])):
        delta = reward[i] + gamma*next_value[i]*(~terminal[i]) - value[i]
        last = delta + gamma*lam*(~done[i])*last
        result[i] = last
    return result


def ppo_update(env, model, optimizer, config, obs):
    device = obs.device
    states, latent, log_prob, reward, value, next_value, done, terminal = [], [], [], [], [], [], [], []
    episodes = []
    with torch.no_grad():
        for _ in range(config.horizon):
            states.append(obs)
            dist = model.distribution(obs)
            sampled = dist.sample()
            latent.append(sampled)
            log_prob.append(dist.log_prob(sampled).sum(1))
            value.append(model.value(obs))
            obs, rew, boundary, info = env.advance(model.controls(sampled))
            reward.append(rew)
            next_value.append(model.value(info["terminal_obs"]))
            done.append(boundary)
            terminal.append(info["terminal"])
            episodes.extend(info["returns"])
        reward, value, next_value, done, terminal = [torch.stack(x) for x in
                                                    (reward, value, next_value, done, terminal)]
        adv = advantages(reward, value, next_value, done, terminal, config.gamma, config.gae_lambda)
        returns = (adv + value).flatten()
        adv = adv.flatten()
        adv = (adv-adv.mean()) / adv.std(unbiased=False).clamp_min(1e-8)
        states = torch.stack(states).flatten(0, 1)
        latent = torch.stack(latent).flatten(0, 1)
        log_prob = torch.stack(log_prob).flatten()
    stats, kl = [], 0.0
    stop = False
    for _ in range(config.epochs):
        for indices in torch.randperm(len(returns), device=device).split(config.minibatch):
            dist = model.distribution(states[indices])
            # Log prob of the pre-tanh Gaussian; the fixed bijection's Jacobian
            # cancels in both ratios, including the action scaling.
            new_log = dist.log_prob(latent[indices]).sum(1)
            lr = new_log-log_prob[indices]
            ratio = lr.exp()
            approx_kl = ((ratio-1)-lr).mean().detach().item()
            if approx_kl > config.target_kl:
                stop = True
                break
            pol_loss = -torch.minimum(ratio*adv[indices], ratio.clamp(
                1-config.clip, 1+config.clip)*adv[indices]).mean()
            val_loss = .5 * (model.value(states[indices])-returns[indices]).square().mean()
            entropy = dist.entropy().sum(1).mean()
            loss = pol_loss + config.value_coef*val_loss - config.entropy_coef*entropy
            if not bool(torch.isfinite(loss)):
                raise FloatingPointError("Non-finite PPO loss")
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), config.max_grad_norm)
            optimizer.step()
            stats.append([pol_loss.detach().item(), val_loss.detach().item(), approx_kl])
        if stop:
            break
    kl = max((s[2] for s in stats), default=0.)
    return obs, dict(
        mean_step_reward=reward.mean().item(),
        mean_episode_return=sum(episodes)/len(episodes) if episodes else None,
        completed_episodes=len(episodes),
        terminal_fraction=terminal.float().mean().item(),
        policy_loss=sum(s[0] for s in stats)/len(stats) if stats else None,
        critic_loss=sum(s[1] for s in stats)/len(stats) if stats else None,
        max_approx_kl=kl,
        minibatches=len(stats),
    )
