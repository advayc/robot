# Two real G1 humanoids: short airborne basketball transfer

This is an actual **close-range underhand practice pass and receiver catch**, between two original articulated free-base Unitree G1s. It is not a court-length pass, a complete basketball game, a learned whole-body VLA policy, or a real-hardware result. Both robots have the original 29 force-limited servo actuators, original licensed hand collision hulls and separate unconstrained floating bases. A single 0.620 kg / 0.120 m radius regulation basketball moves under real gravity −9.81 m/s² in the same hardwood-contact calibrated court. No invisible paddle, hand weld, ball replacement, root editing or ball trajectory injection after the explicit scenario reset.

![Physical control and evaluation stages](diagrams/g1-basketball-pass.svg)

[Editable Excalidraw diagram](diagrams/g1-basketball-pass.excalidraw) · [Policy/reset/model contract](../public/arena/g1-basketball-pass.json) · [Ball calibration](evidence/brunson/regulation-ball-calibration.json)

## Physics and control

The two G1 bodies share the original licensed meshes and independently retain their original joints/actuators; the receiver's names are prefixed. The actual model has 79 qpos, 76 qvel and 58 actuators. The sender initially holds the real ball using both named rubber hand contact hulls. The physically settled single-G1 cradle was measured with 1,000/1,000 dual-contact ticks before this paired scenario was constructed. The receiver starts facing the sender. Both settle upright using force-limited servos.

The sender smoothly swings the arms up, deliberately releases and retreats. The receiver prepares both arms and **changes its servo targets in response to the first actual wrist/hand contact** to absorb the ball momentum and catch it. The 14 bounded pose/timing parameters were calibrated via 64 actual nominal CEM trials after earlier 70 shot-only scouts; no learned neural network or language model is claimed. The historical preliminary no-release label only disabled explicit sender opening and could still physically release via a swing; the final negative control truly holds the original sender targets. The stricter validation separately requires actual release, positive forward ball travel, uninterrupted gravity-driven free flight, both receiver hand hulls and exclusive continuous grip, low final ball speed, no floor or other body contacts, upright bases and force caps.

Both held-out banks are **fixed in advance**, with ball-position, receiver spacing and sender-timing perturbations. They never adjust the calibrated policy based on the outcome.

## Verified nominal physical result

- Sender both-hand cradle: **100%** during initial 0.6 seconds.
- Last sender wrist/hand contact: **1.804 s**; first receiver anatomical contact **1.904 s**. A real **0.100 s** free flight.
- Airborne path 0.142 m, only **0.037 m forward**. This is intentionally a short transfer; do not describe it as a regulation-distance pass.
- Release velocity [0.372, 0.023, −0.871] m/s; arrival [0.408, −0.025, −1.629] m/s; measured free-flight vertical acceleration −9.81 m/s².
- Exclusive real receiver two-hand grip **2.896 s**; final two palm normal forces 4.67 / 4.44 N, final ball speed 0.006 m/s. No floor contacts, prohibited body contacts, actuator overruns, or solver warnings.
- Both original free-base robots recovered, minimum root heights 0.7840 / 0.7845 m; max yaw-independent tilts 0.076 / 0.065 rad and 8/8 foot pads for each.
- An **8-second** nominal real physics extension also completed the transfer in both native and WASM with **6.096 s** continuously exclusive dual-hand hold. Native final ball speed 0.000114 m/s, both robots all eight pads. No slow-motion retiming or fake path.

| Validation bank | Native success | WASM success | Paired agreement |
|---|---:|---:|---:|
| Nominal | 1/1 | 1/1 | 1/1 |
| Calibrated jitter (20 cases) | **17/20** | **17/20** | 20/20 |
| Wider stress jitter (20 cases) | **13/20** | **13/20** | 20/20 |
| No sender release (4 cases) | 0/4 | 0/4 | 4/4 |
| Fixed prepared receiver (4 cases) | 0/4 | 0/4 | 4/4 |
| Fixed ready receiver (4 cases) | 2/4 | 2/4 | 4/4 |

All 53 cases on each backend valid, zero falls or respawns, including every failure. Fixed ready arm geometry can catch some feeds passively, so it is not a zero baseline. On the *same complete calibrated bank* native fixed-ready receiver catches **11/20** versus active receiver **17/20** (this extra paired fixed-arm bank is native-only). No hidden controller help or ball replacement.

[All native 53 conditions, contacts and forces](evidence/g1-pass/native-53-cases.json) · [All actual MuJoCo WASM 53 paired cases](evidence/g1-pass/wasm-53-cases.json) · [Full fixed-ready native control and extended 8 s native](evidence/g1-pass/native-fixed-ready-and-extended.json) · [Extended 8 s WASM](evidence/g1-pass/wasm-extended8s.json)

## Reproduction

```sh
python -m training.humanoid_sports.build_g1_basketball_pass
# Historical bounded CEM calibration, not an automatic policy override:
python -m training.humanoid_sports.calibrate_g1_basketball_pass --out .cache/calibration.json
# Actual independent native cases, preserving all failures and timestamped trace:
python -m training.humanoid_sports.g1_basketball_pass --out .cache/native-pass.json \
  --trace .cache/native-pass-trace.json --cases 20
# Actual browser physics engine, same seeded reset and controller:
node training/humanoid_sports/g1_basketball_pass_wasm.mjs \
  public/arena/g1-basketball-pass.xml public/arena/g1-basketball-pass.json \
  .cache/native-pass.json .cache/wasm-pass.json
```

[Initial scouts](evidence/g1-pass/initial-70-scouts.json) and [nominal calibration trials](evidence/g1-pass/nominal-64-cem.json) are retained, including failed trials; [historical calibration log](evidence/g1-pass/historical-scout-log.txt). Native MuJoCo 4.2.0 and actual MuJoCo 4.2 WASM qualify the fixed task only. No GPU or whole-body learning result is claimed for this transfer. A full team-sport policy requires sustained reciprocal ball handling, locomotion, decision-making and much broader task validation.
