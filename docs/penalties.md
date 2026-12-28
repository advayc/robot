# Penalty shootout

Blue and Coral alternate at the same goal. Blue takes the first kick. Each side has five kicks unless the trailing side runs out of chances to draw level. A tie after ten kicks starts sudden death. Both sides take a kick before the score decides each extra round.

The [IFAB shootout procedure](https://www.theifab.com/laws/latest/determining-the-outcome-of-a-match/) informs kick order and stopping rules. The simulation reuses the two robots and omits squad eligibility, substitutions and encroachment calls.

## How a kick works

The simulation runs at 120 Hz in metres with the penalty spot at x = −11 and the goal line at x = 0. The G1 takes a run-up, plants its left foot and swings its right boot. A swept sphere on the boot transfers an impulse to the 430 g ball. Missing contact leaves the ball still. Gravity, quadratic drag, turf friction and bounces govern free flight. Near the goal, four physics substeps per tick resolve contacts with the keeper and frame.

The keeper waits on the line, observes the moving ball after a seeded reaction delay and commits to a predicted interception. The hands, elbows, legs and torso use collision shapes derived from the same pose targets and two-bone solver as the displayed G1. A save or frame hit can rebound into the goal. The simulation awards a goal only after the whole ball crosses the line inside the 7.32 m by 2.44 m opening.

The kick controller learns yaw and lift. Target selection, execution scatter, the run-up, the keeper's reaction and assisted balance use programmed rules. The robot poses use inverse kinematics and the ball uses simplified contact physics. These results describe this simulator only.

## Reproduce the runs

From the repository root, run the following commands. The first retrains the controller, writes the selected checkpoint to `src/arena/penalties/motor.json` and saves all session scores and the full-game evaluation in `src/arena/penalties/report.json`. The second evaluates the existing weights without rewriting them. The third runs the regression tests.

```sh
node --import tsx scripts/train-penalties.ts
node --import tsx scripts/train-penalties.ts --evaluate
node --import tsx --test tests/penalties.test.ts
```

## Training

Twenty local sessions generated 512 strikes each using seed 84301. The trainer removed the keeper and frame to measure unobstructed goal-line crossings. It retained 9,191 of 10,240 shots that reached the line without bouncing and fitted a polynomial inverse model by recursive ridge regression. Inputs are desired lateral placement, height and boot speed.

The trainer scored each checkpoint on 256 validation targets from seed 39841. **Session 2** had the lowest root mean squared placement error at 2.540 mm, compared with 2.704 mm for session 20. The game uses the weights from session 2, fitted on the first 922 valid strikes.

On a separate 256-target test set from seed 57913, the selected checkpoint measured 2.531 mm RMS error, compared with 234.302 mm for the linear aiming rule. These placement tests exclude motor noise, rebounds and defenders. The full games include them.

## Full games

All 100 games with the selected checkpoint completed for seeds `8519 + 17011 * i`, with `i` from 0 through 99. Blue won 57 and Coral won 43. Forty games finished early, 29 ended on kick ten and 31 went to sudden death. Games lasted 6 to 42 kicks, or 21.53 to 143.58 simulated seconds.

| Final outcome | Kicks |
| ------------- | ----: |
| Goal          |   888 |
| Saved         |   182 |
| Wide          |    25 |
| Over          |    17 |
| Post          |    16 |
| Crossbar      |    30 |
| Total         | 1,158 |

Mean launch speed was 85.11 km/h. The keeper touched 322 attempts, of which 140 still scored. The frame was struck on 116 attempts, including 44 goals. A single attempt can touch both. The table counts each kick once and gives a goal precedence over any earlier contact.

A separate stress test used seeds `101 + 130019 * i` for `i` from 0 through 399. All 400 games ended with a winner across 4,289 kicks. Each tick maintained finite ball coordinates, a ball at or above the turf and fixed team ordering. Every sudden-death game ended after a complete pair of kicks.
