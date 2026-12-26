# Continuous two-G1 basketball exchange (A → B → A)

The [qualified close physical transfer](g1-basketball-pass.md) is extended into two reciprocal airborne transfers in **the same actual physical episode**. Both original free-base 29-axis G1s and one real regulation ball share MuJoCo physics. No hidden constraints, ball replacements, body/ball state writes between transfers, fake animation, or hardware control. It is a bounded close practice drill, not a full court match, legal running dribble, long-distance pass or general multi-agent strategy.

After the first measured catch, the actual B player holds the ball while both robots reposition their arm servos for 0.8 physical seconds. The role-swapped sender then physically releases the same ball to A. The receiver-only pose/timing calibration used 32 nominal physical CEM rollouts through the entire first and return sequence; 23 of those met the preliminary two-way transfer gate. The original first transfer is unchanged. A preliminary same-parameter return had real capture but touched the wrist-pitch linkage for 118 ticks, so it was rejected rather than enlarging the permitted contact geometry. The selected catch parameters avoid these contacts, with original force-limited servos and strict physical gates.

[Editable Excalidraw control diagram](diagrams/g1-basketball-reciprocal.excalidraw) · [Return controller](../public/arena/g1-basketball-reciprocal.json)

## Native and actual WASM independent results

| Condition | Native complete A→B→A | Actual WASM complete | Agreement |
|---|---:|---:|---:|
| Nominal | 1/1 | 1/1 | 1/1 |
| Calibrated independent reset uncertainty | **19/20** | **19/20** | 20/20 |
| Enlarged ball, spacing, timing stress | **9/20** | **9/20** | 20/20 |
| No return release | 0/4 | 0/4 | 4/4 |
| Fixed return receiver | 1/4 | 1/4 | 4/4 |

All 49 corresponding cases valid, zero mid-episode ball respawns; every failed trial preserved. The wider perturbation bank is not robust. A fixed receiver can sometimes catch passively (1/4), so it is not a zero baseline. The action-conditioned receiver is necessary for the qualified higher success rates, not assumed to be perfect.

Nominal: actual first free flight 0.100 s, second free flight 0.112 s in the opposite direction; second exclusive two-hand hold 2.914 s, distinct gravity-driven flight intervals and zero forbidden body/floor contact. Both original free-base robots remain upright through the actual 10.4-second episode. An independently executed, unretimed **15.4-second** nominal extension also passed in both native and WASM with continuous final dual-hand hold 7.914 s, real final ball speed 0.0000532 m/s and all eight pads on each robot. This is additional physical simulation time, not a freeze-frame or slowdown.

[Native complete 49-case evidence](evidence/g1-reciprocal/native-49-cases.json) · [Actual browser-engine WASM 49-case evidence](evidence/g1-reciprocal/wasm-49-cases.json) · [15.4-second native](evidence/g1-reciprocal/native-extended15_4s.json) · [15.4-second WASM](evidence/g1-reciprocal/wasm-extended15_4s.json) · [All nominal calibration proposals](evidence/g1-reciprocal/nominal-32-cem.json)

## Reproduction

```sh
python -m training.humanoid_sports.calibrate_g1_basketball_reciprocal --out .cache/reciprocal-calibration.json
python -m training.humanoid_sports.g1_basketball_reciprocal --out .cache/native-reciprocal.json \
  --trace .cache/real-trace.json --cases 20
node training/humanoid_sports/g1_basketball_reciprocal_wasm.mjs \
  public/arena/g1-basketball-pass.xml public/arena/g1-basketball-pass.json \
  public/arena/g1-basketball-reciprocal.json .cache/native-reciprocal.json .cache/wasm-reciprocal.json
```

Both first and reverse source run in the same physical simulation data. Sampled trace states, when requested, are actual qpos/control at 500 Hz timestamps, not procedurally keyframed ball/robot motion. Native MuJoCo 4.2.0 and actual MuJoCo 4.2 WASM verified; no full CUDA learning result or real-world robot claim.
