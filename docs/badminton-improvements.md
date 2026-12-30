# Deeper singles exchanges

[Play singles](https://robots.advay.ca/arena/badminton-return) or [replay one point](https://robots.advay.ca/arena/badminton-return?drill=rally). Watch Orange jump to attack the first short lift. Blue blocks the smash, retreats to 3.39 m from the net and closes on a soft return.

## Jump smash

The [swing](../src/arena/side-on-badminton/smash.js) starts with the free hand reaching up while the racket stays low. The racket elbow rises as the guide hand folds in. The [legs](../src/arena/side-on-badminton/footwork.js) push against the floor, the heels fold back and the racket leg swings forward before the strike. The forearm turns the strings into the cork near the apex. The racket follows through across the body as the non-racket foot takes the first landing load.

The [motion check](../scripts/measure_smash.mjs) sampled the same eight seeds as the [previous jump](../reports/sports/badminton-learning/rally/smash-mechanics.json) at 2,000 Hz. The incoming velocity stayed the same and the target contact height rose by 6.3 cm. The table shows means across the isolated attempts. Flight starts when both shoes clear the court by more than 3 mm and ends when either returns to that threshold.

| Measure | Previous jump | Current jump |
| --- | ---: | ---: |
| Center-of-mass rise from takeoff | 27.1 cm | 32.8 cm |
| Peak clearance of the lower shoe | 33.1 cm | 39.0 cm |
| Time in the air | 499 ms | 545 ms |
| Guide hand above its shoulder | 13.3 cm | 28.9 cm |
| Contact height | 1.986 m | 2.047 m |
| Shuttle exit speed | 13.47 m/s | 14.76 m/s |
| Downward component of exit speed | 3.02 m/s | 3.84 m/s |
| Peak vertical support force | 2.15 kN | 2.40 kN |

The vertical motor stays off through the push, flight and landing. The pelvis still has horizontal support and fixed orientation, and the racket grip is fixed. The [motion tests](../tests/badminton-motion.test.ts) check that the guide hand leads, the legs switch before impact and the racket keeps moving through contact.

### Braking after a short push

On point 11, Orange’s pelvis was about 19 mm below its target at the planned strike. With fixed timing, the left foot hit the court with only 38° of knee flexion on average across the two legs. The controller now measures the height deficit at the planned strike and starts braking up to 15 ms earlier. It adjusts the leg targets and keeps the original recovery time.

On replay at 2,000 Hz, mean knee flexion at touchdown rose to 51° and peak vertical support during the landing fell from 6.54 to 2.13 kN. The smash still left the racket at 14.00 m/s and Blue blocked it. The [regression test](../tests/badminton-motion.test.ts) uses seed `351791` with Orange serving from the right and checks the landing separately from the rest of the point.

## Singles tactics

The [singles policy](../src/arena/side-on-badminton/singles.json) sets seven tactical parameters for both players. A soft block leaves time to recover farther back. A short lift calls for a guard close enough to block a smash. The next shot can be a high, deep lift or a faster flat drive. The controller brakes on a lost retreat and limits the pace of a long diagonal lunge so the ankle can take the load.

The [trainer](../scripts/train_singles.mjs) ran 20 rounds on the CPU with MuJoCo WebAssembly at 2,000 Hz. Each round played three complete points from one new feed, comparing the current settings with two opposite perturbations. The reward favors clean net crossings, return speed, retreat distance and court coverage. It penalizes missed contacts, timeouts, high joint speeds and hard landings. Starting sides and servers alternate across rounds. Each candidate receives the same feed within a round, so rewards on different rounds are not directly comparable.

The [fit record](../reports/sports/badminton-learning/rally/singles-fit.json) contains the winner and three rewards for each round. Round six passed the motion and contact tests and produced 46 hits on five qualification points. Round nine produced 45. Round 20 failed the opening chase test when the slower player peaked at 1.88 m/s against the 1.95 m/s minimum. Both robots use round six. The underlying gait, impact and jump neural networks are unchanged. All changes affect shot choice, motor targets and footwork. Playback speed and shuttle physics are unchanged.

## Earlier paired comparison

The [earlier comparison](../reports/sports/badminton-learning/rally/pace.json) paired 32 complete points against revision `b0d57d3`. Each pair started with the same seed, server and service court. These regression cases measured the combined changes to the controller and policy before the latest jump update.

| Measure | Revision `b0d57d3` | Earlier singles update |
| --- | ---: | ---: |
| Points with a player beyond 3 m from the net | 5 of 32 | 19 of 32 |
| Backward travel per player per point | 1.24 m | 1.44 m |
| Mean farthest distance from the net | 2.65 m | 2.82 m |
| Movement per player per second | 0.548 m | 0.579 m |
| Lift exit speed | 10.41 m/s | 11.14 m/s |
| Drop exit speed | 7.41 m/s | 8.22 m/s |
| Smash exit speed | 13.22 m/s | 13.37 m/s |
| Hits per point | 8.75 | 8.09 |
| Peak vertical support force | 5.37 kN | 4.29 kN |

Some rallies ended sooner during the deeper exchanges. The paired run had 22 smashes, down from 31. The earlier [drill evaluation](../reports/sports/badminton-learning/rally/validation.json) recorded 102 clean string contacts on 12 further points.

The [movement study](motion-court.md#badminton) then tested two changes. A shorter step under the moving knee helps the player leave a high plant without striking the floor with the toe. When the feet fall short of a planned return, the player reaches across or forward toward the live shuttle and brings the racket back into guard.

## Results

Orange won the [game to 21](../reports/sports/badminton-learning/rally/game.json) 21–18 from seed 1. The 39 points had 310 racket contacts, including 306 cork-to-string hits, and no timeouts. All 26 airborne attacks went downward and drew blocks. They averaged 2.04 m at contact and 13.69 m/s on exit. One point ended when the shuttle hit a player.

The [match evaluator](../scripts/validate_match.mjs) samples each player’s vertical support at all 2,000 physics steps per second. The peak was 4,245 N on Orange’s backhand approach in point five. Support exceeded 2.5 kN on 18 points. That threshold filters isolated training jumps and places no limit on open play. The vertical motor stayed off on every airborne sample.

The separate [footwork check](../scripts/validate_footwork.mjs) sampled 12 other opening points at 120 Hz. It recorded up to 4.83 mm of shoe penetration into the simulated floor and an average loaded slip speed of 18.4 mm/s. Short load spikes can occur between those samples. The model also allows some motion past its soft ankle limits during braking.

## Following the shuttle

The browser samples poses at 120 Hz. A strike can reverse the shuttle between two samples. The worker now sends the pose at contact and again 0.5, 2 and 4 milliseconds later, while keeping the regular samples. The optional trail follows these actual positions and fades over 1.5 simulated seconds. The short motion blur starts afresh after contact. If the local solver falls behind, the renderer uses its measured pace to space frames without predicting the next pose. A recent planning pause increases the pose buffer for subsequent draws. The reserve shrinks again during steady play. A playback test repeats a 33 ms interruption every half second at 60, 120 and 144 Hz.

In an earlier playback comparison across 23 racket contacts on seeds 1, 35180 and 70359 with Blue serving from the right, the largest interpolation error near a hit fell from 26.7 mm to 1.5 mm. This compared the rendered cork path with MuJoCo positions every 0.5 ms from 9 ms before each contact to 8.5 ms after. The [playback tests](../tests/badminton-playback.test.ts) check a smash against every solver tick, including the point outcome.

## Reproduce the run

Run from the repository root after `npm ci`. The commands write separate files for comparison with the committed results.

```sh
mkdir -p artifacts/singles
node scripts/measure_smash.mjs artifacts/singles/smash-mechanics.json
node --import tsx scripts/validate_match.mjs artifacts/singles/pairs.json pairs 1
node --import tsx scripts/validate_match.mjs artifacts/singles/game.json 21 1
node scripts/validate_rally.mjs artifacts/singles/drills.json 12
node scripts/validate_footwork.mjs artifacts/singles/footwork.json 12
node --import tsx --test tests/badminton-{match,strokes,training,motion,rally,footwork,playback}.test.ts
```

The game report records hashes of the simulation files in `measured`. The archived paired and training reports used earlier controllers. To run a fresh tactical fit, use `node scripts/train_singles.mjs artifacts/singles/fit.json artifacts/singles/policy.json 6`.

The evaluators load the committed policy. Compare it with the training output before evaluating a refit. In `pairs` mode point index `i` uses seed `1 + 35179 * i`, server `(i >> 1) % 2` and right service on even indices. A scored game instead gives the next serve to the winner from the court corresponding to their score. The simulation records pelvis movement every 0.5 ms and measures shuttle velocity nine milliseconds after impact once the racket has separated.
