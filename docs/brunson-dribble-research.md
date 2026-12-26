# Actual humanoid basketball dribbling: external reference and retraining research

This is a **research baseline, not a shipped live dribble feature, and not a completed sports game**. It uses the genuine external pretrained G1 Brunson controller from [Amogh Shrivastava](https://github.com/AmoghShrivastava/g1-brunson/tree/ad6b8b5ee002eda437036b0c7985860c865e2786). It is not our trained policy. The independent native MuJoCo test shows real chained dribbles but the exact browser/WASM controller is not yet robust. The standard physical layup remains available separately; no current learned controller becomes a default.

## Exact source and physics

- [G1 Brunson code](https://github.com/AmoghShrivastava/g1-brunson/tree/ad6b8b5ee002eda437036b0c7985860c865e2786), MIT, Git revision `ad6b8b5ee002eda437036b0c7985860c865e2786`.
- [Author's licensed pretrained weights](https://huggingface.co/AmoghShrivastava1/g1-brunson/tree/69b3c46d09d5c7b1222fd0ff444bd19214f4dd6a), MIT model card, HF revision `69b3c46d09d5c7b1222fd0ff444bd19214f4dd6a`.
- Original Unitree robot assets are separately BSD-3-Clause, as identified in the original [third-party notices](https://github.com/AmoghShrivastava/g1-brunson/blob/ad6b8b5ee002eda437036b0c7985860c865e2786/NOTICES.md). The exact original MIT terms/notices and per-file manifest are retained in [evidence](evidence/brunson/).
- Source and model assets are retrieved on demand, with Git blob identities and SHA-256 verification. The exact 927,972-byte NPZ SHA-256 is `804ce63ae116c93725b9b1eaa5140d8f31b8ea524cf6e76b9f9d7a301ea8e7d0`. The 926,349-byte official ONNX SHA-256 is `efc4ade24b126898e95a70db25fecd434b159bcffe7c1382b616399baf804605`. No external pickle is downloaded or deserialized, and no hardware or external media are used.
- Preserve exact upstream physics/gains to reproduce policy ABI: floating G1, 29 force-limited actuators, 500 Hz physics, 50 Hz observation/action updates, physical palm collision, real gravity `-9.81 m/s²`. Upstream sphere radius 0.11925 m, mass 0.62369 kg (slightly above FIBA 620 g maximum). Do not swap in our own gain set or ball for this actor without retraining/revalidation.

The actor observes inertial readings, relative joint positions, joint velocities, previous action, a three-frame ball state history in the pelvis yaw frame, and four task cues (115 floats). It runs a 512→256→128 SiLU MLP, outputs 29 bounded actions, and applies the published per-joint target scales. The evaluation uses oracle simulated ball state, not camera perception. Each episode initializes the ball once. Afterwards only force-limited actuator targets change; the ball moves solely through gravity/contact physics. A credited cycle requires one-hand contact, a subsequent actual floor collider contact, and a later actual hand contact with a rebound apex ≥0.30 m. A crossover additionally requires the other hand, between-the-feet floor gate, and lateral travel direction. Non-hand/floor collisions do not count. No ball replacement or extrapolated flight.

## Fixed six-seed comparison

20 s maximum; seeds 1000–1002 are drops, 1003–1005 incoming starts. All cases, not just the successful examples, are retained.

| Seed | Native (seconds, cycles / crossovers) | WASM (seconds, cycles / crossovers) |
|---|---:|---:|
| 1000 | 1.494, 1 / 0 | 1.552, 1 / 0 |
| 1001 | 20.000, 55 / 55 | 3.404, 8 / 7 |
| 1002 | 20.000, 50 / 48 | 3.658, 0 / 0 |
| 1003 | 0.578, 0 / 0 | 0.578, 0 / 0 |
| 1004 | 0.604, 0 / 0 | 0.604, 0 / 0 |
| 1005 | 0.570, 0 / 0 | 0.570, 0 / 0 |
| **Total** | **106 / 103; 2/6 full** | **9 / 7; 0/6 full** |

Neutral joint targets produce zero cycles on all six paired cases, on both engines. No falls, position resets mid-episode, or actuator-range overruns. Peak measured normal forces for native seed 1001: palm 784.18 N and floor 1167.82 N; maximum yaw-independent pelvis tilt 0.4772 rad. These stiff-model peaks are simulation diagnostics, **not evidence of safe real-world actions**.

ONNXRuntime Web WASM and safe NPZ actor inference agreed to a maximum absolute action delta of 2.44×10⁻⁶ across 364 actual native observations. First reset observations exactly matched in native/WASM. Tiny numerical differences accumulate and affect contact-sensitive trajectories; the observed WASM closed-loop rollout did not replicate long native episodes. **Do not publish live browser dribbling or claim closed-loop parity**. Native recorded samples may be identified as native simulation only. No extrapolated/retimed clips as live display.

[Native raw results](evidence/brunson/native-no-respawn.json) · [WASM raw results](evidence/brunson/wasm-no-respawn.json) · [Complete source manifest](evidence/brunson/source-manifest.json)

## Separate regulation-sized ball practice court

Our original G1 court (`public/arena/g1-basketball-dribble.xml`) has our existing true hand hulls, a 0.120 m radius / 0.620 kg shell-inertia ball, gravity -9.81, a regulation-height 3.05 m hoop and 28×15 m floor rendering extent. It is distinct from the external actor's source model. The geometry is not proof of competition-ready full-size scoring or legal locomotion. FIBA ball rebound standard uses a 1.8 m underside drop and 1.035–1.085 m underside rebound; actual full native G1 world produced 1.04739 m with explicit physical floor collision. Free-flight measured acceleration at four drop heights was -9.81 m/s²; COR 0.763–0.795. See [measured calibration](evidence/brunson/regulation-ball-calibration.json).

## Training and reproduction

```sh
python -m training.humanoid_sports.fetch_brunson --out .cache/brunson-upstream
OPENBLAS_NUM_THREADS=1 python -m training.humanoid_sports.brunson_native \
  --upstream .cache/brunson-upstream --out .cache/brunson-native
node training/humanoid_sports/brunson_wasm.mjs \
  .cache/brunson-upstream .cache/brunson-native/brunson-native-no-respawn.json \
  .cache/brunson-native/brunson-wasm-no-respawn.json
python -m training.humanoid_sports.validate_dribble_world --out .cache/ball-calibration.json
```

Native and WASM tests used MuJoCo 4.2.0. The [Colab warm-start notebook](../notebooks/Brunson_warmstart.ipynb) pins the upstream matching JAX/MJX/Brax package versions and requires actual CUDA; it aborts rather than silently moving to CPU. It transfers only safe verified numeric actor tensors and observation moments, checks inference parity, and initializes fresh critic/optimizer. It wraps the actual author environment so loss becomes a terminal event rather than mid-episode respawn. It uses source rewards/curriculum with artificial pushes/kicks disabled, fixed bounded 1–8 PPO updates (1,280–10,240 control transitions), and a 20-minute timeout with durable logs. A 100M synthetic count stabilizes actor normalization moments during this small pilot because the original checkpoint count is absent. Evaluation on a distinct seed bank precedes any integration. The notebook and actual pinned API source are inspected and script syntax tested; **a successful GPU PPO run has not yet been demonstrated**, and no training outcome is claimed.

## Actual NVIDIA T4 warm-start pilot (not promoted)

The bounded warm-start notebook subsequently ran in an isolated Python 3.12 environment on a real NVIDIA Tesla T4. JAX/JAXlib 0.10.2, Brax 0.14.2, MuJoCo/MJX 3.12.0 and Playground 0.2.0 reported `cuda:0`. Exact MIT source and numeric checkpoint pins were verified; no external pickle was loaded. Numeric NPZ→Brax action delta was 1.39×10⁻⁶. A fresh critic and optimizer performed one requested PPO update across 32 worlds, for 1,280 control transitions; elapsed training 725.49 s including setup/evaluation. Maximum actor-weight change 0.0004011. Ball loss remained terminal instead of in-episode respawn.

The independent post-training CPU-native bank used that runtime's MuJoCo 3.12.0 and exact source model/ABI, not the earlier local MuJoCo 4.2.0 reproduction. All cases are retained (including neutral controls).

| Actual bank | Seeds | Credited cycles / crossovers | Full 20 s |
|---|---|---:|---:|
| External actor reproduction in this environment | 1000–1005 | 62 / 62 | 0/6 |
| Frozen external actor, independent holdout | 2000–2005 | 34 / 34 | 0/6 |
| T4 warm-start candidate, same held-out seeds | 2000–2005 | 15 / 15 | 0/6 |
| Matched neutral controls | same per bank | 0 / 0 | 0/6 |

All episodes were valid, with zero falls, zero ball respawns and zero recorded actuator-range overruns. Candidate cycle count fell from 34 to 15; it did **not** improve. The earlier native/WASM divergence is not resolved. No candidate actor tensors or private notebook/log paths are published. This confirms an actual GPU training path and preserves the failed held-out comparison, not learned continuous dribbling.

[Exact result](evidence/brunson-t4/result.json) · [Actual numerical progress](evidence/brunson-t4/progress.jsonl) · [All native evaluation episodes and raw-log checksums](evidence/brunson-t4/native-paired-evaluation.json). The source owner's original archive remains separate; `python scripts/summarize_brunson_gpu.py SOURCE_LOG_FOLDER OUTPUT_JSON` reproduces the path-free summary. The failed candidate is not bundled or enabled. No hardware deployment.
