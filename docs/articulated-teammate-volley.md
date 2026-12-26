# Actual distinct articulated G1 teammate receive/set

![Two actual independent G1 teammates](../public/media/diagrams/articulated-teammate.svg)

[Editable Excalidraw](../public/media/diagrams/articulated-teammate.excalidraw) · [Research summary](../reports/volleyball/articulated-teammate/summary.json) · [Exact native physical model](../reports/volleyball/articulated-teammate/court.xml) · [Native nominal proof](../reports/volleyball/articulated-teammate/nominal.json) · [Actual WASM nominal proof](../reports/volleyball/articulated-teammate/wasm.json)

Two complete physically separated source-derived articulated G1 robots, each keeping its original licensed 98→29 locomotion actor and 14 independent source force-limited finger motors, share one actual passive regulation-size volleyball. Native 107 qpos, 104 qvel, 86 actuators; no equality constraint, hidden paddle or ball reinitialization during play. Meshes, source attribution, physical inertias, original 5ms integration and explicit Earth gravity are retained. This is a low-height same-side teammate receive/set research drill with **separately labeled uncalibrated exploratory palm/ball pair**. No regulated full-height net/jump or match gameplay claim.

In the parallel-facing nominal exercise, both actual prepared free-base humanoids maintain physical support. A touches the ball with its right palm/index at steps32–34, actual unforced flight steps35–91 fitted −9.81m/s²; a **different robot B** touches it with its left real articulated palm/index/middle fingers at steps92–94, then unforced flight95–221 with vertical release1.332m/s and first floor222. No non-hand ball collision before floor and no robot–robot collision at any step. Both physically recover with root drift .0711/.0409m, min pelvis .757/.771m, peak tilt .169/.107rad, source force fraction ≤1.0, support1200/1200 ticks. These are real contact dynamics, not prerecorded animation.

Actual MuJoCo WASM and ONNX Runtime Web independently repeat the native nominal model/actors and exact contact events A32–34/B92–94/ball floor222, same release steps35/95, supported recovery and final drift within 1e−6m of native. Model hash, prepared state and source actor hash checked; no production browser route or learned sports model is implied. A default source palm material control fails both nominal variants: retain that dependence in all claims.

## Wider independent physical gates

Static parallel teammate active/fixed test: **2/16 vs0/16** strict transfer. Native adaptive A observed alignment and B actual first-release ballistic intercept adjust their separate real servo targets (selected on separate6×7 calibration): **8/16 vs3/16** matched static active pair vs **0/16** fixed B. Recovered9/16 vs14/16 vs4/16. Strict physical gates require distinct A and B hand contacts, real free-flight, positive upward release, no prior non-hand/body/net/floor fault and two-body physical recovery. It improves actual receive/set contacts but not reliably enough for promotion; many failures result from real inter-robot hand collision or ball deflection into head/shoulder. All recorded.

A distinct opposite-facing physical placement keeps both original local-frame learned controllers, separates pelvis positions >1m and uses the real receiving right palm. Nominal B release speed1.610m/s upward and only .358m/s horizontal, both recover, no body/net/robot collision before floor. Independent wider16 with an explicitly stronger B lateral (<.75m/s) and upward (>1.2m/s) gate gives **1/16 active vs0/16 fixed**, with recovery15/16 both. This improves physical spacing and nominal direction but not robust capture of varied trajectories. These gates are different and must not be conflated in a simple match score.

Source hand material is deliberately experimental, the default-source control fails, and no production model is changed. Further observed-intercept positional corrections on the safer opposite-facing geometry are a separate experiment. Full-height net play, regulation team sets and learned sports control remain unsolved.

```bash
python -m training.volleyball_residual.teammate --policy-dir public/policies/unitree-g1
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/teammate_held.py
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/teammate_adaptive_bank.py
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/teammate_facing_held.py
G1_POLICY_DIR=public/policies/unitree-g1 node --import tsx --test tests/articulated-teammate-wasm.test.ts
```

No physical hardware actuation.
