# Three-a-side robot volleyball

The arena plays one game to 15. A team needs a two-point lead, including after 14–14. The rally winner serves next. When serve changes sides, the new serving team rotates once. A 14 × 8 m court and a 2.24 m net suit the six scaled G1 athletes.

## How a rally works

The server tosses from its left hand and strikes with the right at the peak of a jump. Two wings cover the backcourt. The nearest wing predicts when the ball will fall to passing height, then accelerates toward that intercept. The middle normally sets to the other wing. If the middle digs a deflection, a wing takes the second touch. Attackers read the block before choosing a line or cross-court shot. The blocker's hands can redirect the ball into a new dig.

[Flight](../src/arena/volleyball/flight.ts) integrates a 0.105 m radius ball at 120 Hz with 9.81 m/s² gravity and linear drag of 0.16 per second. A shot solver sets the outgoing velocity at impact. The ball flies freely between touches. A timed serve, spike or set requires overlap with a reachable palm. On blocks, digs and serve receptions the solver sweeps the ball against both moving palms and the distal 28 cm of each arm. It advances by a conservative estimate of the time needed to close the gap, then starts the return from the first detected contact. The reception and dig windows extend 120 ms either side of the planned time. An unsuccessful reach leaves the incoming trajectory intact.

The game sweeps the flight segment against the net and antennas and interpolates the first floor contact before making a line call. A ball landing on a boundary is in. For this format a net collision stops the attack and ends the rally. There are no tape rollovers. The server receives a fresh ball between points.

[Movement](../src/arena/volleyball/motion.ts) drives the shared G1 inverse kinematics with world-space hand targets, yaw, lean, roll, knee loading, and ballistic jumps. It limits reach using the scaled arm links and wrist offset. This is a kinematic sports simulation. Contact impulses, hand shapes and joint targets are modeled, with no torque control, calibrated ball deformation, incidental body contacts or physical robot deployment.

## Footwork and jump timing

[Footwork](../src/arena/volleyball/footwork.ts) advances at the same 120 Hz as the ball. Each support sole holds its court position and heading while the other shoe lifts, turns and plants. The stride shortens on lateral cuts, and a defender can bend deeper to keep the planted ankle within reach. The separation of the boots drives the opposite arm swing.

The last step finishes before takeoff. The knees extend into the ballistic arc and bend again on landing, matching the vertical speed of the pelvis at both transitions. The hitting leg folds farther back on serves and spikes. The right shoulder loads behind the pelvis while the left arm reaches overhead. The torso then turns into the ball as the left arm tucks. The right hand accelerates over the last 130 ms of a spike or 150 ms of a serve, then brakes across the body. Outgoing ball velocity still comes from the shot solver. Ball rotation is visual and does not change that flight.

The blocker raises both hands before pressing toward the net, then retracts them on descent. The defender brings the hands together for a quiet dig, extending farther on a serve reception. The setter bends into the catch position above the forehead, then extends both legs and arms. The [movement references](motion-net.md#volleyball) describe the human actions behind these distinctions. At match point the score changes immediately and play freezes after the athletes and ball settle.

The [match tests](../tests/volleyball-match.test.ts) check the full seed 7 game for planted sole drift, shoe clearance and takeoff and landing continuity. They also check all three jump strokes from both sides of the net. These measurements describe the kinematic targets, without measuring ground reaction forces or dynamic balance.

## Training and evaluation

Run from the repository root with Node and the installed project dependencies.

```sh
node --import tsx scripts/train-volleyball.ts
node --import tsx scripts/train-volleyball.ts --verify
node --import tsx --test tests/volleyball-match.test.ts
```

The first command overwrites the policy and its report. The verification command independently replays all 80 evaluation games and checks every recorded metric without changing files.

The [trainer](../scripts/train-volleyball.ts) runs 20 rounds of cross-entropy search on the same match engine used in the browser. Each round evaluates 12 candidates over four complete games using common seeds and retains the top four to update the sampling distribution. That gives 960 training games on seeds 10000–10079. Both teams use the candidate. Each policy controls the depth and width of serve reception and dig coverage, the shift toward the set, and the blocker's lateral read.

The reward weights successful receives per serve at 40%, digs per spike at 43%, and blocks per spike at 17%. The game credits a block when the hands deflect the shot, even if the attacking team subsequently digs it. A spike can therefore contribute to both ratios. The trained values ship in [policy.json](../src/arena/volleyball/policy.json). The [report](../src/arena/volleyball/training.json) records every round, then separately compares the initial and final policies over the same 40 unseen seeds, 50000–50039.

### Held-out match results

| Measure | Initial positioning | Trained positioning |
| --- | ---: | ---: |
| Completed games | 40 | 40 |
| Points | 1,126 | 1,088 |
| Successful serve receptions | 96.71% | 99.72% |
| Digs per 100 spikes | 53.90 | 61.47 |
| Blocks per 100 spikes | 38.70 | 34.41 |
| Contacts per point | 8.10 | 9.66 |
| Longest rally in contacts | 58 | 66 |
| Mean game time in simulated seconds | 309.73 | 339.59 |
| Weighted reward | 0.6844 | 0.7217 |

The trained formation returned more serves and dug more attacks per spike. Its block rate fell by 4.29 percentage points. The teams played longer rallies overall. Both sides used the same policy, so these measurements describe rally quality in self-play.
