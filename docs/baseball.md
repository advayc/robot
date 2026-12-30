# Baseball practice

[Open the diamond](https://robots.advay.ca/arena/baseball). Blue pitches to a right-handed Coral hitter. Choose a fastball or changeup, then select **Early**, **On time**, **Late** or **Take**. **Auto** varies the timing with the seed. Settings chosen during a delivery apply to the next pitch. Use **Pitcher** to see the stride, **Hitter** to watch the swing, **Wide** to see the full distance and **Follow** to track the ball. The last six seconds are available in half-speed replay.

Coral scores when a ball comes off the bat into the 90° sector between the foul lines. Blue scores on a foul, a miss or a take. The first to three wins. This practice rule scores the initial exit direction. A regulation game would also require an umpire, counts, fielding and base running.

## Delivery and swing

The [pitching sequence](https://pmc.ncbi.nlm.nih.gov/articles/PMC9950989/) starts with weight over the back leg. The pitcher raises the lead knee, separates the hands and strides. The pelvis opens before the chest, the glove comes in and the throwing elbow leads the hand. After release, the throwing arm crosses the body and the rear foot comes through.

[Three-dimensional swing measurements](https://pubmed.ncbi.nlm.nih.gov/8580946/) describe loading the rear foot, turning the hips before the shoulders and reaching a bat speed of 31 m/s. [Trunk and hand tracking](https://www.mdpi.com/1424-8220/20/24/7331) informed the timing of the plant. The G1 plants the lead foot about 150 ms before the intended hit. The hands bring the knob down while the barrel stays back. At the centre of the swing, a point 705 mm along the bat travels toward the pitcher at 29.15 m/s and up at 3.00 m/s. Contact can occur elsewhere on the bat or miss it entirely.

The [pose controller](../src/arena/baseball/motion.ts) uses timed body and limb targets with inverse kinematics. The winding arm carries the ball until release. The hitter holds the same rigid bat at two grip points. These are programmed movements with assisted balance, a flat pitching surface and a simplified grip. The [field](../src/arena/baseball/field.ts) uses [MLB field diagrams](https://mktg.mlbstatic.com/mlb/official-information/2026-official-baseball-rules.pdf#page=174) for the diamond and plate, with a practice screen behind the batter.

## Contact and flight

The [ball model](../src/arena/baseball/physics.ts) uses a 145 g ball with a 36.6 mm radius. Before release the pitcher solves for a launch velocity using the same gravity, drag and spin lift as the free flight. The fastball carries more backspin than the changeup. The flight model approximates the [speed-dependent drag and Magnus lift](https://baseball.physics.illinois.edu/TrackingTechnologiesBaseball.pdf) without tracking seam orientation in the force calculation.

The 120 Hz game divides each tick near the plate into 256 steps. At 60 m/s relative speed, a ball moves just under 2 mm relative to the barrel per step. A closing contact along the tapered bat transfers a normal impulse and friction changes both velocity and spin. Near the sweet spot the model uses restitution 0.50 and recoil factor 0.25, following [Nathan’s collision example](https://baseball.physics.illinois.edu/AJP-Feb2003.pdf#page=4). The model reduces effective mass and restitution away from that spot. Replay keeps the measured instant of reversal between adjacent frames.

On [seed 1](https://robots.advay.ca/arena/baseball?seed=1) the first automatic pitch reached the bat in 581 ms. It left at 40.91 m/s, 12° above horizontal. Selecting **Late** on the same pitch moved contact to a different part of the swing. The ball came off about 14° downward and bounced. The [motion tests](../tests/baseball-motion.test.ts) check grip, foot plants and release geometry. The [flight tests](../tests/baseball.test.ts) check spin, fast barrel crossings, misses, pitch selection, point outcomes and replay.
