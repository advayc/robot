# Deeper singles exchanges

[Play singles](https://robots.advay.ca/arena/badminton-return) or [replay one point](https://robots.advay.ca/arena/badminton-return?drill=rally). Watch Blue block the first jump smash, retreat behind the next lift, then close on a soft return. In the opening point Blue reaches 3.39 m from the net, up from 2.91 m.

The [singles policy](../src/arena/side-on-badminton/singles.json) sets seven tactical parameters for both players. A soft block leaves time to recover farther back. A short lift calls for a guard close enough to block a smash. The next shot can be a high, deep lift or a faster flat drive. The controller brakes on a lost retreat and limits the pace of a long diagonal lunge so the ankle can take the load.

The [trainer](../scripts/train_singles.mjs) ran 20 rounds on the CPU with MuJoCo WebAssembly at 2,000 Hz. Each round played three complete points from one new feed, comparing the current settings with two opposite perturbations. The reward favors clean net crossings, return speed, retreat distance and court coverage. It penalizes missed contacts, timeouts, high joint speeds and hard landings. Starting sides and servers alternate across rounds. Each candidate receives the same feed within a round, so rewards on different rounds are not directly comparable.

The [fit record](../reports/sports/badminton-learning/rally/singles-fit.json) contains the winner and three rewards for each round. Round six passed the motion and contact tests and produced 46 hits on five qualification points. Round nine produced 45. Round 20 failed the opening chase test when the slower player peaked at 1.88 m/s against the 1.95 m/s minimum. Both robots use round six. The underlying gait, impact and jump neural networks are unchanged. All changes affect shot choice, motor targets and footwork. Playback speed and shuttle physics are unchanged.

## Results

The earlier [comparison](../reports/sports/badminton-learning/rally/pace.json) pairs 32 complete points against revision `b0d57d3`. Each pair starts with the same seed, server and service court. These are regression cases, including the opening point. The comparison measures the combined changes to the controller and policy.

| Measure | Previous | Updated |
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

In the [new game to 21](../reports/sports/badminton-learning/rally/game.json), Blue won 21–18 over 39 points with no timeouts. Of 303 contacts, 299 were cork-to-string hits. All 26 airborne attacks went downward and drew blocks. The peak support force was 4.13 kN on a backhand approach in point five, up from 2.85 kN in the previous game. Several point winners changed, so later service sides and rallies differ. The robots still use fixed grips and horizontal support. These tests measure assisted play.

## Following the shuttle

The browser samples poses at 120 Hz. A strike can reverse the shuttle between two samples. The worker now sends the pose at contact and again 0.5, 2 and 4 milliseconds later, while keeping the regular samples. The optional trail follows these actual positions and fades over 1.5 simulated seconds. The short motion blur starts afresh after contact. If the local solver falls behind, the renderer uses its measured pace to space frames without predicting the next pose. A recent planning pause increases the pose buffer for subsequent draws. The reserve shrinks again during steady play. A playback test repeats a 33 ms interruption every half second at 60, 120 and 144 Hz.

Across 23 racket contacts on seeds 1, 35180 and 70359 with Blue serving from the right, the largest interpolation error near a hit fell from 26.7 mm to 1.5 mm. This compares the rendered cork path with MuJoCo positions every 0.5 ms from 9 ms before each contact to 8.5 ms after. The [playback tests](../tests/badminton-playback.test.ts) check a smash against every solver tick, including the point outcome.

## Reproduce the run

Run from the repository root after `npm ci`. The commands write separate files for comparison with the committed results.

```sh
mkdir -p artifacts/singles
node scripts/train_singles.mjs artifacts/singles/fit.json artifacts/singles/policy.json 6
node --import tsx scripts/validate_match.mjs artifacts/singles/pairs.json pairs 1
node --import tsx scripts/validate_match.mjs artifacts/singles/game.json 21 1
node scripts/validate_rally.mjs artifacts/singles/drills.json 12
node scripts/validate_footwork.mjs artifacts/singles/footwork.json 12
node --import tsx --test tests/badminton-{match,strokes,training,motion,rally,footwork,playback}.test.ts
```

The game report records hashes of the simulation files in `measured`. A second run with the final source reproduced all 39 points and the full summary.

The evaluators load the committed policy. Compare it with the training output before evaluating a refit. In `pairs` mode point index `i` uses seed `1 + 35179 * i`, server `(i >> 1) % 2` and right service on even indices. A scored game instead gives the next serve to the winner from the court corresponding to their score. The simulation records pelvis movement every 0.5 ms and measures shuttle velocity nine milliseconds after impact once the racket has separated.
