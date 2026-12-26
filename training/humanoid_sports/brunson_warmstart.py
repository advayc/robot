"""Bounded GPU-only no-respawn PPO fine-tuning from licensed numeric Brunson actor.

Exact MIT upstream environment and weights, fresh critic and optimizer. No pickle
or hardware. The actor-normalizer moments are restored from safe format; the
original training count is not present, so a large synthetic count stabilizes
moments for the tiny pilot. All output checkpoints are numeric arrays only.
"""
from __future__ import annotations
import argparse
import functools
import hashlib
import importlib.metadata
import json
from pathlib import Path
import sys
import time

from .fetch_brunson import GITHUB_REV, HF_REV, NPZ_SHA
from .brunson_native import NumericActor
import numpy as np


def verify_upstream(root):
    manifest=json.loads((root/"source-manifest.json").read_text())
    if manifest["sourceRevision"]!=GITHUB_REV or manifest["weightRevision"]!=HF_REV:
        raise ValueError("Incorrect upstream source/weight pin")
    for row in manifest["downloadedFiles"]:
        path=(root/row["path"]).resolve()
        if root not in path.parents or hashlib.sha256(path.read_bytes()).hexdigest()!=row["sha256"]:
            raise ValueError("Source mismatch: "+row["path"])
    if hashlib.sha256((root/"policy_weights.npz").read_bytes()).hexdigest()!=NPZ_SHA:
        raise ValueError("Weight checksum mismatch")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--upstream",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--seed",type=int,default=420)
    p.add_argument("--updates",type=int,default=1,choices=range(1,9))
    args=p.parse_args()
    root=args.upstream.resolve();verify_upstream(root);args.out.mkdir(parents=True,exist_ok=True)
    original=NumericActor(root/"policy_weights.npz")
    import jax
    import jax.numpy as jnp
    if jax.default_backend()!="gpu" or not jax.devices("gpu"):
        raise RuntimeError("This pilot requires actual NVIDIA CUDA JAX; CPU fallback forbidden")
    if not hasattr(jax,"device_put_replicated"):
        def replicated(x,devices):
            return jax.device_put(jax.tree_util.tree_map(lambda a:jnp.broadcast_to(jnp.asarray(a),(len(devices),)+jnp.shape(a)),x),devices[0])
        jax.device_put_replicated=replicated
    from brax.training import types
    from brax.training.acme import running_statistics,specs
    from brax.training.agents.ppo import networks as ppo_networks
    from brax.training.agents.ppo import train as ppo
    from mujoco_playground import wrapper
    import flax
    # Only source blobs that the pinned manifest verified above may be imported.
    sys.path.insert(0,str(root))
    import dribble_env
    if Path(dribble_env.__file__).resolve()!=root/"dribble_env.py":
        raise ValueError("Wrong environment module")

    class NoRespawnDribble(dribble_env.G1Dribble):
        def reset(self,rng):
            state=super().reset(rng)
            state.metrics["task/loss_terminal"]=jnp.zeros((),jnp.float32)
            return state
        def step(self,state,action):
            # Reject replacement before physics: a previous loss cannot respawn
            # the ball in this episode. Brax may reset only after terminal done.
            state.info["respawn"]=jnp.zeros((),bool)
            result=super().step(state,action)
            lost=result.info["respawn"]
            result.info["respawn"]=jnp.zeros((),bool)
            result.metrics["task/ball_resets"]=jnp.zeros((),jnp.float32)
            result.metrics["task/loss_terminal"]=lost.astype(jnp.float32)
            return result.replace(done=jnp.maximum(result.done,lost.astype(jnp.float32)))

    # Domain-randomization pushes and artificial ball kicks are OFF. Keep the
    # source's actual model, reward terms, reset curriculum and sensor ABI.
    # Sensor noise/delay remain enabled for robustness, not claimed camera vision.
    overrides={"dr_config.enable":False,"perturb_config.enable":False,"episode_length":250}
    env=NoRespawnDribble(config=dribble_env.default_config(),config_overrides=overrides)
    evaluation=NoRespawnDribble(config=dribble_env.default_config(),config_overrides=overrides)
    envs,batch,minibatches,unroll=32,32,2,20
    steps_per_update=batch*minibatches*unroll
    steps=args.updates*steps_per_update
    provenance={"schemaVersion":1,"kind":"external-actor-warmstart-no-respawn-ppo",
        "sourceRevision":GITHUB_REV,"weightRevision":HF_REV,"inputWeightSha256":NPZ_SHA,
        "sourceAttribution":"Amogh Shrivastava / G1 Brunson; MIT. Unitree assets BSD-3-Clause.",
        "backend":"JAX GPU/MJX","devices":[str(d) for d in jax.devices("gpu")],
        "versions":{x:importlib.metadata.version(x) for x in ("jax","jaxlib","brax","mujoco","mujoco-mjx","playground")},
        "seed":args.seed,"numEnvs":envs,"numTimesteps":steps,"updatesRequested":args.updates,
        "episodeLength":250,"controlHz":50,"noRespawn":True,"critic":"fresh","optimizer":"fresh",
        "normalizer":"restored actor mean/std, synthetic count 100000000; fresh critic moments",
        "environmentOverrides":overrides,"hardwareControl":False,"externalPickle":False}
    (args.out/"configuration.json").write_text(json.dumps(provenance,indent=2)+"\n")
    print(json.dumps(provenance),flush=True)
    reset=jax.jit(env.reset)(jax.random.PRNGKey(args.seed))
    shapes=jax.tree_util.tree_map(lambda value:value.shape,reset.obs)
    if shapes["state"]!=(115,) or env.action_size!=29:
        raise ValueError("Exact external policy observation/action ABI did not match")
    ns=functools.partial(ppo_networks.make_ppo_networks,policy_hidden_layer_sizes=(512,256,128),
        value_hidden_layer_sizes=(512,256,128),policy_obs_key="state",value_obs_key="privileged_state")
    networks=ns(shapes,29,preprocess_observations_fn=running_statistics.normalize)
    template=networks.policy_network.init(jax.random.PRNGKey(args.seed+1))
    policy=flax.core.unfreeze(template)
    for i,(weight,bias) in enumerate(original.layers):
        layer=policy["params"][f"hidden_{i}"]
        if tuple(layer["kernel"].shape)!=weight.shape or tuple(layer["bias"].shape)!=bias.shape:
            raise ValueError("External tensor cannot be mapped to exact policy")
        layer["kernel"]=jnp.asarray(weight);layer["bias"]=jnp.asarray(bias)
    if isinstance(template,flax.core.FrozenDict):policy=flax.core.freeze(policy)
    normalizer=running_statistics.init_state(jax.tree_util.tree_map(lambda x:specs.Array(x.shape,jnp.dtype("float32")),reset.obs))
    mean={**normalizer.mean,"state":jnp.asarray(original.mean)}
    std={**normalizer.std,"state":jnp.asarray(original.std)}
    count=100_000_000
    normalizer=normalizer.replace(mean=mean,std=std,count=types.UInt64(hi=0,lo=count),
        summed_variance=jax.tree_util.tree_map(lambda s:s*s*count,std))
    policy_fn=ppo_networks.make_inference_fn(networks)((normalizer,policy),deterministic=True)
    rng=np.random.default_rng(args.seed+200)
    worst=0.
    for _ in range(20):
        observation=(original.mean+original.std*rng.normal(size=115)).astype(np.float32)
        action,_=policy_fn({"state":jnp.asarray(observation),"privileged_state":jnp.zeros(shapes["privileged_state"])},jax.random.PRNGKey(0))
        worst=max(worst,float(np.max(np.abs(np.asarray(action)-original.act(observation)))))
    if worst>1e-4:raise ValueError("Safe numerical warm-start parity failed")
    print("Safe NPZ -> Brax deterministic actor parity max abs error:",worst,flush=True)
    provenance["npzBraxMaxActionDelta"]=worst
    (args.out/"configuration.json").write_text(json.dumps(provenance,indent=2)+"\n")
    start=time.monotonic()
    def progress(num_steps,metrics):
        row={"steps":int(num_steps),"seconds":time.monotonic()-start}
        row.update({k:float(v) for k,v in metrics.items() if np.asarray(v).size==1 and np.isfinite(v)})
        with (args.out/"progress.jsonl").open("a") as file:file.write(json.dumps(row,allow_nan=False)+"\n")
        print(json.dumps(row,allow_nan=False),flush=True)

    # One update = 1,280 control transitions; at most 10,240 by CLI cap.
    # No restore_checkpoint_path, no pickle callback, no hardware.
    _,params,metrics=ppo.train(environment=env,eval_env=evaluation,num_timesteps=steps,
        num_envs=envs,episode_length=250,action_repeat=1,batch_size=batch,
        unroll_length=unroll,num_minibatches=minibatches,num_updates_per_batch=2,
        discounting=.97,learning_rate=1e-4,entropy_cost=.002,normalize_observations=True,
        max_grad_norm=1.,clipping_epsilon=.2,num_evals=2,num_eval_envs=4,
        deterministic_eval=True,seed=args.seed,network_factory=ns,randomization_fn=None,
        wrap_env_fn=wrapper.wrap_for_brax_training,progress_fn=progress,restore_params=(normalizer,policy,None),
        restore_value_fn=False,run_evals=True)
    weights={"obs_mean":np.asarray(params[0].mean["state"],np.float32),
        "obs_std":np.asarray(params[0].std["state"],np.float32),"n_layers":np.array(4)}
    for i in range(4):
        layer=params[1]["params"][f"hidden_{i}"]
        weights[f"w{i}"]=np.asarray(layer["kernel"],np.float32);weights[f"b{i}"]=np.asarray(layer["bias"],np.float32)
    candidate_path=args.out/"candidate.npz";np.savez(candidate_path,**weights)
    candidate=NumericActor(candidate_path,expected_sha=None)
    provenance["candidateSha256"]=candidate.sha256
    provenance["maxActorWeightDelta"]=max(float(np.max(np.abs(candidate.layers[i][0]-original.layers[i][0]))) for i in range(4))
    provenance["finalMetrics"]={k:float(v) for k,v in metrics.items() if np.asarray(v).size==1 and np.isfinite(v)}
    provenance["elapsedTrainingSeconds"]=time.monotonic()-start
    (args.out/"result.json").write_text(json.dumps(provenance,indent=2,allow_nan=False)+"\n")
    print("Candidate safe NPZ",candidate.sha256,"actor delta",provenance["maxActorWeightDelta"],flush=True)
    print("Independent native and WASM evaluation required before any deployment.",flush=True)


if __name__=="__main__":main()
