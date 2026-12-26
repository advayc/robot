# Bounded whole-body volleyball PPO reference experiment

The user-provided inspiration is [Hamilton, Nguyen and Chen's humanoid-volleyball repository](https://github.com/matthewhamilton3141/humanoid-volleyball/tree/eddac66d5a1e07e592fed6fb707476c870949a6b), whose code is MIT licensed. Its reported spike performance is the authors' result using a different trained policy, task and motions, not this simulator's result. The staged multi-player example combines recorded policies and choreography; its 4v4 browser implementation reconstructs poses and separately simulates game/ball rules. No reference video, checkpoint or motion-capture data is copied into this repository.

The upstream task uses a synthetic or motion-capture clip, a G1 motion-tracking policy over MuJoCo Warp, randomized incoming ballistic sets (reset state in the default standing task), and separate hand-contact, net, landing and posture rewards. We use only the upstream **synthetic keyframed standing** clip from the pinned public code, never its third-party MotionDecode dataset, whose license is noncommercial.

## Run one bounded Colab reference experiment

```bash
python training/volleyball_reference/colab_reference.py \
  --work /content/volleyball-reference-unique \
  --envs 32 --iterations 3 --eval-envs 32 --gpu 0
```

The folder must be new. Use a compatible Python 3.11–3.13 runtime with existing CUDA-enabled PyTorch 2.14.x and NVIDIA GPU. This runner checks both PyTorch and Warp CUDA, pins the public MIT upstream revision `eddac66d5a1e07e592fed6fb707476c870949a6b` and upstream-declared mjlab revision `447b0ed`, records the full mjlab commit, preserves the MIT license, and installs dependencies into an isolated venv reusing the existing PyTorch. The first Colab Python 3.13 attempt failed in ensurepip; the retry confirmed inherited pip in an isolated system-site venv, so this runner disables ensurepip and checks inherited pip explicitly. It does not invoke upstream install shell scripts, launch indefinite background work, upload models to cloud logging or mount Drive. The task is a model training smoke, not a solved sports policy.

1. Generate the synthetic reference through the upstream IK/kinematic conversion. This generated clip is an imitation target, not a physics claim.
2. Run the upstream no-offset setter and environment smoke. Stop on failure and preserve the output.
3. Train the whole-body PPO `Spike-G1-Easy` task, 24 steps per environment/update, 1–5 iterations, up to 64 environments, with local tensorboard and checkpoints. `flight=None` requires the inbound ball to be initialized from a ballistic reset, not teleported during gameplay.
4. Independently evaluate first attempts at seed 2719 with no checkpoint cherry-picking. Every early fall, bad contact, timeout or unfinished attempt stays in the denominator; report actual hit, landing, net and clean rates, even zero.
5. Inspect `evidence/manifest.json` with actual GPU identity, elapsed training, clip/checkpoint fingerprints and evaluation. Full logs and failures are local.

## Actual NVIDIA T4 run: failed independent policy evaluation

The reference code ran on a real Colab Tesla T4 with PyTorch 2.14.1+cu130, pinned upstream revision and exact mjlab commit `447b0edb93844cc6ea25ff1a0aab8dd8ee173730`. Only the upstream synthetic standing reference was generated. The physics smoke had three hits, zero in-zone landings and 2,000 reported net contacts; median hand–ball distance at planned contact was 0.710 m (114 samples), median setter position error 0.009 m. Solver line-search warnings were retained. Those hits do not establish reliable motion or a learned sports skill.

| Actual training run | Nominal transitions | Independent first-attempt evaluation (seed 2719, CUDA) |
| --- | ---: | --- |
| 3 PPO updates × 32 worlds × 24 steps (27.08 seconds training) | 2,304 | 0/32 hits, 0 clean, all 32 fell |
| Continue that exact checkpoint for 40 updates × 64 worlds × 24 steps | 61,440 additional | 0/32 hits, 0 clean, all 32 fell |

The initial and continued checkpoint SHA-256 fingerprints are preserved in the raw manifests. Continuation and evaluation both returned code 0, meaning the jobs completed, **not that the policy succeeded**. This outcome is the reason for a balance-first, reference-tracking curriculum and independent promotion gates rather than more unguided spike iterations. Neither failed checkpoint, actor weights nor external motion data is shipped; the live scripted physical practice remains a different controller. The exact raw [initial manifest](evidence/volleyball-reference/initial-manifest.json), [initial evaluation](evidence/volleyball-reference/initial-eval.json), [continuation manifest](evidence/volleyball-reference/continuation-manifest.json), [continuation evaluation](evidence/volleyball-reference/continuation-eval.json) and [upstream MIT terms](evidence/volleyball-reference/UPSTREAM-LICENSE.txt) are retained. The [resume script](../training/volleyball_reference/resume_reference.py), [balance-first curriculum](../training/volleyball_reference/curriculum_balance.py) and [strict export contract](../training/volleyball_reference/export_reference.py) are research infrastructure, not an independently qualified policy or a claim of successful training.

### Balance-first teacher gate (actual T4 test)

A separate static balance teacher probe on that GPU had **0/16 nominal and 0/16 perturbed** complete attempts. All 32 attempts fell and violated the envelope. Because the required teacher gate was at least 31/32 correct, the balance-stage PPO was not launched. This is a measured failed teacher gate, not a policy improvement. The [raw 32-attempt teacher measurements](evidence/volleyball-reference/teacher-probes.json) preserve pelvis heights, tilt angles, control steps and seeds 1781/1782. Further work needs a reliable compatible base locomotion controller before attempting a ball-aware residual.

Do not reuse the upstream paper/demo's performance numbers. Do not redistribute noncommercial motion captures or pretrained weights. Never deploy to physical robots.

The long-term integration target is original, reproducible synthetic reference motions in the existing model contract, explicit motion tracking and ball-contact reward terms, independently held-out skills, then a real multi-agent court. A staged or pose-replayed match is not evidence of learned live team coordination.
