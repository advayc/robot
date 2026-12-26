# Continuous three close-range basketball transfers: A→B→A→B

A separate physical research follow-on, not a full game, locomotion or a
learned PPO policy. The actual free-base G1 two-player world is unchanged:
same regulation 0.12 m/0.62 kg sphere, −9.81 m/s² gravity, original
force-limited position servos, physical rubber-hand contact hulls and
exclusive receiver hold gate. No robot or ball state reset after the
initial condition. The third leg reuses the reciprocal servo trajectory,
with the receiving pose prepared by actual actuator motion.

Reproduce the native bank and optional exact third-leg WASM parity:

```sh
python -m training.humanoid_sports.g1_basketball_triple \
  --out .cache/g1-triple-native.json --cases 20
node training/humanoid_sports/g1_basketball_reciprocal_wasm.mjs \
  public/arena/g1-basketball-pass.xml \
  public/arena/g1-basketball-pass.json \
  public/arena/g1-basketball-reciprocal.json \
  .cache/g1-triple-native.json .cache/g1-triple-wasm.json \
  training/humanoid_sports/g1_basketball_triple.json
```

| Bank | Prior reciprocal passed | Three transfers passed (native and WASM) |
|---|---:|---:|
| Nominal | 1/1 | 1/1 |
| Independent calibrated seeds 9000–9019 | 15/20 | 15/20 |
| Independent wider-stress seeds 10000–10019 | 6/20 | 5/20 |
| No third release | 3/4 | 0/4 |
| Fixed third receiver | 3/4 | 1/4 |

All 49 native/WASM outcomes, prior reciprocal classifications, third-attempt
flags, validity and respawn counts agree; all cases valid and zero
respawns. Conditional on prior reciprocal success, the third gate passes
15/15 calibrated and 5/6 wider. A fixed receiver can still physically catch
one ball; this is retained, not suppressed. The new reciprocal bank is
less robust than the previous 19/20 bank, and wider stress is not qualified.

Nominal actual 16 s result: third release at 13.008 s, receipt 13.102 s;
0.094 s airborne flight, 0.14147 m 3D travel (0.03342 m forward), measured
free-flight acceleration −9.81 m/s², 2.9 s exclusive dual-hand hold,
receiver palm normal forces 4.66/4.63 N, 8/8 foot pads on both robots, no
floor/forbidden contact, no force-limit excess. Across paired third
attempts max airborne time and exclusive hold differences were exactly 0;
maximum final ball-speed difference 1.58e−9 m/s and acceleration difference
1.78e−14 m/s². Raw native and WASM include all misses. The generated
nominal WASM trace has uncompressed SHA256
49e96c1303288618d3263b213c6f799bb959baa965898856a64ace6db5201a33.

The direction-generalized WASM evaluator was also rerun with the previous
15.4 s two-transfer default contract, with no optional third policy supplied.
Its complete nominal result JSON and full 7,701-state trace are byte-equivalent
to the earlier verified replay (trace SHA256
2e116cd954c246d1228e84e79ecbe2fe7effea0cf8a7fc919b05df3c12c4523f).
