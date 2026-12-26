"""Train a goal-conditioned physical shot policy with the cross-entropy method.

The contextual bandit chooses one bounded motor command per attempt. CEM learns
polynomial coefficients from measured physics rewards; no analytical projectile
formula or shot lookup table computes powers. Exported inference is portable JSON.
"""
from __future__ import annotations

import argparse
from dataclasses import asdict
import json
from pathlib import Path
import time

import numpy as np

from .env import (CpuBasketball, DISTANCE_MIN, DISTANCE_MAX, CLEARANCE,
                  digest, policy_power)

INITIAL = np.array([.5, 0., 0.])


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=2, allow_nan=False)+"\n")
    temporary.replace(path)


def analyze(trials):
    return {"scored": sum(s.scored for s in trials), "trials": len(trials),
            "contact_trials": sum(s.contact for s in trials),
            "valid_trials": sum(s.valid for s in trials),
            "mean_reward": float(np.mean([s.reward for s in trials])),
            "mean_crossing_error_m": float(np.mean([
                s.crossing_error if s.crossing_error is not None else 3.0 for s in trials])),
            "cases": [asdict(s) for s in trials]}


def held_out(coeffs, seed, trials, backend=None):
    env = backend or CpuBasketball()
    rng = np.random.default_rng(seed)
    # Independent continuous distances, not recycled optimization contexts.
    xs = rng.uniform(DISTANCE_MIN, DISTANCE_MAX, size=trials)
    return {"backend": env.metadata, "seed": seed,
            "learned": analyze(env.batch(xs, [policy_power(coeffs, x) for x in xs])),
            "constant": analyze(env.batch(xs, np.full(trials, INITIAL[0]))),
            "uniform_random": analyze(env.batch(xs, rng.uniform(0, 1, size=trials)))}


