# Two physical upward taps with measured recovery

![Two actual upward contacts and physical gates](../public/media/diagrams/volley-two-taps.svg)

[Editable Excalidraw](../public/media/diagrams/volley-two-taps.excalidraw) · [Measured summary](../reports/volleyball/two-upward-taps/summary.json) · [First tap held out](../reports/volleyball/two-upward-taps/dex_vertical_holdout.jsonl) · [Audited paired second-tap bank](../reports/volleyball/two-upward-taps/dex_two_holdout_audited.json)

This is a **single-player, low-height self-practice exercise with two consecutive palm taps**, not a legal regulation volleyball rally, no team competition or licensed sport policy. It uses the original licensed G1 learned-balance ABI, actual source-derived 43-actuator articulated hand model and separate **uncalibrated exploratory ball/palm compliance** (`solref=-35000 -22`; not the official ball-hand standard), as in [the initial upward tap sensitivity](volleyball-upward-tap.md). Nothing is changed in the validated regulation-size ball or production court. The original 5 ms gravity and source force limits remain. No ball state changes after reset.

The real near-horizontal palm preparation reaches z1.006 m with vertical palm-normal component .988 and root drift .063 m. Direct or residual-fade-only recovery fails under this higher preparation. Instead the physical arm correction fades back to the original learned action while the actor performs bounded actual walking back toward observed initial pelvis position. This is not a pelvis reset. In a 30-case calibration bank, 15 recover. Original height/tilt/force limits and final position/velocity recovery remain unchanged; longer actual recovery allows real steps.

## Strong single-tap evidence

Sixteen new independent perturbations (seed 39017) compare active arm motion to matched fixed-arm control under the same actual learned recovery. The stronger gate requires real non-overlapping contact, release vertical velocity >1.2 m/s, horizontal speed <.5 m/s, apex gain >.07 m, ≥100 ms clean gravity flight without non-hand contact, and original recovery.

| Measure | Active | Matched fixed |
|---|---:|---:|
| Strong upward tap gate | 15/16 | 0/16 |
| Median upward release | 1.445 m/s | .662 m/s |
| Median horizontal release | .377 m/s | .184 m/s |
| Median apex increase | .110 m | .024 m |
| Recovered | 16/16 | 16/16 |

The one rejected active case has lateral speed just above .5m/s, preserved rather than loosened. This shows robust *first-tap* benefit within this experimental material and narrow preparation, not a trained set.

## Second-tap feasibility and strict independent gate

Contact-triggered second arm motion observes actual first release, then repositions outward and actively lifts the palm. Initial 24 second-motion candidates all failed recovery. Fading the correction immediately after the actual second release and letting the original actor walk back produces 31/32 recovered cases in a separate calibration bank; recovery alone does not qualify two taps.

One true clean nominal sequence:

- First palm/index contact solver steps 32–34, actual initial free-flight vertical speed 1.530716 m/s, first apex gain .123270 m; contiguous free-flight ticks 35–88 (54 samples); measured acceleration −9.81 m/s².
- Second physical palm contact steps 89–91, independent flight ticks 92–216, vertical speed 1.231397 m/s, release center z1.227006 m and apex z1.307382 m (gain .080375 m), first floor at step 217. No wrist/body/net collision before floor. Second horizontal speed 1.576 m/s remains too large for a controlled third hit.
- Actual min pelvis .75735 m, peak tilt .20379 rad, original actuator force fraction ≤1.0, ground-support fraction .998333 and recovered root drift .05972 m.

A new independent 16-case perturbation bank (seed 83517) compares actual second motion against matched no-second-motion controller; both execute identical first motion. Initial two-upward-flight gate yields **9/16 vs2/16**. A stricter post-run audit additionally rejects any non-hand collision before the first physical floor, even if it occurs after a successful second free-flight segment. Under that strict gate, **5/16 active vs2/16 control** pass; physical recovery alone is 11/16 vs8/16. All outcomes are retained. This is a meaningful research milestone, **not robust enough for sport policy promotion**.

The actual second orientation sweep explores wrist adjustments. Some nominal second taps improve the horizontal component (e.g. 1.392 m/s with 1.301 m/s upward), still too lateral for stable repeated self-setting. Do not claim arbitrary sequential sets or a learned rally.

```bash
# Run from repository root with exact local policy files and native dependencies.
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/dex_vertical_holdout.py
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/dex_two_holdout.py
```

The second holdout script now reports both original and audited strict gate flags. No GPU training, live browser sport promotion, hardware actuation, material certification or regulated sports rules are implied.
