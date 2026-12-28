# Penalty shootout

Blue and Coral alternate at the same goal. Blue takes the first kick. Each side has five kicks unless the trailing side runs out of chances to draw level. A tie after ten kicks starts sudden death. Both sides take a kick before the score decides each extra round.

The [IFAB shootout procedure](https://www.theifab.com/laws/latest/determining-the-outcome-of-a-match/) informs kick order and stopping rules. The simulation reuses the two robots and omits squad eligibility, substitutions and encroachment calls.

## How a kick works

The simulation runs at 120 Hz in metres. The spot sits at x = −11 and the goal line at x = 0. The striker takes five accelerating steps from an angle of about 25° to the shot. Each arm swings forward with the opposite foot. The left sole plants 10 cm behind and 33 cm beside the ball, 125 ms before contact. It stays fixed through the downswing and the first 130 ms of follow-through.

As the right heel rises, the left arm opens out and the shoulders turn away from the hips. The planted leg brakes the run. The chest turns back, the right knee extends and the boot sweeps down and forward. The striker lands on the kicking foot and takes two shorter steps to slow down. At normal playback speed, the ball leaves the spot 1.75 seconds into the attempt.

A sphere on the rotating boot transfers an impulse to the 430 g ball. The game requests a forward boot speed of 16.3–20.2 m/s before execution scatter. The resulting launch speed depends on the measured contact velocity, impact angle, effective striking mass and restitution. Missing contact leaves the ball still. Gravity, quadratic drag, turf friction and bounces govern free flight.

The keeper starts in a wide stance, observes the moving ball once after a seeded reaction delay and commits to a predicted interception. The keeper pushes sideways, reaches with both hands and folds the upper leg on landing. The collision capsules use the same shoulder mounts and joint solvers as the displayed G1. Four physics substeps per tick resolve contacts near the goal. A save or frame hit can rebound into the goal. The whole ball must cross the line inside the 7.32 m by 2.44 m opening.

**Follow** starts behind the striker, moves toward the goal with the shot and holds on the keeper through rebounds. Once the game records the result, the striker pumps an arm after a goal or drops the shoulders after a miss. A diving keeper plants the lower palm on the turf and pushes the chest up. These assisted poses start after the decision so they cannot turn a save into a goal.

After a goal, contact with the rear, side or roof of the net compresses a damped spring. The [net mesh](../src/arena/penalties/net.ts) forms a pocket around the ball using the same contact planes during live play and replay. This approximates net tension without simulating individual strands. Shots outside the goal do not interact with the net.

## Human movement references

- [Scurr and Hall, 2009, Tables 1–3](https://www.jssm.org/volume08/iss2/cap/jssm-08-230.pdf) filmed seven right-footed recreational players taking penalties. Most used three to five strides. At their chosen approach angles, the mean support-foot position was 9.7 cm behind and 32.7 cm beside the ball. The reported knee angles and kicking-leg range informed the motion fit.
- [Shan and colleagues, 2012, Figures 1–2](https://hrcak.srce.hr/file/139188#page=2) show how the non-kicking arm, trunk and kicking leg move together during loading and release. [Kellis and Katis, 2007](https://www.jssm.org/mobile/fulltextmobile.php?id=jssm-06-154.xml) describe the transfer of speed from thigh to lower leg and foot.
- [Ibrahim and colleagues, 2019](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2019.00015/full) studied how starting stance affects the keeper's push-off and dive.

These studies informed motion targets and timing. The simulated robot has different proportions from the players. The controller uses scripted footfall times, assisted balance and inverse kinematics. It fits six movement parameters and learns how to aim the boot. Target selection, execution scatter and goalkeeper reactions follow programmed rules. The results measure this simulator only.

## Reproduce the runs

Run these commands from the repository root. The first retrains movement and placement, writes [gait.json](../src/arena/penalties/gait.json) and [motor.json](../src/arena/penalties/motor.json), and records the rounds and full games in [report.json](../src/arena/penalties/report.json). The second replays 100 games with the saved weights. The third checks motion, contact, placement and scoring.

```sh
node --import tsx scripts/train-penalties.ts
node --import tsx scripts/train-penalties.ts --evaluate
node --import tsx --test tests/penalties.test.ts
```

## Training

The [movement fit](../scripts/fit-penalty-gait.ts) tested 16 candidates per round for 20 rounds with seed 12119. Each candidate ran four swings over 288 time samples each. The search varied pelvis height at plant and impact, lateral tilt, backswing height, follow-through distance and arm swing. It rewarded knee angles close to the filmed penalties and penalized overreach, excessive hand speed and poor arm timing. The mean loss fell from 20.409 to 0.560. The report's `motion.before` and `motion.after` use the new movement model before and after this fit.

The [aiming fit](../scripts/train-penalties.ts) used 20 rounds of 512 simulated strikes with seed 84301. It removed the keeper and frame, varied forward boot speed from 14.8 to 20.6 m/s and retained the 9,344 of 10,240 strikes that reached the line without bouncing. Recursive ridge regression fitted a fourth-degree polynomial that maps lateral placement, height and boot speed to yaw and lift.

Each checkpoint faced the same 256 validation targets from seed 39841. **Round 7** had the lowest root mean squared placement error at 0.698 mm, compared with 0.712 mm in round 20. The game uses the round 7 checkpoint, fitted on 3,270 valid strikes. An independent 256-target test with seed 57913 measured 0.718 mm, compared with 281.937 mm for the linear aiming rule. Both placement sets keep the previous 15–19 m/s speed range and exclude scatter, defenders and rebounds.

## Comparison with the previous controller

The knee measurements below use a centred 17 m/s swing with 0.2 radians of lift. A straight knee measures 180°. The game results use the same 100 seeds for both versions. Each shootout stops when one side wins, so the kick totals differ.

| Measure                    | Previous (`43ece05`) |            Retrained |
| -------------------------- | -------------------: | -------------------: |
| Pelvis height at impact    |              0.898 m |              1.151 m |
| Kicking knee at impact     |                84.1° |               154.4° |
| Support knee at impact     |                91.6° |               137.8° |
| Clean test placement error |             2.531 mm |             0.718 mm |
| Mean launch speed          |           85.11 km/h |           89.73 km/h |
| Goals                      | 888 of 1,158 (76.7%) | 873 of 1,143 (76.4%) |
| Saves                      |                  182 |                  183 |

## Full games

All 100 games finished for seeds `8519 + 17011 * i`, with `i` from 0 through 99. Blue won 60 and Coral won 40. Forty-four games finished early, 29 ended on kick ten and 27 went to sudden death. Games lasted 6 to 42 kicks, or 21.34 to 142.04 simulated seconds.

| Final outcome | Kicks |
| ------------- | ----: |
| Goal          |   873 |
| Saved         |   183 |
| Wide          |    27 |
| Over          |    16 |
| Post          |    20 |
| Crossbar      |    24 |
| Total         | 1,143 |

The keeper touched 304 attempts, of which 121 still scored. The frame was struck on 92 attempts, including 32 goals. A single attempt can touch both. The table counts each kick once and gives a goal precedence over any earlier contact.

A separate stress test used seeds `101 + 130019 * i` for `i` from 0 through 399. All 400 games ended with a winner across 4,549 kicks. The checks covered finite ball coordinates, turf height and fixed team ordering over 1,884,694 ticks. Every sudden-death game ended after a complete pair of kicks.