def train(args):
    if not 1 <= args.iterations <= 200 or not 8 <= args.population <= 256 or not 4 <= args.contexts <= 64:
        raise ValueError("Iteration/population/context limits exceeded")
    if not 8 <= args.holdout <= 1000:
        raise ValueError("Holdout trials must be 8–1000")
    if args.seed == args.holdout_seed:
        raise ValueError("Training and holdout seeds must differ")
    if args.backend == "warp":
        from .warp_env import WarpBasketball
        env = WarpBasketball()
    else:
        env = CpuBasketball()
    rng = np.random.default_rng(args.seed)
    # Fixed training and validation distances intentionally exclude the final holdout.
    train_x = np.linspace(DISTANCE_MIN, DISTANCE_MAX, args.contexts)
    # Validation is an interleaving of the fixed training points; no RNG reuse.
    validation_x = (train_x[:-1]+train_x[1:])/2
    mean, std = INITIAL.copy(), np.array([.12, .05, .035])
    best = INITIAL.copy()
    best_quality = float(np.mean([s.reward for s in env.batch(
        validation_x, [policy_power(best, x) for x in validation_x])]))
    start = time.monotonic()
    history = []
    for iteration in range(args.iterations):
        candidates = rng.normal(mean, std, size=(args.population, 3))
        candidates[:2] = (mean, best)
        xs = np.tile(train_x, args.population)
        controls = [policy_power(c, x) for c in candidates for x in train_x]
        results = env.batch(xs, controls)
        rewards = np.array([s.reward for s in results]).reshape(args.population, -1).mean(axis=1)
        elite_idx = np.argsort(-rewards, kind="stable")[:max(2, args.population//5)]
        elite = candidates[elite_idx]
        mean = .2*mean+.8*elite.mean(axis=0)
        std = np.maximum(.001, .2*std+.8*elite.std(axis=0))
        # Select only using validation contexts; never optimize against holdout.
        val_candidates = [mean, *elite[:3]]
        val_x = np.tile(validation_x, len(val_candidates))
        vals = env.batch(val_x, [policy_power(c, x) for c in val_candidates for x in validation_x])
        quality = np.array([s.reward for s in vals]).reshape(len(val_candidates), -1).mean(axis=1)
        index = int(np.argmax(quality))
        if quality[index] > best_quality:
            best_quality, best = float(quality[index]), val_candidates[index].copy()
        history.append({"iteration": iteration+1, "mean_train_reward": float(rewards.mean()),
                        "best_train_reward": float(rewards.max()), "best_validation_reward": best_quality,
                        "rollouts": len(results)+len(vals)})
        print(json.dumps(history[-1]), flush=True)

    manifest = {"schemaVersion": 1, "kind": "basketball-shot-policy", "modelSha256": digest(),
                "method": "cross-entropy-contextual-bandit", "coefficients": best.tolist(),
                "observation": {"name": "hoopDistanceMeters", "min": DISTANCE_MIN,
                                "max": DISTANCE_MAX, "center": 2.6, "scale": .4},
                "action": {"name": "shot_motor", "min": 0., "max": 1.},
                "trainingBackend": env.metadata,
                "scoringRadiusMeters": CLEARANCE}
    policy_file = args.out/"basketball-policy.json"
    write(policy_file, manifest)
    # Evaluate *exported* coefficients independently in the reference CPU engine.
    exported = json.loads(policy_file.read_text())
    reference = held_out(exported["coefficients"], args.holdout_seed, args.holdout)
    report = {"schemaVersion": 1, "kind": "basketball-shot-evaluation", "modelSha256": digest(),
              "policy": exported, "elapsedSeconds": round(time.monotonic()-start, 3),
              "training": {"seed": args.seed, "contexts": train_x.tolist(),
                           "validationContexts": validation_x.tolist(), "population": args.population,
                           "iterations": args.iterations, "initialCoefficients": INITIAL.tolist(),
                           "history": history, "initialValidationRollouts": len(validation_x),
                           "totalRollouts": len(validation_x)+sum(h["rollouts"] for h in history)},
              "cpuHoldout": reference}
    if args.backend == "warp":
        report["cudaHoldout"] = held_out(exported["coefficients"], args.holdout_seed, args.holdout, env)
    write(args.out/"basketball-report.json", report)
    print(f"CPU holdout: learned {reference['learned']['scored']}/{args.holdout}, "
          f"constant {reference['constant']['scored']}/{args.holdout}, random "
          f"{reference['uniform_random']['scored']}/{args.holdout}", flush=True)


def evaluate(args):
    policy = json.loads(args.policy.read_text())
    if policy.get("kind") != "basketball-shot-policy" or policy.get("schemaVersion") != 1:
        raise ValueError("Unsupported policy schema")
    if policy.get("modelSha256") != digest():
        raise ValueError("Policy was not trained against this exact model")
    if not 8 <= args.holdout <= 1000:
        raise ValueError("Holdout trials must be 8–1000")
    coeffs = policy["coefficients"]
    policy_power(coeffs, 2.6)
    if args.backend == "warp":
        from .warp_env import WarpBasketball
        backend = WarpBasketball()
    else:
        backend = CpuBasketball()
    report = held_out(coeffs, args.holdout_seed, args.holdout, backend)
    write(args.out, {"schemaVersion": 1, "modelSha256": digest(),
                     "policy": policy, "holdout": report})
    print(f"{report['backend']['backend']} evaluation: "
          f"{report['learned']['scored']}/{args.holdout} learned baskets", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    command = sub.add_parser("train")
    command.add_argument("--backend", choices=["cpu", "warp"], default="cpu")
    command.add_argument("--iterations", type=int, default=12)
    command.add_argument("--population", type=int, default=24)
    command.add_argument("--contexts", type=int, default=9)
    command.add_argument("--holdout", type=int, default=60)
    command.add_argument("--seed", type=int, default=7)
    command.add_argument("--holdout-seed", type=int, default=8917)
    command.add_argument("--out", type=Path, default=Path("artifacts/sports"))
    check = sub.add_parser("evaluate")
    check.add_argument("--policy", type=Path, default=Path("public/arena/basketball-policy.json"))
    check.add_argument("--backend", choices=["cpu", "warp"], default="cpu")
    check.add_argument("--holdout-seed", type=int, default=8917)
    check.add_argument("--holdout", type=int, default=60)
    check.add_argument("--out", type=Path, default=Path("artifacts/sports/evaluation.json"))
    args = parser.parse_args()
    (train if args.command == "train" else evaluate)(args)


if __name__ == "__main__":
    main()
