# Actual continuous G1 ball-possession step → physical pass

This research joins the previously verified carry step and physically
measured two-player transfer in the **same** actual free-base MuJoCo world.
Both original force-limited 29-servo G1 humanoids and one free 0.12 m /
0.62 kg basketball remain dynamically active. Gravity −9.81 m/s².
After one explicit initial scenario reset, only actual actuator targets
are written. No ball attachment, root state edit, extra reset or respawn.
The receiving robot begins approximately 0.037 m farther away to preserve
the intended physical spacing after the measured carry step; this fixed
offset was chosen from the established possession-step displacement,
not a holdout optimization.

## Immediate-contact gate (original variant)

The original exact cradle requires actual bilateral hand contact and
eight grounded pads on both robots at the initial instant. The physical
carry must qualify before the continuation pass takes the same live MjData.
Original native/WASM 53/53 agree on full outcome, carry
success, transfer-attempt, validity and respawn count.

| Bank | Actual qualified carry/pass (native and WASM) |
|---|---:|
| Nominal | 1/1 |
| Calibrated seeds 1900–1919 | 8/20 |
| Wider stress seeds 2000–2019 | 6/20 |
| No release | 0/4 |
| Fixed prepared receiver | 1/4 |
| No step | 0/4 |

All 14 qualified positive holdout carries subsequently physically pass.
All other calibrated failures are initial instantaneous-contact gate
failures; they remain in the raw data. The fixed passive receiver can
still physically catch a close pass, and this result is retained. For 17
paired transfer attempts, flight-time and exclusive-hold differences
are zero; maximum carry ball-displacement difference 1.61e−15 m.

Nominal actual 17.4 s: 12.6 s carry, both hands throughout, right foot
52.44 mm forward with 0.31 s supported swing and 23.53 mm clearance,
ball 36.96 mm / pelvis 37.43 mm forward; subsequent 0.064 s physical
airborne travel, 2.846 s exclusive receiver hold, palms 3.91/3.85 N,
both robots eight pads. Nominal WASM trace uncompressed SHA256
c60f34b48180da0e236b43125101d7dbe6aac232c63e2476e6fd638bf7498ce5.

## Physical acquisition variant

A separately measured 0.6 s acquisition phase lets the jittered ball
settle through actual gravity and unchanged physical servo hold, without
state writes. Require actual bilateral named palm contact **and loaded
positive normal forces**, both robots eight grounded pads for ≥99% of
the final 200 ms, slow ball/root velocities, no floor/forbidden/other-player
ball contacts, original force and height gates. Only then perform the
unchanged strict step and airborne pass gates. This is not an initial
contact gate relaxation: before the carry the exact bilateral physical
prerequisite must have been earned by the simulation.

The independently checked nominal acquisition→carry→pass is 18.0 s;
actual acquisition last 200 ms 100% loaded bilateral contact, palms
4.108/4.151 N, both8 pads, ball speed .00131 m/s. Subsequent physical
carry moves ball 37.80 mm, pelvis38.11 mm, foot52.52 mm with supported
.31 s swing and no floor/forbidden contacts. Actual pass free flight
.056s, 21.82 mm forward, −9.81 m/s² observed, exclusive hold2.834s,
both8 pads, no force excess. Exact nominal WASM trace uncompressed
SHA256 38fb0823621201f70efd1016564730475102523f5f0e843c392151ab5f4ab506.

Matched immediate-contact baseline on the new independent seeds:
calibrated2100–2119 4/20, wider stress2200–2219 3/20; actual native/WASM
41/41 (including nominal) classification agreement. These raw outcomes
are preserved separately for a matched comparison.

## Reproduce

```sh
python -m training.humanoid_sports.g1_basketball_carry_pass \
  --out .cache/carry-pass-immediate-native.json --cases 20
node training/humanoid_sports/g1_basketball_pass_wasm.mjs \
  public/arena/g1-basketball-pass.xml public/arena/g1-basketball-pass.json \
  .cache/carry-pass-immediate-native.json .cache/carry-pass-immediate-wasm.json \
  public/arena/g1-basketball-carry.json

python -m training.humanoid_sports.g1_basketball_carry_pass \
  --matched-acquired-baseline --out .cache/matched-immediate-native.json --cases 20
python -m training.humanoid_sports.g1_basketball_carry_pass \
  --settle-seconds .6 --out .cache/acquired-native.json --cases 20
node training/humanoid_sports/g1_basketball_pass_wasm.mjs \
  public/arena/g1-basketball-pass.xml public/arena/g1-basketball-pass.json \
  .cache/acquired-native.json .cache/acquired-wasm.json \
  public/arena/g1-basketball-carry.json
```

Optional final no-trace skips only repeated nominal trace output to
conserve storage; physical solver/reports unchanged. The standalone
no-carry default first-pass WASM nominal report and full trace reproduced
byte-for-byte; earlier native default report fields including reset and
events exactly match. This is a genuine close-range ball-control step and
airborne pass, **not legal dribbling, full basketball gameplay or a learned
whole-body policy**. No new CUDA training claim/spend.

![Actual acquired cradle, possession step and physical pass](../../../public/media/diagrams/g1-basketball-carry-pass.svg)

[Editable Excalidraw sequence](../../../public/media/diagrams/g1-basketball-carry-pass.excalidraw).

## Final acquired independent outcome (native and actual WASM)

| Bank | Immediate-contact matched baseline | Physical acquisition |
|---|---:|---:|
| Calibrated seeds 2100–2119 | 4/20 | 20/20 |
| Wider stress seeds 2200–2219 | 3/20 | 20/20 |

All 40 initial scenario reset vectors (qpos, qvel, ctrl) and seeded transfer
timing values exactly match between the baseline and acquisition variants.
The only added behavior is the 0.6 s physical acquisition. All 40 acquired
trials pass actual carry and airborne pass, native and WASM. All 40
acquisitions sustain 100% bilateral loaded grounded contact in the final
200 ms (minimum palm load 3.97 N), all 40 carries sustain 100% bilateral
contact over 6300 physics ticks and all8 pads on both robots before pass.
Actual foot advance 52.50–52.52 mm, supported swing .310 s, ball advance
37.61–38.67 mm, pelvis advance38.01–38.18 mm, grip-relative drift ≤8.39 mm.
Transfer flight .048–.074 s, forward airborne travel18.21–28.72 mm,
recipient dual grip2.778–2.868 s and min actual palm load3.82 N, all8 pads
on both robots; zero excess actuator force or forbidden contacts.

Negative controls: no-release 0/4 (all four actual carries succeed,
then no transfer passes); no-step 0/4 (physical loaded grip remains
throughout but foot movement ~−3 µm and ball drift at most .353 mm,
so no transfer attempted); fixed prepared receiver2/4 (real passive
captures retained rather than discarded). Native/WASM agree **53/53**
complete, acquisition, carry, transfer-attempt, validity and no-respawn,
pad and contact classifications. Across pairs maximum acquisition palm
load difference 3.25e−12 N, carry ball displacement9.88e−11 m,
carry foot displacement5.33e−10 m, flight/hold time differences exactly
zero, receiving palm force difference5.27e−6 N. Raw files contain every
success and negative. Nominal 9001 actual physical samples, 18.0 s,
losslessly preserved by the stated trace digest. Full-game and legal
dribbling limitations remain unchanged.
