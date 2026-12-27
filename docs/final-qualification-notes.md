# Qualification boundary and remaining milestones

> **Archived assessment, revision `afb458e`.** The negative results below apply to the listed controllers and test sets. Later work includes the [trained set shot](shot-training.md), [free-grip forehand](forehand-training.md) and [two games](arena.md), each with separate evaluation criteria.

This is a **source-only evidence closure**, stacked on the verified PR11 `792c9ee068c0bd6bec8b652016b6b5872e2356a9`. It does not alter application, model, asset, worker, UI or deployment code. Previous draft previews and standalone packages remain the relevant runtime deliverables. A completed engineering experiment is not the same as a qualified skill, and qualified staged practice is not a full game.

## Physical games: keep the failures

| Direction | Bounded actual result | Gate before another promotion |
|---|---|---|
| Loaded basketball movement | Four derived alternating second-step trials failed; two recentered corrections physically lifted and advanced the left foot while keeping 100% bilateral ball contact, but both touched the receiver prematurely and ended at 4/8 sender pads with .285/.343 m/s root speed. 0/6 complete. | Load-aware whole-body balance, clean recovery and repeated continuous possession under perturbations with real force/foot/contact limits; only then longer carries or pass after multiple steps. |
| Regulation-height basketball | 0/5 baskets at actual 3.05 m rim, all five captured the ball; two recover, max apex 1.819 m with fall. Near scaled hoop demonstrator remains separate. | A physically valid upward release and stable recovery in regulation geometry, then independent delivery direction, score and repeated possession. |
| Longer airborne pass | Close reference actual .04007 m forward / .108s free flight and stable catch, but no candidate reaches new ≥.15 m forward gate; all six farther controls failed even first receiver anatomical contact. | Real forward impulse, free flight and moving receiver catch under contact/force constraints; only then independently varied range. |
| Free-racket badminton wider goal residual | Actual CEM 88 training requests with qualified impacts, fixed 2/8 legal vs ten candidates 0–1/8. Selected exact fixed, 0/12 moderate and 0/8 wider legal for both; ten passive controls zero score, four actual rim impacts failed passivity; all ten recovered. | Improve physical outgoing velocity/placement without sacrificing contact, passivity or recovery on isolated development data, lock once, independent wider goals. |
| Late-face/phase feedback | Fixed 1/4 legal in development; each face, phase, combined 0/4 despite 4/4 real impact/passivity/grip/recovery. No independent requests generated because the improvement gate failed. | Stop this parameter direction. A distinct physically justified training/teacher approach needs a fresh positive development gate before independent qualification or GPU spend. |

[Loaded two-step negative](evidence/g1-loaded-multi-carry/README.md) · [Regulation hoop negative](evidence/g1-regulation-hoop/README.md) · [Long airborne pass negative](evidence/g1-long-pass/README.md) · [Side-on free racket and later wider negative](g1-badminton-side-on.md).

Volleyball, dodgeball, soccer, table tennis and prior badminton/basketball remain bounded staged actions with known physical contact and their existing independent gates. They do not yet sustain live arbitrary team play. A proper game must share a single evolving ball/shuttle, use physical own-actuation for repeated open-ended possession/receiving/returning, independently controlled opponents/teammates, complete court/rules/scoring, and recover from meaningful independent disturbances and misses. Regulation geometry, standard gravity and contact/material calibration cannot be replaced by convenient scaled geometry or cinematic pose interpolation. Failed prerequisites must remain explicit; no uncontrolled training sweep is justified merely to turn the current negative score into a positive one.

## Vision: read-only, even with a conservative margin

The original 3,200-frame native shadow pilot had zero V2 confident detector errors, but one unsafe **inert** eligibility at the actual lateral boundary: error about 5 mm. Offline recommendation was not a physical action. In a separately predeclared calibration (seed 94201–94208), accepted full-red localization errors plus half pooled pixel produced locked margin 0.08377867155825272 m. Fresh holdout (94301–94308, 3,200 actual native frames) gave prior 651/651 and new margin 584/584 true eligible, both zero unsafe/fault, 89.708% retention; no demonstrated reduction in unsafe recommendations. Both gates actually latched at first stale tick101 after being eligible. Other injected faults arrived after the latch; the synthetic state machine covers their individual transitions, not equivalent independent dynamic scene proof. The original boundary failure remains, with no retune. Both V1/V2 application selectors remain read-only. No learned action, no automatic conditional dispatch, no new general VLA claim.

