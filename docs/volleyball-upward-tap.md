# Exploratory vertical-release curriculum

![Editable material sensitivity and upward release gate](../public/media/diagrams/volley-upward-tap.svg)

[Excalidraw source](../public/media/diagrams/volley-upward-tap.excalidraw)

[Independent measured summary](../reports/volleyball/arm-balance/summary.json) · [Raw matched trials](../reports/volleyball/arm-balance/dex_material_holdout.jsonl) · [Second-contact failures](../reports/volleyball/arm-balance/dex_second_release.jsonl)

A separate native research slice of the [source-derived articulated G1 model](articulated-volley.md). The original 29-channel learned velocity actor and independent 14 finger servos remain live; no changes to the published court, base model or its material. Inertia, real contacts, Earth gravity, original force limits and 5 ms integration are retained. The passive incoming ball is reset once before play.

Higher bilateral arm targets remain unstable. A staggered one-arm preparation can physically raise the right palm above 1.0 m with low root drift. A tighter wrist-roll sweep finds a near-horizontal real palm, normal vertical component .988 and root drift .063 m. Prior dynamic task-space IK attempts did not qualify stable operation. The chosen first material-sensitivity nominal preparation has measured palm height 1.037 m, normal vertical component .941, root drift .0164 m. This is still a low standing practice exercise, not a regulation-net jump/set.

## Separate material sensitivity, not a certified hand model

The baseline source-model default palm contact often remains engaged 100–200 ms and exits downward. A bounded sensitivity experiment uses explicit ball-to-articulated-palm/finger pairs with direct stiffness/damping (`solref=-35000 -22`, solimp `.95 .99 .001`, friction `.7 .7 .015 .001 .001`). These parameters are inspired by the separate 5 ms ball-floor rebound fit, **not an externally calibrated hand contact material**, and must not be promoted into regulation gameplay or described as validated human-hand restitution. The original ball-floor peak-force mismatch is still documented. Other stiffness/damping configurations and their failures are retained. The candidate physically shortens hand interaction to ~15ms in a representative nominal case, with actual free-flight acceleration −9.81 m/s².

Sixteen independently seeded perturbations of the same reset and exact matched fixed/active schedules produce:

| Measured result | Active | Fixed |
|---|---:|---:|
| Clean upward release gate | 16/16 | 15/16 |
| Median initial free-flight vertical velocity | .986 m/s | .619 m/s |
| Median apex gain over release | .052 m | .021 m |
| Median horizontal release speed | .776 m/s | .655 m/s |
| Upright recovery | 16/16 | 16/16 |

The gate requires real palm/finger contact, no overlap or body/net/floor fault before first free flight, upward release >.5 m/s, at least 100 ms contiguous free-flight evidence with −9.81 m/s² acceleration, apex gain >.01 m and recovery. Actual active control increases vertical release but also lateral speed. This is a small, repeatable upward contact under an **uncalibrated experimental material**, not a full set, not a learned ball-aware player. Forty-eight contact-triggered second arm schedules produced **0 clean second contacts before floor**. Two additional 30-case vertical and fade schedules also failed every recovery gate (60/60 failed). All attempts remain recorded; no claims of sustained play.

Run the pinned source experiments from repo root using `ROBOT_G1_POLICY_DIR=public/policies/unitree-g1` and `PYTHONPATH=.`:

```bash
python scripts/volleyball_research/dex_material_sensitivity.py
python scripts/volleyball_research/dex_material_holdout.py
python scripts/volleyball_research/dex_second_release.py
```

The next useful gates are a larger measured vertical impulse, smaller lateral release velocity, and independently qualified second upward contact, with a physically justified ball/palm material. Full-height jumping, team exchanges, GPU PPO and browser rollout remain separate tasks. No physical hardware control.
