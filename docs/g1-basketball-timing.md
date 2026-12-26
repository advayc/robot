# G1 practice shot: physical gravity and recording timing

This is measured evidence for the existing scripted close-range practice layup,
not a full basketball match or an assertion that the shot technique looks
natural. The official G1 free-base simulation has 29 force-limited position
servos; a free ball, real palms, floor and rim have physical contacts.

## Standard Earth gravity, with collision intervals kept separate

Run the exact bundled model and controller using the same MuJoCo WASM engine:

```sh
node --import tsx scripts/verify_g1_gravity.ts
```

The [generated solver report](../reports/sports/g1-basketball-gravity.json)
records physical position, velocity, acceleration, named collision geometries
and frame timestamps. Model SHA-256:
`789ee818e2c988041139e273c2b1a665510e8e6b583aac518fc5d2cad2cf0a79`.

| Measurement | Actual result |
| --- | --- |
| Model gravity | (0, 0, −9.81) m/s² |
| Physics timestep | 0.002 s |
| Last physical palm contact | 1.352 s |
| First descending rim-plane crossing | 1.740 s |
| Solver ticks between those events | 194 |
| Ticks with physical rim contact | 134 (`rim_11`, `rim_12`) |
| Ticks without ball contact / external force | 60 |
| Mean measured vertical acceleration on those free ticks | −9.810000 m/s² |
| Maximum absolute error from Earth gravity | 4.09 × 10⁻¹⁴ m/s² |
| Maximum horizontal acceleration on those free ticks | 1.02 × 10⁻¹⁷ m/s² |

The 0.388 s since last palm contact is **not** a continuously airborne
interval. The close-range layup contacts and rolls against the real near rim
before its descending center meets the clear-opening score gate. The largest
contiguous free interval measured between last palm contact and crossing was
41 solver steps (0.082 simulated seconds, including the crossing step). At
other moments, contact forces change acceleration; they must not be averaged
as if the ball were freely falling.

This explains why the shot path is less like a long airborne regulation
basketball shot than a close-range robot-scale practice layup. The current
skill is a test fixture, not proper possession, dribbling or multi-player
gameplay. New gameplay needs independently verified physical hold/step,
handoff, floor bounce, passing or shooting.

## True 1× motion recording

Record one physical rendered sample for each output video frame:
`targetTick = round(frameIndex / 60 / 0.002)`. For the actual 4.6 s skill,
this produces 276 native samples at 60 fps. The frame-time rounding error is
at most 0.000667 s (less than half a solver step). Never duplicate movement
frames or interpolate physical poses. At 1×, one second of video equals one
second of simulation; slow motion is optional and explicitly labeled in the
live UI, not a default in a showcase video. A reference capture made at ½×
can be converted to 1× by choosing the recorded every-second native sample
at the original simulation timestamps, with no interpolated motion.

The Arena camera includes a wide, full-practice-court view for spatial
context and a close player view for contact details. Court paint is visual;
the source collision model defines physical floor and hoop. A regulation
ball/goal and wider team layout must have matching physical collision and
mass parameters rather than only different textures.
