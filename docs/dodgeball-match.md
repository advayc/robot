# G1 dodgeball

Six simulated G1 players share one foam ball on a 16 × 9 m court. The first side to win three rounds wins the match. Opening possession alternates. Each team stays on its half. A live hit eliminates the player struck. A two-hand catch eliminates the thrower and transfers possession. A floor or boundary touch ends the threat. Play continues while a player tracks and gathers the loose ball. Teams reset between rounds.

## Throwing motion

The right-handed thrower steps onto the right foot and strides into a left-foot plant. The pelvis shifts back as the chest turns away from the target. The hips start opening about 210 ms before release, the chest follows at 162 ms and the throwing elbow leads the loaded hand. The free arm retracts as the throwing shoulder advances. The throwing arm stays bent through the shoulder turn and reaches its highest point late in the forward swing. Overhand throws leave from above shoulder height, with a lower arm path for sidearm and skimming throws. After release the palm continues along the launch direction, crosses the body over the lead leg, then returns to guard.

Three studies informed the sequence.

- [Serrien and Baeyens' review of handball throws](https://pmc.ncbi.nlm.nih.gov/articles/PMC6162978/) describes the progression from hip rotation through the trunk to the arm.
- [Wagner and colleagues' comparison of handball throwing techniques](https://www.jssm.org/researchjssm-10-73.xml.xml) describes bracing the lead leg during a standing throw with a run-up.
- [A dodgeball motion-capture study](https://doi.org/10.5332/hatsuhatsu.2011.52_1) found differences in arm motion between overhand and sidearm throws with similar hip and trunk rotation. Its sample comprised eight primary-school players, so it informs the arm paths only.

The timing, reach limits and speed range are simulation choices. For context, the [2016 NCDA throwing contest](https://ncdadodgeball.com/blog/2016-wes-hopkins-fastest-arm-contest/6973) recorded 416 collegiate throws averaging about 25.3 m/s. A contest with different players and equipment provides only a rough speed comparison. The [movement analysis](motion-throw-kick.md) covers coaching references for catching and defensive movement.

## What moves the players and ball

The match runs at 120 Hz. All six players brake as they approach a goal and turn with bounded angular acceleration. Foot placement anticipates motion, leaves room for the supporting foot in a lateral shuffle and remains fixed in court coordinates during contact. Each step drives the opposite arm. Defenders shade the carrier, lower their stance during the windup and can commit to a sidestep, duck, jump or catch. A short prediction of the loose ball's motion and a preference for the current retriever reduce changes of assignment.

A defender taking off mid-stride keeps the swinging shoe's height and pitch as the knees tuck. When a bounce interrupts a pickup, both hands ease away from the last reach point with the squat. Wrist motion carries through both the aborted reach and a renewed attempt. After a catch, both hands give along the incoming velocity while the hips lower and shift back. This motion uses a damped response to the ball’s momentum relative to the defender. The arms and ball then return to a carrying position together.

Elimination removes a player from contests immediately. A struck defender absorbs the hit at the knees. A thrower eliminated by a catch finishes the follow-through. Both brake, signal with a raised hand and walk to separate spots on the nearest sideline. They yield to teammates and direct the next step along the resulting motion. They remain visible until the next round. The last exchange plays through the recovery and the ball settling, with a six-second limit if the exit is blocked.

The carrier retains the actual grip from the pickup or catch. A moving-target intercept calculation fixes the aim 12 ticks before release. The hand drives through a curved path and carries the ball through a final full tick on the launch tangent. That last measured palm displacement divided by the tick duration sets the launch velocity. The thrower receives horizontal recoil. The back foot swings forward as the arm crosses the body, while the front shoe stays planted. The ball weighs 140 g and has a radius of 0.0889 m, matching the nominal equipment in the [foam-ball study](g1-foam-dodgeball-defense.md).

After release gravity is 9.81 m/s². Each of four substeps applies half the gravity impulse, integrates quadratic drag for the full interval, then applies the other half. The model assumes still air at 1.2 kg/m³ and an effective drag coefficient of 0.37. The thrower and defender estimate the same deceleration and gravity drop along the initial ray. A 22 m/s horizontal release at 1.8 m crosses six metres after 308 ms with 17.35 m/s forward speed. With gravity alone the crossing took 273 ms at 22 m/s. The nine static-target probes at 4, 7 and 10 metres all pass within 3 mm of their intended heights. These probes exclude aim scatter and player movement.

Each substep checks the floor, boundaries and opposing players. Collision capsules follow the tilted trunk, bent arms, palms and legs. A catch requires both palms to overlap the ball, closing motion toward the front of the player and relative speed below 20.65 m/s. A failed reach can result in a hand hit. Body deflections transfer horizontal momentum. A loose ball bounces and slows until recovered.

Balance is assisted and the visual joints use inverse kinematics. The controller observes the simulation state directly. Contact shapes are simplified. The model omits spin-induced lift, changing drag coefficients, finger forces and joint torque limits. These results describe the simulation and do not establish physical G1 throwing or catching ability.

## Training and evaluation

The saved tactical policy comes from 24 local CPU sessions of the [trainer](../scripts/train-dodgeball.ts) before the drag and recovery changes. The updated evaluation keeps those policy weights fixed. Each compared six candidates to the preceding policy over three seeds from both sides, for 864 complete training matches. Rewards combine match result, round margin and elimination margin. Each update blends the two highest-scoring candidates into the previous policy. The [controller](../src/arena/dodgeball/controller.json) fits approach depth, target lead, preference for moving targets, catch width, sidestep distance, low-throw frequency and overhand power. Higher effort increases speed and aim dispersion. Step timing and joint paths are procedural.

The [report](../src/arena/dodgeball/report.json) includes the starting parameters, session history and evaluation seed formulas. The 300 evaluation games use seeds excluded from fitting. Each policy comparison uses 50 paired seeds with sides swapped.

The fitted team aimed to throw from 1.21 m behind the centre line, compared with the starting setting of 2.65 m. Its overhand power setting changed from 0.48 to 0.832. Both opponents below use the same updated motion controller.

| Matchup | Games won | Rounds won |
| --- | ---: | ---: |
| Trained vs. starting policy | 97–3 | 296–58 |
| Trained vs. starting policy with the trained approach depth | 69–31 | 240–162 |

Blue and Coral won 57 and 43 of the 100 self-play matches. Games lasted 77.53 to 298.08 simulated seconds and averaged 166.21 seconds. Across 397 rounds the robots made 2,307 overhand throws, 576 sidearm throws and 901 low throws. The 3,784 releases produced 871 hits, 770 catches and 2,143 misses. On 2,139 misses the target attempted an evasion. That count includes throws which might have missed a stationary player. A separate regression replays the flight against an inert copy of the defender to verify saves from jumping, ducking and sidestepping.

### Motion checks

Overhand releases averaged 22.39 m/s and ranged from 21.04 to 23.68 m/s. The final palm and ball velocities matched the release velocity to four decimal places. The hand continued forward at an average of 12.82 m/s over the first tick after release.

The simulator recorded a left-foot plant at all 3,784 releases. A plant requires ground contact at least 30 cm ahead of the right foot along the shot direction. Across 15,780,005 consecutive grounded foot samples, maximum movement of a planted target was 0.0000 m. These checks use the 120 Hz simulation targets. The tests also run the shared G1 joint solver and check actual palm and ankle positions over a shorter sample.

### Two movement passes

The table compares six complete games on seeds `1`, `9`, `143`, `8519`, `25530` and `42541`. The first pass added drag, trajectory prediction and smoother pickup reversals. The second added catch cushioning, a recovery step, visible walk-offs and the final settling period. Changes in the physical trajectories alter the plays, so the means compare different sets of catches and throws.

| Measure | Before (`887cd4e`) | First pass | Second pass |
| --- | ---: | ---: | ---: |
| Throws | 177 | 216 | 233 |
| Catches followed by a new possession | 6 | 24 | 27 |
| Mean right palm travel back toward the torso 75 ms after a catch | 2.64 cm | 3.42 cm | 9.87 cm |
| Mean pelvis drop 75 ms after a catch | −0.35 cm | −0.42 cm | 3.56 cm |
| Mean rear shoe height 125 ms after release | 0 cm | 0 cm | 12.48 cm |

The palm measurement subtracts player translation and projects onto the original facing direction. A negative pelvis drop means the player rose. The final six games finished with the ball at rest and all eliminated players on the sideline. All 97 eliminated players remained visible through play and kept at least 83 cm between their stance centres and a teammate’s. The largest required hip-to-ankle distance was 0.9180 m across 1,493,988 samples, within the scaled robot’s 0.9229 m leg length.

In the [rendered joint check](../scripts/measure-athlete.ts) on seed 1, a teammate originally pushed an exiting player sideways without changing the player’s next footfall. The planted ankle slipped by up to 17.43 mm in one tick. Feeding that correction into foot placement brought all 82,520 planted comparisons below 0.001 mm. Two diagnostic limits remain. On 10 of 6,514 possession frames, the throwing palm centre was more than 5 cm from the surface of the ball, peaking at 5.58 cm during a catch within the 7.1 cm contact allowance. Of 610,440 arm joint rotations, 36 exceeded 25° in one tick, peaking at 30.17°.

## Reproduce locally

Run from the repository root with the project dependencies installed.

```sh
node --import tsx --test tests/dodgeball-match.test.ts
node --import tsx scripts/train-dodgeball.ts --evaluate
```

To refit the controller and replace both JSON files, run `node --import tsx scripts/train-dodgeball.ts`.
