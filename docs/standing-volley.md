# Scaled standing-volley feasibility

![Editable standing-volley curriculum](../public/media/diagrams/standing-volley.svg)

[Excalidraw source](../public/media/diagrams/standing-volley.excalidraw) · [Measured results](../reports/volleyball/standing/report.json) · [Separate court XML](../reports/volleyball/standing/court.xml)

This is an explicit **1.0 m scaled standing drill**, not indoor regulation volleyball, not a learned spike, and not a replacement for the existing paired-humanoid exercise. The original licensed Unitree G1 teacher remains live at 50 Hz with all original 5 ms model gains, masses and force limits. The volleyball uses physical 0.270 kg mass, 0.105 m radius and Earth gravity. The 5 ms ball-floor rebound fit has a known separate peak-force discrepancy; see [base validation](volleyball-learned-base.md). Net is a ball-only collision fixture, not a cloth model.

The initial lateral residual feeder allowed less than 0.2 s to prepare the arm and primarily generated downward contacts. Across 80 native ±0.25 residual candidates and 120 larger research-only arm-amplitude candidates (0.75, 1.25, 2.0), **0/200** met the original directional gate. Raw experimental records are retained as `immediate-arm-residual-025.jsonl` and `immediate-arm-residual-escape.jsonl`. A larger actuator target correction is not itself a trained policy or an acceptable way to weaken the sports gate.

Instead the new drill first physically settles for 3 s and raises an arm over another 3 s. The frozen original actor drives all other joints. The arm target is bounded in normalized right-arm joint correction coordinates (±5 in this deterministic calibration only, not the ±0.25 PPO residual). The selected preparation reaches actual hand center z=1.302925 m with minimum pelvis z=.775031 m, peak tilt .104441 rad, and peak actuator force fraction .274352. More aggressive preparation failures are retained in `preparation-search.jsonl`. The low 1.0 m net deliberately fits the standing reachable workspace; the separate higher net and eventual jumping game remain different tasks.

A passive incoming ball is initialized at reset from outside the robot. No ball, pelvis, or joint state is written after launch; only original actuators and MuJoCo dynamics move them. The active and fixed profiles share identical prepared state and ball initialization. A clean pass requires no initial overlap, actual hand before crossing, release before the crossing, interpolated whole-ball clearance above the net, in-court first landing **with no net/body fault before landing**, contact-free vertical acceleration matching gravity, and recovery within the original physical limits. MuJoCo contact positions and forces are sampled at solver ticks; soft contact may briefly penetrate the floor. This is not a certified ball test.

The fixed nominal calibration contact reaches the net at step 99 and is rejected. The active nominal case touches the original right hand at step 55, separates by then, crosses at 0.4201234 s with ball center z=1.194604 m, no net collision, then first floor at step 143 (x=1.475557 m). Independent free-flight measured acceleration is −9.81 m/s². The robot recovers upright, but peak actuator force reaches its original limit. This demonstrates a real active difference for one calibration context, not a general skill.

The first independently seeded 12 perturbations give **active 3/12, matched fixed 5/12** under the same strict gates. The active arm schedule is therefore **not a robust improvement**. All outcomes are retained; no policies are promoted or presented as a browser game on that evidence.

```bash
python -m training.volleyball_residual.standing_volley \
  --policy-dir public/policies/unitree-g1 --holdout 12
python -m training.volleyball_residual.standing_selector \
  --policy-dir public/policies/unitree-g1 --calibration 24 --heldout 24
```

The [recorded selector experiment](../reports/volleyball/standing/selector.json) uses only initial observed ball state, 24 actual calibration contexts × seven deterministic profiles (168 live physics rollouts), then 24 separately seeded held-out contexts. The selected profile delivers **9/24** clean passes, matched fixed 8/24, original scheduled 5/24. Three paired improvements and two regressions are not enough to show a robust advantage. All 24 selected trials remained valid and recovered. Failed trials are retained, and the selector is not promoted as a learned sport, independent full-game capability, or a qualified PPO target. A future adaptive controller needs a broader true-contact operating envelope, not a repeated expensive run on the failed initial problem. No hardware control.