[Original native pilot and failure](../reports/visual-grounding-shadow/README.md) · [Separate locked margin result](../reports/visual-shadow-margin/RESULTS.md) · [Independent future protocol](../reports/visual-grounder-v2/DYNAMIC_SHADOW_PROTOCOL.md). The next gate is an independently predeclared diverse actual dynamic WebGL bank including dedicated positive-to-each-fault transitions, boundary cases, synchronization and real independent physical constraints. Even positive offline replay would still need a separate action-specific simulation qualification and explicit authorization. No learned motion promoted by these studies.

## Flex and learned solver

The actual conventional native/WASM full-vertex flex traces pass on the same pinned source. The official NeDO code path is CUDA-only; its fused Triton path expects SM80+, while T4 is SM75. No official unmodified T4 run is qualified. The author publicly provides examples/checkpoint and source Apache-2.0, but private evaluation intent is not a confirmed distinct model/data license for every contemplated use, and nothing here clears redistribution. No checkpoint fetched, no NeDO solver run. A distinct authorized SM80+ runtime with compatible pinned software and verified rights must pass bounded procedural preflight first. Actual equal-task physics comparison then requires matched material, pins, coupling, coordinates/time, gravity and collisions, not merely similar moving fabric. [Exact source and licensing audit](nedo-qualification-plan.md).

## Reproduction and curation

The compact summaries and source scripts are included; large original rendered RGB/physics archives and raw badminton trajectory result files are retained separately, and their original exact SHA-256 inventories are included rather than falsely advertising the raw files as public. The physical basketball bounded trials are small complete actual native reports and are checked in. Independent publication-preflight recomputed all original shadow archive file hashes (18 original pilot files, 35 margin-study files), reran the original recorded-data pilot evaluator without training/retuning and checked the locked margin fault chronology. Both badminton raw manifests were checked against every exact original sealed local blob, decompressing gzip before comparing the published uncompressed sizes/hashes. See [compact evidence inventory](../reports/final-qualification-source-audit.json). No new sports physical rollout, NeDO, CUDA, browser or app build is claimed by this final source-only curation; the runtime is identical to PR11.

The prior qualified side-on contract for the two rejected teaching experiments is `reports/sports/badminton-learning/side-on/g1-side-on-badminton.json` (identical to prior public runtime contract). The four exact late-feedback development contexts are the prior `side-on-residual-pilot/train-contexts.json`; do not substitute independent seeds. Reproduction is optional separate bounded research; do not overwrite any sealed outputs. Use native MuJoCo/NumPy and the previously pinned attributed actor:

```sh
python -m training.humanoid_badminton.train_side_on_residual \
  --articulated-model reports/volleyball/receive-set/articulated-court.xml \
  --articulated-report reports/volleyball/receive-set/articulated-compatibility.json \
  --assets public/policies/unitree-g1 \
  --material reports/sports/badminton-learning/side-on/material-qualified.json \
  --qualified-bank reports/sports/badminton-learning/side-on/g1-side-on-badminton.json \
  --outdir /tmp/new-bounded-racket-residual
python -m training.humanoid_badminton.late_face_feedback \
  --articulated-model reports/volleyball/receive-set/articulated-court.xml \
  --articulated-report reports/volleyball/receive-set/articulated-compatibility.json \
  --assets public/policies/unitree-g1 \
  --material reports/sports/badminton-learning/side-on/material-qualified.json \
  --qualified-bank reports/sports/badminton-learning/side-on/g1-side-on-badminton.json \
  --development-contexts reports/sports/badminton-learning/side-on-residual-pilot/train-contexts.json \
  --outdir /tmp/new-bounded-late-feedback
```

The proposed next gates are technical prerequisites, not promises that any of the currently unqualified directions will succeed. Keep previously verified defaults and stop blind retries.
