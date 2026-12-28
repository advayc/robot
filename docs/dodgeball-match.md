# G1 dodgeball

Six simulated G1 players share one foam ball on a 16 × 9 m court. The first side to win three rounds wins the match. Opening possession alternates by round. Each team stays on its half. A live hit eliminates the player struck. A catch eliminates the thrower and gives the catcher possession. A floor or boundary touch ends the threat, and a player must chase down the loose ball and reach it with both hands. Teams reset only between rounds.

## What moves the ball

The match runs at 120 Hz. A grip constraint carries the ball through the approach, pump fake, windup and release. The throwing hand accelerates along a cubic curve whose final tangent matches a ballistic shot at the moving opponent. Release transfers horizontal recoil to the thrower. The 140 g ball has a radius of 0.0889 m, matching the nominal equipment in the [foam-ball study](g1-foam-dodgeball-defense.md).

After release the ball travels under 9.81 m/s² gravity. Four flight substeps per tick check the ground, boundaries and opposing players. Body capsules follow the stance, trunk, jump and palm targets. A catch requires both palms to overlap the incoming ball, a forward-facing reception and relative speed below 17.6 m/s. A failed reach can result in a hand hit. Body deflections transfer horizontal momentum. A missed throw bounces and slows until recovered.

This is a one-ball game variant with assisted balance and inverse kinematics. The controller observes simulation state directly. Robot contacts use simplified collision shapes, and the court edges act as rebound boundaries. The results measure simulated game tactics. They do not establish torque-level control, hardware performance or a physical G1's ability to grip or catch a moving foam ball.

## Training and evaluation

The [trainer](../scripts/train-dodgeball.ts) ran 20 local CPU sessions. Each evaluated six parameter sets against the preceding policy over three seeds from both sides, for 720 complete training matches. The reward combines match result, round margin and elimination margin. Each update blends the two highest-scoring candidates into the previous policy. Randomness comes from seeded generators.

The [fitted controller](../src/arena/dodgeball/controller.json) sets the approach distance, lateral lead, preference for moving targets, catch width, sidestep distance and proportion of low throws. It learned to approach closer to the centre line, reducing its nominal distance from 2.65 m to 1.25 m. The [session history and evaluation](../src/arena/dodgeball/report.json) include the starting parameters, each update and the evaluation seed formulas.

All 300 evaluation matches finished within the 360-second limit. These seeds were excluded from fitting. Each comparison against another policy used the same 50 seeds with sides swapped.

| Matchup                                                         | Games won | Rounds won |
| --------------------------------------------------------------- | --------- | ---------- |
| Trained vs. starting policy                                     | 100–0     | 300–26     |
| Trained vs. starting policy given the trained approach distance | 63–37     | 236–183    |

The second comparison shows how much the approach distance matters. These win rates apply to the tested opponents and simulation settings.

In 100 self-play games Blue and Coral each won 50. The games lasted 50.47 to 168.88 simulated seconds and averaged 104.68 seconds. Across 418 rounds, the robots attempted 1,230 low throws, 950 sidearm throws and 602 overhand throws. The 2,782 releases produced 1,655 hits, 170 catches and 957 misses. On 955 misses the intended target had committed to an evasion. This count includes throws that might have missed a stationary player. A separate test freezes the defender at the start of a move and verifies that a sidestep, duck and jump each prevent a collision in the opening exchanges of seed 1.

## Reproduce locally

Run from the repository root with the project dependencies installed.

```sh
node --import tsx --test tests/dodgeball-match.test.ts
node --import tsx scripts/train-dodgeball.ts --evaluate
```

The tests cover contact geometry, rebound physics, a perturbed throw, a stationary-defender comparison, complete seeded games, scoring, deterministic replay, controller evaluation and the shared G1 rig's throwing arm. The rig test substitutes an empty canvas for uniform textures and runs the actual joint solver.

To retrain and replace the two JSON files, run `node --import tsx scripts/train-dodgeball.ts`.
