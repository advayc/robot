# Continuous two-G1 basketball exchange (A → B → A)

The [qualified close physical transfer](g1-basketball-pass.md) is extended into two reciprocal airborne transfers in **the same actual physical episode**. Both original free-base 29-axis G1s and one real regulation ball share MuJoCo physics. No hidden constraints, ball replacements, body/ball state writes between transfers, fake animation, or hardware control. It is a bounded close practice drill, not a full court match, legal running dribble, long-distance pass or general multi-agent strategy.

After the first measured catch, the actual B player holds the ball while both robots reposition their arm servos for 0.8 physical seconds. The role-swapped sender then physically releases the same ball to A. The receiver-only pose/timing calibration used 32 nominal physical CEM rollouts through the entire first and return sequence; 23 of those met the preliminary two-way transfer gate. The original first transfer is unchanged. A preliminary same-parameter return had real capture but touched the wrist-pitch linkage for 118 ticks, so it was rejected rather than enlarging the permitted contact geometry. The selected catch parameters avoid these contacts, with original force-limited servos and strict physical gates.

[Editable Excalidraw control diagram](../public/media/diagrams/g1-basketball-reciprocal.excalidraw) · [Return controller](../public/arena/g1-basketball-reciprocal.json)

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

### Optional three-transfer research and visual controls

The two-transfer sequence remains default. Select **Three transfers · research**
to use its separate verified reset bank, then Play three passes (A→B→A→B).
No third release / Fixed third receiver are actual physical controls; a fixed
receiver can still physically catch a ball in some cases. Independent native
and WASM agree on all 49 classifications: 15/20 calibrated, 5/20 wider stress,
0/4 no third release, 1/4 fixed receiver; actual nominal duration 16.0 s.
This is close-range possession practice, not a full game or legal dribble.

The optional **Performance view** disables dynamic visual shadows only.
**Pause 3D rendering** holds the current image while actual 500 Hz physics
and live metrics continue at the same wall-time target; it is not the
separate physics Pause control. Resuming draws the current physical state.
Both visual controls are off by default. The full 786,540-triangle CAD assets
and all physical gates stay unchanged.

Actual production Next build / TypeScript and headless WASM world regression
passed. Chromium high-quality default two-transfer completed (10.4 s actual
physics); the focused three-transfer acceptance used the user-selectable
render pause because software GPU rasterization was slow. Actual nominal
passed, then did not pass the no-third-release case (first two succeeded in
both; 16.0 s physical for each). The live metrics progressed while rendering
was paused, current physical pose was redrawn and rendered/solver time
matched on resume; raw browser exports, no external requests/errors, two
full CAD players, and mobile no-overflow verified. This is an actual browser
physical acceptance with initial/final poses rendered, not a full visual
playback recording. The stress failure / exact default repeat were separately
verified by the actual headless MuJoCo WASM test.

Run `npm run test:triple-world` for the actual solver world check, and
`TRIPLE_FOCUS=1 npm run test:triple` for focused actual production browser
nominal and negative (after build). Editable diagram:
[Excalidraw](../public/media/diagrams/g1-basketball-triple.excalidraw).
[Independent raw evidence](evidence/g1-triple/README.md).

### Acquire, step and pass (separate qualified physical mode)

Select **Acquire, step and pass · physical research**. After a real 0.6s
gravity-based cradle acquisition, Blue physically performs the supported
12.6s possession step, then passes the same free ball to Coral in 4.8s.
No intermediate state write, reset, weld or respawn. Both-grip load, actual
ball and swing-foot displacement, supported swing and dual-hand-contact
metrics are shown from the solver. The two-transfer mode remains default.
No step and No pass release execute the original physical negative controls;
they are not canned failures. Fixed receiver may physically catch a pass.

Independent native and WASM acquired bank 53/53 exact classifications,
20/20 calibrated and20/20 wider stress positive versus matched initial
contact baseline 4/20 and3/20. No-step0/4, no-release0/4, fixed receiver2/4.
Actual headless UI-world MuJoCo WASM nominal18.0s, no-step/no-release,
wider-stress success and prior two-default10.4s all passed. Actual Next production build / TypeScript and Chromium acceptance
passed: nominal acquired pass18.0 s, no-step failed at13.2 s without
attempting the pass, no-release failed at18.0 s after a qualified step,
wider held-out seed2200 passed18.0 s, and prior default passed10.4 s.
The explicit optional rendering-only pause was selected for the real
browser physics trials; live solver/metrics continued and the current
physical CAD pose was accurately redrawn on resume. Initial/final pose
acceptance, actual exports, 60 real body bindings, 786,540 visual
triangles, 41 cases per mode, no external requests/errors and mobile
no horizontal overflow verified. Not a full visual playback recording.
Reproduce with `npm run test:carry-pass-world` and
`npm run test:carry-pass` after production build.
[Exact physical source and raw evidence](evidence/g1-carry-pass/README.md) ·
[Editable Excalidraw](../public/media/diagrams/g1-basketball-carry-pass.excalidraw).
Close-range possession practice only; no legal dribble or full game claim.
