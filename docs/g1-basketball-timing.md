# G1 practice shot: physical gravity and recording timing

These archived measurements cover the [scripted G1 lift](g1-basketball.md).
The model has a free base, 29 force-limited position servos and physical
contacts between the palms, ball, floor and rim. The [3v3 game](arena.md#half-court-game)
uses separate ball dynamics.

## Standard Earth gravity, with collision intervals kept separate

The verifier writes to a fixed report path. Run it in an isolated copy of
the original source from the repository root with Node dependencies installed.

```sh
mkdir -p artifacts
lift=$(mktemp -d "$PWD/artifacts/lift.XXXXXX")
git archive 2160ab8 package.json tsconfig.json scripts/verify_g1_gravity.ts \
  public/arena/g1-basketball.xml public/arena/g1-basketball.json \
  src/arena/humanoid | tar -x -C "$lift"
(cd "$lift" && node --import tsx scripts/verify_g1_gravity.ts)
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

The extended rim contact explains the short free flight. This trial
tests a close lift on a scaled hoop. It provides no measurement of
possession, dribbling or team play.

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

The original practice view included a wide court camera and a close
player camera for contact details. The court paint was visual. The
collision model defined the physical floor and hoop.
