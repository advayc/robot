# Exact two-stage G1 dribble: GPU validation and bounded training

The earlier [regulation-ball CEM](regulation-dribble-curriculum.md) showed one physical dribble cycle in 17/20 calibrated held-out cases; a separate second-stage controller learned 2/20 two-cycle returns. This follow-on preserves the exact fixed first stage and only changes the adaptive rebound controller after a genuine initial physical floor contact. It does not modify the initial feed, original actuator limits, ball geometry, collision model, gravity, or any native scoring/termination gates. No respawns or hidden state updates.

## Independent CPU/WASM oracle before CUDA

Two new predeclared banks use independent seeds 1120–1131 and 1160–1171, respectively, beyond the original chain training/holdout. The standard bank samples initial ball position ±6 mm and initial vertical speed ±0.08 m/s; the enlarged stress bank doubles both perturbations. Each controller is evaluated against every paired reset. Actual native MuJoCo 4.2.0 and actual MuJoCo WASM (including actual Jacobian and actual contact forces) agree on **all 48/48 physical cycle counts**.

| Bank | Frozen first-stage controller | Separate two-stage controller | Native/WASM paired cycle agreement |
|---|---:|---:|---:|
| Calibrated (12 cases/policy) | 11 cycles, 0 chains | 12 cycles, 1 case with two | 24/24 |
| Enlarged stress (12 cases/policy) | 11 cycles, 0 chains | 14 cycles, 3 cases with two | 24/24 |

All 48 cases on each engine valid, zero falls/respawns. Both stages have 11/12 cases completing at least one cycle in each bank. The additional cycles are meaningful but sparse; no full-duration trial or sustained dribble. [Native all-case oracle](evidence/regulation-dribble/chain-oracle-native.json) · [Actual WASM all-case oracle](evidence/regulation-dribble/chain-oracle-wasm.json).

## CUDA qualification and bounded learning

`g1_dribble_warp.py` now implements the actual adaptive contact-triggered stage switch in a batch of real MuJoCo Warp models. It uses the same fixed first-phase servo targets, physical ball/hand position feedback and Jacobian, actual contact-force extraction, lateral interception, follow-through and predicted rebound timing. Its device-side phase switch changes **only controller parameters** after the actual first floor contact, never the physical state. No CPU fallback. CPU support API agreement was previously measured. The actual NVIDIA end-to-end result is recorded below.

The new CLI defaults to a **probe, no new GPU training**, comparing native and CUDA outcomes on four fixed cases per controller and bank (16 actual GPU trials). A separate explicit 1–2 generation GPU CEM is only allowed with an actual prior report whose controller/model identity, force/validity checks and cycle-count agreement (≥75% on each paired group, no automatic promotion) pass. Each generation tests four bounded rebound-stage proposals over four training seeds. A fresh independent native/CUDA calibrated and enlarged-stress pair is evaluated afterwards. A candidate may be worse; no browser/default policy promotion follows a GPU result alone. Use actual WASM replay on the candidate and a fresh holdout.

```sh
python -m training.humanoid_sports.g1_dribble_chain_oracle \
  --chain-report docs/evidence/regulation-dribble/chain-cem.json \
  --out .cache/chain-oracle.json
node training/humanoid_sports/g1_dribble_chain_wasm.mjs \
  public/arena/g1-basketball-dribble.xml .cache/chain-oracle.json .cache/chain-wasm.json
# NVIDIA CUDA only, first actual paired probe:
python -m training.humanoid_sports.g1_dribble_chain_warp \
  --oracle .cache/chain-oracle.json --out .cache/chain-CUDA-probe.json --cases 4 --generations 0
# Optional AFTER a credible measured probe:
python -m training.humanoid_sports.g1_dribble_chain_warp \
  --oracle .cache/chain-oracle.json --out .cache/chain-CUDA-candidate.json \
  --cases 4 --generations 1 --prior-probe .cache/chain-CUDA-probe.json
```

## Recorded Tesla T4 run (bounded; no promotion)

Actual Google Colab Tesla T4, CUDA MuJoCo Warp 1.20.1, MuJoCo 4.2.0 and Torch 2.14.1+cu130, executed the eager solver using the exact source/model in the [source manifest](evidence/regulation-dribble/t4/source-manifest.json). The [raw zero-generation probe](evidence/regulation-dribble/t4/probe.json) agreed with native CPU on 16/16 paired cycle counts (four cases per fixed/two-stage controller in each calibrated/wider-stress group). Every group scored three single cycles out of four; no doubles or full-duration episodes. All were valid, with zero falls, respawns or actuator-force-limit excess.

The [raw one-generation CEM report](evidence/regulation-dribble/t4/candidate.json) contains 20 physical CUDA training/selection worlds: four baseline seeds plus four proposals on the same four seeds. It retained the identical existing 14 rebound-stage parameters; none of the new proposals beat the baseline. A repeat paired native/CUDA holdout on the same calibration and stress subset again matched 16/16, unchanged outcomes. These holdout seeds were excluded from training, but reused the prior probe subset rather than constituting an independent fresh post-selection bank. Cold first eager GPU batch took 413.37 seconds including kernel startup; subsequent probe batches were 11.79–14.57 seconds. Do not interpret this as a CPU/GPU speed comparison.

This is actual bounded CUDA training/evaluation-path evidence, **not a sustained dribble, gameplay improvement, fresh large holdout, or new browser/default policy**. The stronger prior native/WASM all-case oracle remains separate; no candidate binary or private run data is published.

Exact SHA-256: probe `c8536e33d3a802467c7078ff3c746c928834e6df308968628a9d26ea9f8c476c`; candidate `6fa65bc7d4b70c2ac21050d9a0ec4812dfc675c5aba46023504af8bba08a06c1`; source manifest `1e385c43126642bb3fba0a3bcccabd331763aef4dbf9c605ab693e8f8e61b066`.
