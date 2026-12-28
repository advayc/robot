# G1 table-tennis practice

Open [Table tennis](https://robots.advay.ca/arena/table-tennis?mode=lab) under
[Experiments](https://robots.advay.ca/research#sports) to replay the
[staged G1 return](g1-table-tennis-research.md). The exact model hash, source ONNX actor hash, both passive
material report hashes, nominal measured cold state, and 12 frozen independent
cold contexts are hash-checked before the worker opens any simulation. Case 9
(the eighth-index independent miss) is selectable and never replaced with a
successful replay.

The worker runs actual MuJoCo WASM at the validated 0.25 ms solver step, 4,000
physical ticks per simulated second, with live exact ONNX-WASM actor inference
at 50 Hz. It initializes only a measured cold robot/paddle state and a feed,
then integrates actual force-limited motors, drag, gravity and collision. A
separate render thread consumes actual body and geom transforms sampled at
60 physical timestamps per simulated second. No stored animation, future
trajectory, fake rebound, skipped tick, or adaptive timestep is used.

The original 30-body licensed G1 CAD visual contains two obsolete rigid wrist
hand meshes. The renderer intentionally omits those two and maps the remaining
28 body groups to actual physical link transforms. The real 14 independent
finger link geoms and two articulated palm geoms are rendered using their
actual compiled MuJoCo mesh/box geometry and live geom transforms. Table,
paddle, net and white 40 mm ball are likewise actual physical objects; table
markings and room walls are additional visual-only detail. No decorative
opponent or fake movement is present.

## Timing and archived browser checks

The browser worker attempts to pace at 1× wall time, but only waits when the
actual solver is ahead. When the device cannot maintain 4,000 physical ticks/s,
it displays the measured simulated/wall-time ratio. It never skips physics,
changes gravity/timestep, or pretends slow simulation is real-time. A recorded
60fps offline demo can use actual timestamped frames at true simulation speed,
but is not a claim for live browser throughput.

Source-only TypeScript check passed. The exact new browser physics core,
executed directly in Node with MuJoCo WASM and the pinned ONNX WASM actor,
passed three independent fixtures: calibrated actual legal return, matched
passive no score, and genuine held-out miss, with actual table passive-energy
gates, grip and recovery. Each 3-second episode performed all 12,000 solver
ticks and produced exactly 180 actual timestamp sample callbacks. Measured
shared CPU wall durations were 10.16, 8.80 and 9.16 seconds (0.295×, 0.341×,
0.328× actual solver rate; **not browser performance or a realtime claim**).
This justifies the visible timing status and an isolated worker. A separate
actual nominal profiling run measured 6.726 s wall, then 5.270 s after overhead
optimizations (0.569×). Solver cost remained about 3.53–3.60 s, while the
actual validation gate decreased 2.802→1.537 s and actor 0.204→0.127 s.
Optimizations cache immutable force limits, use one typed WASM view per
array per physical step, and precompute contact role masks while **reading
every actual contact**. The nominal physical result, clearance and two bounce
CORs are identical before and after. All three full physical regression cases
then passed again with 180 measured sample timestamps each, rates 0.489×,
0.575× and 0.355× (shared CPU variability). No physics timestep, force limit,
contact, true score, or feedback rule was reduced. The solver alone is
already slower than 1× here, so no false real-time claim is made. See
[the core profile](../reports/sports/table-tennis/ui-core-profile.json) for the exact measurements.

The tested Next revision built all 20 static routes available then, including
`/arena/table-tennis?mode=lab`. Actual Chromium software-rendered browser acceptance
passed the nominal legal return, passive no-score and authentic case-index-8
miss, real physical grip/recovery and actual table energy, zero external
network requests or browser errors, and zero mobile horizontal overflow. The
actual measured browser solver indicator reported **0.30× (slower)** on the
shared CPU, and a second visual capture run measured **0.37× (slower)**.
WCAG 2A/2AA/2.1A/2.1AA axe checks reported no violations for the actual ready
page. These results and actual browser screenshots are in
[the browser report](../reports/sports/table-tennis/ui-browser-proof.json) and
[its screenshots](../reports/sports/table-tennis/ui-visual/). Real 1× offline film remains separate. The offline
exporter `scripts/export-table-tennis-frames.ts` produces true 60Hz physical
solver snapshots and exact timestamp metadata for a separate recorded film;
those frame transforms are never loaded by gameplay.

```sh
node --import tsx --test tests/table-tennis-core.test.ts
node --import tsx scripts/profile-table-tennis.ts
# After the actual Next build, run the browser/visual smoke test:
node tests/table-tennis-browser.mjs
```

No public deployment, full game, continuous opponent rally, autonomous pickup
or learned end-to-end sports policy is implied.
