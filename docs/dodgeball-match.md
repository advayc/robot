# G1 dodgeball

Six simulated G1 players share one foam ball on a 16 × 9 m court. The first side to win three rounds wins the match. Opening possession alternates. Each team stays on its half. A live hit eliminates the player struck. A two-hand catch eliminates the thrower and transfers possession. A floor or boundary touch ends the threat. Play continues while a player tracks and gathers the loose ball. Teams reset between rounds.

## Throwing motion

The right-handed thrower steps onto the right foot and strides into a left-foot plant. The pelvis shifts back as the chest turns away from the target. The hips start opening about 210 ms before release, the chest follows at 162 ms and the throwing elbow leads the loaded hand. The free arm retracts as the throwing shoulder advances. The throwing arm stays bent through the shoulder turn and reaches its highest point late in the forward swing. Overhand throws leave from above shoulder height, with a lower arm path for sidearm and skimming throws. After release the palm continues along the launch direction, crosses the body over the lead leg, then returns to guard.

Three studies informed the sequence.

- [Serrien and Baeyens' review of handball throws](https://pmc.ncbi.nlm.nih.gov/articles/PMC6162978/) describes the progression from hip rotation through the trunk to the arm.
- [Wagner and colleagues' comparison of handball throwing techniques](https://www.jssm.org/researchjssm-10-73.xml.xml) describes bracing the lead leg during a standing throw with a run-up.
- [A dodgeball motion-capture study](https://doi.org/10.5332/hatsuhatsu.2011.52_1) found differences in arm motion between overhand and sidearm throws with similar hip and trunk rotation. Its sample comprised eight primary-school players, so it informs the arm paths only.

The timing, reach limits and speed range are simulation choices. For context, the [2016 NCDA throwing contest](https://ncdadodgeball.com/blog/2016-wes-hopkins-fastest-arm-contest/6973) recorded 416 collegiate throws averaging about 25.3 m/s. A contest with different players and equipment provides only a rough speed comparison.

## What moves the players and ball

The match runs at 120 Hz. All six players brake as they approach a goal and turn with bounded angular acceleration. Foot placement anticipates motion, leaves room for the supporting foot in a lateral shuffle and remains fixed in court coordinates during contact. Each step drives the opposite arm. Defenders shade the carrier, lower their stance during the windup and can commit to a sidestep, duck, jump or catch. A short prediction of the loose ball's motion and a preference for the current retriever reduce changes of assignment.

A defender taking off mid-stride keeps the swinging shoe's height and pitch as the knees tuck. When a bounce interrupts a pickup, both hands ease away from the last reach point with the squat. Wrist motion carries through the return to guard after an aborted reach or dodge.

Elimination removes a player from contests immediately. A struck defender absorbs the hit at the knees. A thrower eliminated by a catch finishes the follow-through. Both brake and raise a hand, then leave the view after at least 0.92 seconds with both feet on the floor. During the break between rounds, the ball continues to bounce or settles into the catcher's hands as the other players slow down. The match ends on the decisive contact frame.

The carrier retains the actual grip from the pickup or catch. A moving-target intercept calculation fixes the aim 12 ticks before release. The hand drives through a curved path and carries the ball through a final full tick on the launch tangent. That last measured palm displacement divided by the tick duration sets the launch velocity. The thrower receives horizontal recoil. The ball weighs 140 g and has a radius of 0.0889 m, matching the nominal equipment in the [foam-ball study](g1-foam-dodgeball-defense.md).

After release gravity is 9.81 m/s². Four flight substeps per tick check the floor, boundaries and opposing players. Collision capsules follow the tilted trunk, bent arms, palms and legs. A catch requires both palms to overlap the ball, closing motion toward the front of the player and relative speed below 20.65 m/s. A failed reach can result in a hand hit. Body deflections transfer horizontal momentum. A loose ball bounces and slows until recovered.

Balance is assisted and the visual joints use inverse kinematics. The controller observes the simulation state directly. Contact shapes are simplified. The model omits aerodynamic drag, finger forces and joint torque limits. These results describe the simulation and do not establish physical G1 throwing or catching ability.

## Training and evaluation

The [trainer](../scripts/train-dodgeball.ts) ran 24 local CPU sessions. Each compared six candidates to the preceding policy over three seeds from both sides, for 864 complete training matches. Rewards combine match result, round margin and elimination margin. Each update blends the two highest-scoring candidates into the previous policy. The [controller](../src/arena/dodgeball/controller.json) fits approach depth, target lead, preference for moving targets, catch width, sidestep distance, low-throw frequency and overhand power. Higher effort increases speed and aim dispersion. Step timing and joint paths are procedural.

The [report](../src/arena/dodgeball/report.json) includes the starting parameters, session history and evaluation seed formulas. The 300 evaluation games use seeds excluded from fitting. Each policy comparison uses 50 paired seeds with sides swapped.

The fitted team aimed to throw from 1.21 m behind the centre line, compared with the starting setting of 2.65 m. Its overhand power setting changed from 0.48 to 0.832. Both opponents below use the same updated motion controller.

| Matchup                                                     | Games won | Rounds won |
| ----------------------------------------------------------- | --------- | ---------- |
| Trained vs. starting policy                                 | 93–7      | 288–87     |
| Trained vs. starting policy with the trained approach depth | 69–31     | 249–164    |

Blue and Coral won 57 and 43 of the 100 self-play matches. These games lasted 67.62 to 276.93 simulated seconds and averaged 154.19 seconds. Across 411 rounds the robots made 2,146 overhand throws, 558 sidearm throws and 817 low throws. The 3,521 releases produced 1,519 hits, 253 catches and 1,749 misses. On 1,746 misses the target had attempted an evasion. That count includes throws which may have missed a stationary player. A separate regression replays the ball against an inert copy of the defender to verify real saves from jumping, ducking and sidestepping.

### Motion checks

The previous implementation at `43ece05` was replayed on the same 100 self-play seeds. This compares two versions of the whole game, including changes to movement, shot selection and defence. It does not isolate the effect of training.

| Measure                                                            | Previous version    | Current version       |
| ------------------------------------------------------------------ | ------------------- | --------------------- |
| Overhands as a share of throws                                     | 602 / 2,782 (21.6%) | 2,146 / 3,521 (60.9%) |
| Mean overhand speed                                                | 15.49 m/s           | 22.37 m/s             |
| Overhand speed range                                               | 13.87–17.12 m/s     | 21.04–23.68 m/s       |
| Largest difference between final palm velocity and launch velocity | 17.32 m/s           | 0.0000 m/s            |

The simulator recorded a left-foot plant at 3,521 of 3,521 releases. A plant requires ground contact at least 30 cm ahead of the right foot along the shot direction. The hand continued forward at an average of 12.83 m/s over the first tick after release. Across 9,390,342 consecutive grounded foot samples, maximum movement of a planted target was 0.0000 m. These checks use the 120 Hz simulation targets. The tests also run the shared G1 joint solver and check the actual palm and ankle positions over a shorter sample.

### Transition checks

Six complete matches on seeds `1`, `9`, `143`, `8519`, `25530` and `42541` reproduced all 519 mode changes from `6bed142` at the same ticks and ball coordinates. The checks use 120 Hz world targets. Palm velocity is the displacement over one tick divided by the tick duration.

| Measure | At `6bed142` | Updated |
| --- | ---: | ---: |
| Largest change in palm velocity between ticks during loose-ball reaches | 14.02 m/s | 7.51 m/s |
| Largest downward shoe movement on the first airborne tick | 5.84 cm | 0 cm |
| Players hidden on the elimination tick | 22 of 91 | 0 of 91 |
| Maximum horizontal speed when hidden | 3.76 m/s | 0 m/s |

All 85 players who left the view did so with both soles planted. The other six eliminations ended the matches. In the 300-game evaluation, win counts, round totals, throw statistics and release measurements were unchanged. Mean self-play duration decreased from 154.1892 to 154.1889 seconds. The longer exits increased the sample count for planted feet.

## Reproduce locally

Run from the repository root with the project dependencies installed.

```sh
node --import tsx --test tests/dodgeball-match.test.ts
node --import tsx scripts/train-dodgeball.ts --evaluate
```

To refit the controller and replace both JSON files, run `node --import tsx scripts/train-dodgeball.ts`.
