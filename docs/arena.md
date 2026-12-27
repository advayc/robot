# Basketball and badminton

The [simulator](https://robots.advay.ca/) at `/` runs the [vision–language–action policy](research.md). The two games have their own controllers and run locally in the browser. Drag to orbit or select **½ speed** to see contact.

| Open | What runs | What to measure |
| --- | --- | --- |
| [3v3 basketball](https://robots.advay.ca/arena) at `/arena` | A 120 Hz half-court simulation with six players | Shot selection, makes, kick-outs and rebounds |
| [Badminton singles](https://robots.advay.ca/arena/badminton-return) at `/arena/badminton-return` | Two supported G1s in MuJoCo at 2,000 Hz | Rallies, serves, flight, blocks and point outcomes |

[Experiments](https://robots.advay.ca/research) at `/research` groups the earlier [sports drills and benchmarks](#archived-sports-experiments). The [G1 shooting lab](#g1-shooting-lab) and [free-grip lab](#free-grip-lab) use different physics from their respective games.

## Half-court game

Press **Play** to start. Blue and Coral play to 11. A basket from outside the arc is worth three points and other baskets are worth two. Leave **Auto plays** on or choose **Jump shot**, **Three-pointer**, **Layup** or **Dunk** for the next play. Call **Drive & kick** to start with a wing pass. The weak-side defender helps in the lane, giving the driver a chance to pass to the open shooter. The readout shows both jersey numbers for each pass.

With **2 players** checked, take turns on one screen. The game pauses for a new call after a team clears the ball. Tap **Release** or press Space in the green zone to time the shot. Skipping the input leaves the controller in charge. **½× replay** reruns the last shot from the same seed and inputs while the live score stays frozen. Press **Resume** to continue after replay.

Each of the three controllers trained for five rounds on a Tesla T4 using simulated play. The [NBA film study on spacing](https://www.nba.com/news/finals-film-study-empty-corners-and-screen-angles) and [Jr. NBA rebounding guide](https://jr.nba.com/chris-bosh-shows-you-how-to-rebound/) informed the tactics and poses.

- **Create space.** On automatic plays the [team policy](../training/half_court/team.py) evaluates two receivers and four finishes per receiver. Calling a finish narrows the choice to two receivers. Drive & kick starts from a layup read and keeps the pass option open. A shared controller accelerates players toward their assignments. Game rules set routes, vary defensive coverage and decide when to pass out of a drive to an open teammate.
- **Finish.** The [shooting controller](../training/half_court/finish.py) learns the push against the floor and the force of the shooting hand. Jumpers use a continuous lift and a high release. Layups aim for the glass. Dunks release downward above the rim. A closing defender can deflect any of them.
- **Recover.** One player from each side chases a miss. The [rebound controller](../training/half_court/rebound.py) predicts the force for the last 14 grounded steps of the simulation. Momentum carries each robot toward the falling ball. An airborne catch requires the ball to be within reach of both hands. Players can also collect a loose ball on the ground. An offensive rebound near the hoop leads to another shot after landing and planting.

The [game](../src/arena/half-court/game.ts) advances a 0.62 kg ball at 120 Hz. A spring and damper simulate each player’s grip. Hand forces transfer momentum between the ball and the player. Gravity, defenders, the glass and the rim affect the shot. Only a downward crossing inside the ring scores. The [court dimensions](https://official.nba.com/rule-no-1-court-dimensions-equipment/) include a 3.048 m rim and a 7.239 m arc.

The six players use 88 kg bodies with horizontal collisions and vertical jumps. [Inverse kinematics](../src/arena/half-court/rig.ts) poses the 1.61× G1 meshes over those trajectories. The passer loads both arms and follows through. Receivers turn and reach before the ball arrives. The rig limits joint rotation between poses, rolls the foot at takeoff and bends the knees on landing. Loose-ball pickups can still leave a gap between a hand and the ball. The game omits joint torques, finger-level contact, fouls and full-court rules. The [G1 lab](#g1-shooting-lab) simulates an individual robot’s joints.

![How three controllers train separately and then play 100 games](../public/media/diagrams/train-3v3.svg)

The jerseys, numbers and trim follow the displayed G1 body segments. They add no collision shapes or cloth forces. Both sports use the same uniform renderer.

### What the tests measured

The [team report](../training/half_court/team-report.json) evaluates opening choices on 4,096 held-out formations. The [finishing report](../training/half_court/finish-training.json) tests 8,192 attempts per finish without a rim collision model or defenders. Use the full games below to estimate how often shots went in against opponents.

All [100 seeded games](../training/half_court/games.json) reached a winner and included all four finishes. The teams made 91 of 225 shots after kick-outs and took 179 second-chance shots. They secured 200 rebounds above 2.3 m. They made 273 of 288 layups and 208 of 233 dunks, down from every attempt on the [previous run](https://github.com/advayc/vla-sim/blob/3490337/training/half_court/games.json). Finishing near the basket remains unusually easy. A deflection counts as a contact even if the ball still drops in.

In [16,384 held-out jump trials](../training/half_court/rebound-report.json), mean distance from the target at the interception time dropped from 48.83 cm with a fixed 3,100 N push and no steering to 4.30 cm with the trained controller. Mean absolute vertical speed at that instant rose from 0.71 to 0.99 m/s. This test isolates jump accuracy. Opponents, rim bounces and catch checks only enter the game evaluation.

## Badminton

The default is **Game to 21**. Press **Play** for continuous singles. Blue serves first. The [scoring rules](../src/arena/side-on-badminton/match.ts) give the next serve to the point winner, from the right on even server scores and the left on odd scores. A timeout repeats service on a fresh feed without awarding a point. At 20–20 a player needs a two-point lead, with a deciding point at 29–29. **Quick game to 5** is a straight race. **Full rally** plays one point. Select **Blue** or **Orange** to follow either robot, or replay a point at half speed without changing the score.

Two G1s share one free shuttle throughout each point in a [single MuJoCo scene](../public/arena/side-on-badminton/rally.xml). The server holds the shuttle by the skirt, releases it and strikes the cork with a short backhand swing. The [service controller](../src/arena/side-on-badminton/service.js) uses a different arm pose and fit for each diagonal. During the hold, a support force balances the shuttle’s weight at the guide hand. Removing that force lets it fall about 7.6 cm in 125 ms. The string contact sends the shuttle out at about 0.945 m above the floor. The same free body continues through the point.

The receiver loads both knees before the strike. Both players keep their feet planted through service, then estimate where to intercept the shuttle after each hit. The [footwork controller](../src/arena/side-on-badminton/footwork.js) chooses a stride, step height, knee bend, stance and weight transfer. Wide drives and deeper lifts pull the receiver away from base. Faster approaches use longer, lower steps with a short cruising phase. For a tight drop, the racket foot plants last on the lunge and leaves first on recovery. Players brake earlier on long diagonal retreats to avoid jamming the trailing foot. The [rally controller](../src/arena/side-on-badminton/rally.js) chooses a stroke and uses a [trained impact model](../scripts/fit_rally.py) to aim the racket face.

A short lift can trigger a [jump smash](../src/arena/side-on-badminton/smash.js). The hitter turns sideways, raises the guide arm and loads the elbow. As the legs push off and switch, the torso unwinds and the forearm turns the strings into the shuttle. The racket travels across the body as the knees absorb the landing. The defender brings the racket to the middle before choosing a block from the shuttle's actual flight. On the ground, [clears and drops](../src/arena/side-on-badminton/strokes.js) share an overhead preparation. Backhands, drives and net replies have their own swings and recoveries.

The court runs at 2,000 physics steps per second. The viewer briefly buffers 120 Hz poses and interpolates body positions and orientations between samples. It never feeds the display pose back into the simulation. Each pelvis has three force-limited slides and fixed orientation. The vertical motor switches off for the jump, including the push and landing. The horizontal supports remain active. The robots use fixed racket grips. The hand support approximates holding the skirt. The simulation models assisted singles with simplified officiating. Independent balance and professional shot speeds remain outside its scope.

Select **Serve**, **Drive**, **Lift**, **Backhand**, **Overhead clear**, **Drop**, **Jump smash** or **Net shot** for an isolated attempt. The [rally report](../reports/sports/badminton-learning/rally/validation.json) checks these eight drills and **Full rally** on the same 12 seeds each. The [footwork report](../reports/sports/badminton-learning/rally/footwork.json) compares movement and support with the earlier grounded controller. The [game report](../reports/sports/badminton-learning/rally/game.json) records each score, service side, shot sequence, flight and peak load.

In the [recorded game](../reports/sports/badminton-learning/rally/game.json) starting at seed 1, Orange won 21–10. The 31 points took 264 seconds of simulated play with 256 cork-to-string contacts and no timeouts. All 31 airborne strikes drove the shuttle downward and 29 drew a block. The average smash left the strings at 13.25 m/s from 1.98 m above the court. The largest vertical support force was 2.83 kN. Five points exceeded the 2.5 kN filter used to select individual training jumps. The filter does not cap forces in open play.

### Service and movement

The service motion follows the low backhand example in the [BWF coaching manual, page 115](https://www.badminton-israel.co.il/newsNdata/General/CoachEducationBWF/BWF_Coach_Manual_Level_1.pdf#page=115) and the diagonal court, foot position and strike height requirements in [Law 9](https://badminton.dk/wp-content/uploads/2024/12/Section-4.1-Laws-of-Badminton-12-December-2024-V5.0-.pdf#page=6). The [serve test](../tests/badminton-rally.test.ts) checks both robots on both sides and lets each serve land without a return.

The [72 service trials](../reports/sports/badminton-learning/rally/service.json) vary yaw, pitch and racket speed. Each row records the simulated velocity after impact. For each diagonal, a least-squares fit maps the three exit velocity components and a constant to those three racket settings. At runtime the controller aims for a short diagonal landing, then uses the fit to choose the swing. All 12 [evaluation serves](../reports/sports/badminton-learning/rally/validation.json) landed in bounds with a mean target error of 3.74 cm.

In [32 paired points](../reports/sports/badminton-learning/rally/singles.json), each player covered 0.548 m per second of simulated play, up from 0.433 m at `eb06142`. Average travel rose from 4.50 to 4.92 m per player per point. Wider targets and earlier finishes reduced the mean from 10.19 to 8.75 contacts. This comparison uses the same starting conditions, without changing playback speed.

To repeat it, use `createRally().run` at 120 Hz with the court and engine from [the evaluator](../scripts/validate_rally.mjs). For point index `i` from 0 to 31, use seed `1 + 35179 * i`, server `(i >> 1) % 2` and right service on even indices. Sum each pelvis’s horizontal distance between consecutive samples, then divide the total for both players by twice the combined point durations. The [match report](../reports/sports/badminton-learning/rally/game.json) samples every physics step and follows the winner’s serve instead.

![Racket, footwork and jump training for the two-player rally](../public/media/diagrams/train-rally.svg)

### Jump smash training

Think of training as target practice. The simulator tries different leg pushes and swings and records where the shuttle goes. The model learns to work backwards from the return it wants to hit. In a rally the controller times the jump and coordinates the limbs. MuJoCo calculates the push against the floor, the contact with the strings and the shuttle’s flight.

The [sampler](../scripts/smash_rollouts.mjs) ran 8,000 simulated jumps. It retained 7,208 trials after contact, direction, load and joint speed checks. The [trainer](../scripts/fit_smash.py) fitted 5,774 examples across five rounds on an NVIDIA Tesla T4. A separate seed with 1,434 examples selected [round five](../reports/sports/badminton-learning/rally/smash-fit.json). The network predicts racket yaw, pitch, face speed and leg extension from contact height, incoming velocity and the desired exit velocity. The controller solves the contact pose, coordinates the joints and narrows the extension range for landing.

The [paired evaluation](../reports/sports/badminton-learning/rally/smash-evaluation.json) measures the difference between requested and actual velocity vectors nine milliseconds after contact. With the higher jump and 128 fresh feeds, mean error was 0.99 m/s with a fixed command, 1.06 m/s with the [previous weights](../reports/sports/badminton-learning/rally/smash-previous.json) and 0.35 m/s after retraining. All three produced 128 downward strikes. Peak vertical forces were 2,091 N, 2,113 N and 2,511 N respectively. These feeds test the higher interception point. Scores from older, lower feeds are not directly comparable.

The [motion check](../scripts/measure_smash.mjs) compares the [previous controller](../reports/sports/badminton-learning/rally/smash-mechanics-2c2ee5e.json) with the [new jump](../reports/sports/badminton-learning/rally/smash-mechanics.json) on eight paired seeds. Both runs use the same incoming velocity and vary the target height to match the jump. A deeper crouch and faster extension raise the center of mass by 34 cm above the ready stance, up from 18 cm. Both shoes clear the ground by at least 33 cm on average at the top of the jump, up from 15 cm. Airtime increased from 0.35 to 0.50 seconds. The strike occurs about 7 ms after the apex. Average downward shuttle speed increased from 1.57 to 3.02 m/s.

The check samples the lowest point on either shoe every 0.5 ms and counts flight while both shoes clear the court by more than 3 mm. This avoids mistaking the racket impulse for a landing. The vertical motor stayed off on every airborne sample.

Motion references include [split steps in World Championship singles](https://pubmed.ncbi.nlm.nih.gov/39752623/), [rear-court footwork](https://badminton-insight.com/4-types-of-footwork-into-the-forehand-rear-court-corner/), [smash preparation and follow-through](https://badminton-insight.com/how-to-smash-in-badminton/) [planting and takeoff](https://ojs.ub.uni-konstanz.de/cpa/article/view/1970) and [jump-smash kinematics](https://www.mdpi.com/2076-3417/10/4/1248). They informed the movement design. All model training data came from the simulator.

### Footwork training

The [offline fit](../scripts/fit_footwork.py) compares eight commands for each of 1,000 approach and recovery movements. It penalizes effort, slip, loss of support, hard landings, joint speed and tracking error. The [fit report](../reports/sports/badminton-learning/rally/gait-fit.json) records five NVIDIA T4 training rounds with 100 complete movements reserved for selection. Round one had the lowest validation loss. Its ranked cost measures selection among sampled candidates. The [paired test](../reports/sports/badminton-learning/rally/gait-evaluation.json) runs the actual network output against fixed middle settings on 256 fresh movements. Mean peak force fell from 558 N to 465 N. Mean pelvis position error 70 ms after a movement increased from 0.16 to 0.24 mm. The largest such error was 29.7 mm.

### Shot training

Open **Shot training** below the court and choose a drill and seed. **Simulate** runs up to 500 trials. In **Train** mode, select **Train 5 rounds**. Each round compares three settings on the same feed. Four fresh feeds then test the starting and proposed settings side by side. That makes 23 simulations per drill and 207 for **All drills**, which includes **Rally** and the eight practice shots.

The [training loop](../src/arena/side-on-badminton/training-loop.ts) accepts more legal shots or, on a tie, a reduction in mean landing error of more than 5 mm. **Rally** instead rewards more net crossings with positive clearance. Replay a row to inspect it or use **Export JSON** to save the feeds, settings, contacts and outcomes. Accepted changes stay in this browser when local storage is available. Each drill keeps its own adjustments. Singles uses **Rally** settings. **Reset training** clears local adjustments and restores the shipped settings.

The [original racket fit](../reports/sports/badminton-learning/rally/fit.json) used 22,831 measured impacts on an NVIDIA T4 with 2,537 reserved for validation. The [archived calibration](../reports/sports/badminton-learning/racket-calibration.json) at revision `5d10aec` improved six drills. Mean landing error fell from 18.97 cm to 13.74 cm on 64 additional paired feeds with 64 in bounds in both passes. Five of those presets remain active. The dedicated low backhand fit replaces the old serve correction. The footwork and jump smash changed later, so this comparison measures the earlier drills only.

### Free-grip lab

Choose [Forehand](https://robots.advay.ca/arena/badminton-return?drill=forehand) for the balance and grasp experiment or **Hold still** for the passive comparison. Both expose a separate feed selector. Each attempt starts with an 88 g racket already in the fingers. A 0.76 s preparation brings the racket up and away from the hip before the feed. The original Unitree balance actor runs at 50 Hz. The [forehand](../src/arena/side-on-badminton/physics.js) adds joint offsets fitted to the racket position, face angle and speed at contact. The free arm counters the swing, then the arms settle back into guard. The simulation advances at 2,000 Hz.

The [forehand network](forehand-training.md) uses the measured free racket angle and an estimate of the shuttle position after 350 ms. It predicts a bounded wrist angle and shoulder lead. It never receives the feed index or expected result. The original balance network stays frozen.

The free shuttle uses quadratic drag acting 45 mm behind the center of mass. The controller computes angular velocity in world coordinates, separates spin about the shaft and applies airspeed-dependent damping to tumbling. The transverse coefficient is a simulation fit. See [The physics of badminton](https://iopscience.iop.org/article/10.1088/1367-2630/17/6/063001) for experimental work on the flip and stabilization. No measured 1:1 match to a particular shuttle is claimed.

The trained stroke returned all 13 original feeds and 49 of 52 held-out perturbations. The earlier steering rule returned 15 of 52 on the same perturbations. In both cases the robot retained the racket and recovered on all 52. The [original trial records](g1-badminton-side-on.md) describe the earlier stroke.

The grip camera uses the articulated wrists, palms and fourteen finger links from the [pinned Unitree G1 model](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1). Each mesh tracks its simulated body. The feather skirt and string pattern follow the measured shuttle and racket poses. Rebuild the visual asset with `python scripts/g1_hand_assets.py` after installing the project dependencies. The [Unitree license](../public/licenses/unitree-g1.txt) covers these meshes.

## G1 shooting lab

Choose [G1 shooting lab](https://robots.advay.ca/arena?mode=shot) for a two-handed set shot. The real-size G1 starts with a 24 cm, 0.62 kg ball between its palms, loads its knees and extends through the release. The free base and free ball advance in MuJoCo at 500 Hz. The [controller](../src/arena/humanoid/trained.ts) writes only force-limited joint targets. Ankle feedback uses the measured pelvis motion. The moving net reads the ball position and has no influence on the ball or score.

Choose 1.75 m or [2.80 m](https://robots.advay.ca/arena?mode=shot&range=long) before the shot. Both use a 3.05 m rim and the same starting pose. The model has rigid palm contacts, so this drill does not model independent finger control, dribbling, a defender or a one-handed jump shot. See the [training and validation record](shot-training.md) for the five-round search and browser measurements.

## Contact lab

The [Two-hand lift](https://robots.advay.ca/arena?mode=contact) experiment uses the free-base, 29-servo G1 with rigid rubber hands. A pose search and physical settling produced the initial two-handed hold. The ball center starts 0.99 m above the floor, 0.26 m in front of the robot. A local cross-entropy search in MuJoCo fitted the joint excursions and timing in [set-shot.json](../src/arena/humanoid/set-shot.json).

The [controller](../src/arena/humanoid/set-shot.ts) bends the knees, drives through the hips, extends the elbows and rolls the wrists. The guide arm relaxes first. Ankle feedback counters drift. Only servo targets change after reset. The 20 cm ball flies freely toward a 1.05 m practice hoop.

In the browser solver both styles kept contact with both rubber hands through the 0.6 s setup. Set shot reached 1.45 m and High arc reached 1.62 m. Both cleared the rim on the way down and recovered on all eight foot pads. These are repeatable shots from a fixed setup. The [earlier lift](g1-basketball.md) has separate test results.

## Verification

Run from a full checkout with the Node dependencies installed. These tests use the game code and simulation engines directly.

```sh
node --import tsx --test tests/half-court.test.ts tests/basketball-rebound.test.ts \
  tests/team.test.ts tests/humanoid-arena.test.ts
node --import tsx --test tests/badminton-match.test.ts tests/badminton-rally.test.ts \
  tests/badminton-training.test.ts tests/side-on-badminton-core.test.ts
```

For the controls on an existing static build, use `npm run test:humanoid-arena` for 3v3 and the G1 labs, `npm run test:side-on-badminton` for singles and the free-grip lab, and `node tests/badminton-training-browser.mjs` for local training. The older `test:arena` and `test:badminton` scripts exercise the stationary benchmarks.

### Replay the recorded games

The [3v3 evaluator](../scripts/evaluate-half-court.ts) writes to a fixed path. The commands below run it in a temporary copy of the measured revision under `artifacts/` so the original report stays intact. Use a clone with the referenced commits and run the blocks from the repository root. The copies use the root’s installed Node dependencies.

```sh
mkdir -p artifacts
court=$(mktemp -d artifacts/half-court.XXXXXX)
git archive 9b715e3 package.json tsconfig.json scripts/evaluate-half-court.ts \
  src/arena/half-court training/half_court | tar -x -C "$court"
(cd "$court" && node --import tsx scripts/evaluate-half-court.ts)
diff -u training/half_court/games.json "$court/training/half_court/games.json"
```

The [singles evaluator](../scripts/validate_match.mjs) reads the checkout’s models and accepts an output path, target score and first seed. The other commands check all nine rally and practice modes, recover the grounded comparison from `0084f56` and repeat the isolated jump tests. The previous controller and weights are available at `2c2ee5e`.

```sh
mkdir -p artifacts
out=$(mktemp -d artifacts/singles.XXXXXX)
node --import tsx scripts/validate_match.mjs "$out/game.json" 21 1
node scripts/validate_rally.mjs "$out/validation.json" 12
git show 0084f56:reports/sports/badminton-learning/rally/footwork.json > "$out/grounded.json"
node scripts/validate_footwork.mjs "$out/footwork.json" 12 "$out/grounded.json"
node scripts/smash_rollouts.mjs "$out/smash-evaluation.json" 128 1478803 evaluate
node scripts/measure_smash.mjs "$out/smash-mechanics.json"

# Use the previous controller for the motion comparison, then change only
# the weights in a copy of the current controller for the accuracy comparison.
mkdir -p "$out/previous/scripts" "$out/current/scripts"
calibration=reports/sports/badminton-learning/racket-calibration.json
git archive 2c2ee5e src/arena/side-on-badminton "$calibration" | tar -x -C "$out/previous"
cp scripts/measure_smash.mjs "$out/previous/scripts/"
cp src/arena/side-on-badminton/sole.js "$out/previous/src/arena/side-on-badminton/"
node "$out/previous/scripts/measure_smash.mjs" "$out/smash-mechanics-2c2ee5e.json"
mkdir -p "$out/current/src/arena" "$out/current/$(dirname "$calibration")"
cp "$calibration" "$out/current/$calibration"
cp -R src/arena/side-on-badminton "$out/current/src/arena/"
cp scripts/smash_rollouts.mjs "$out/current/scripts/"
cp "$out/previous/src/arena/side-on-badminton/smash.json" "$out/current/src/arena/side-on-badminton/"
node "$out/current/scripts/smash_rollouts.mjs" "$out/smash-previous.json" 128 1478803 evaluate
```

## Reproducing the training

The measured fits used PyTorch on a Tesla T4. The examples default to CPU. Set `device=cuda` in the same shell for CUDA-capable PyTorch. New weights and reports stay under `artifacts/`. Device and library versions can change the fit.

```sh
device=cpu
mkdir -p artifacts
fit=$(mktemp -d artifacts/sports-fit.XXXXXX)
python training/half_court/finish.py --device "$device" --output "$fit"
python training/half_court/team.py --device "$device" --model "$fit/team.json" --report "$fit/team-report.json"
python training/half_court/rebound.py --device "$device" --model "$fit/rebound.json" --report "$fit/rebound-report.json"

for i in 0 1 2 3 4; do
  node scripts/smash_rollouts.mjs "$fit/jump-$i.json" 1600 "$((961187 + i * 7907))"
done
python scripts/fit_smash.py "$fit"/jump-*.json --device "$device" \
  --output "$fit/smash.json" --report "$fit/smash-fit.json"
```

The evaluators import weights from source. To test a new 3v3 fit in the temporary court above, copy `finish.json`, `team.json` and `rebound.json` from `$fit` into `$court/src/arena/half-court/` and rerun the evaluator there. To test a new smash fit, use `src/arena/side-on-badminton/smash.json` in a separate copy of the repository. The single-robot [set shot](shot-training.md#reproduce) and [forehand](forehand-training.md#reproduce) have separate recipes.

### Archived impact and footwork fits

The two fits used different versions of the court. The [calibration script](../scripts/evaluate-racket-training.ts) always writes `reports/sports/badminton-learning/racket-calibration.json`, even when given another output path for trial details. The browser imports that file. Run the script in the extracted copy below to preserve the shipped presets. The calibration and gait evaluation read the original weights in each copy. The Python fits write separate candidates.

```sh
device=cpu
mkdir -p artifacts
for rev in 5d10aec 66ce02f; do
  dest=$(mktemp -d "artifacts/badminton-$rev.XXXXXX")
  git archive "$rev" package.json tsconfig.json scripts src/arena/side-on-badminton \
    public/arena/side-on-badminton reports/sports/badminton-learning/racket-calibration.json \
    | tar -x -C "$dest"
  if [ "$rev" = 5d10aec ]; then impact=$dest; else gait=$dest; fi
done
(
  cd "$impact" || exit 1
  node scripts/rally_rollouts.mjs impacts.json 26000 671952
  python scripts/fit_rally.py impacts.json impact.json --device "$device" --report fit.json
  node --import tsx scripts/evaluate-racket-training.ts racket-trials.json
)
(
  cd "$gait" || exit 1
  for i in 0 1 2 3 4; do
    node scripts/footwork_rollouts.mjs "train-$i.json" 200 "$((640757 + i * 7907))"
  done
  python scripts/fit_footwork.py train-*.json --device "$device" --output gait.json --report gait-fit.json
  node scripts/footwork_rollouts.mjs gait-evaluation.json 256 935791 evaluate
)
```

## Archived sports experiments

[Experiments](https://robots.advay.ca/research#sports) groups the earlier drills. Each has its own model, controller and success criteria. Keep these measurements separate from the two games.

| Experiment | Technical reference |
| --- | --- |
| [Basketball exchanges](https://robots.advay.ca/arena/reciprocal) | [Close passes, catches and carry-to-pass trials](g1-basketball-reciprocal.md) |
| [Basketball carry](https://robots.advay.ca/arena/carry) | [One supported step with possession](g1-basketball-carry.md) |
| [Table tennis](https://robots.advay.ca/arena/table-tennis) | [Free paddle and measured return](g1-table-tennis-ui.md) |
| [Soccer](https://robots.advay.ca/arena/soccer) | [Short pass and close dribble](g1-soccer-physical-ground-skills.md) |
| [Dodgeball](https://robots.advay.ca/arena/dodgeball) | [Foam-ball avoidance](g1-foam-dodgeball-defense.md) |
| [Volleyball pass](https://robots.advay.ca/humanoid-pass) and [defense](https://robots.advay.ca/humanoid-defense) | [Pass and exchange](humanoid-pass.md) and [defensive contact](humanoid-defense.md) |
| [Wrist-mounted badminton](https://robots.advay.ca/arena/humanoid-badminton) | [Standing return and misses](g1-badminton-research.md) |
| [Stationary badminton](https://robots.advay.ca/arena/badminton) | [Planar racket training and scoring](../training/sports/BADMINTON.md) |
| [Stationary basketball](https://robots.advay.ca/arena/basketball) | [Paddle training and scoring](../training/sports/README.md) |

### Archived stationary shooting benchmark

The [stationary benchmark](https://robots.advay.ca/arena/basketball) remains available by direct link. Its motor-driven paddle shoots a ball under local browser physics.

![Editable sports shooting state machine](../public/media/diagrams/arena-shot.svg)

[Open the editable Excalidraw file](../public/media/diagrams/arena-shot.excalidraw).
Regenerate the identical SVG and editable diagram with
`python scripts/arena_diagram.py`.

#### What actually happens on a shot

- **Reset** recreates the same arm, free ball and static collision world. Range
  sets the hoop's fixed position for that attempt; it cannot move mid-shot.
- **Manual / learned action**: set normalized motor force from 0 to 1 (0–130 N
  before joint/solver effects). The learned CEM contextual-bandit policy takes
  the exact hoop distance and chooses one bounded action. The browser verifies
  the policy's model SHA-256, observation, action and scoring contract.
- **Physics:** MuJoCo steps the 0.002-second model. The slide motor stops driving
  when its extension reaches 0.38 m. The paddle must actually contact the free
  ball to qualify; the source does not set the ball's position or velocity
  during the shot. Rim capsules, backboard and floor collide with the ball.
- **Scoring:** at the first downward crossing of the 2.15 m hoop plane, the
  browser interpolates position between consecutive physics steps. A make needs
  paddle contact and center distance ≤ 0.157 m (the conservative clear opening
  after accounting for the rim tube and ball radius). The first floor landing
  or 3-second time limit also stops scoring. A scored attempt earns 2 points.
  Exactly one result is logged per completed attempt. The scene continues for
  another 0.8 s purely to show the physical aftermath; nothing can re-score.
- **Rendering:** Three.js reads each MuJoCo geom's world position and orientation.
  The hardwood markings, seam texture, net cords and cosmetic robot panels are
  visual only; the depicted net doesn't collide with the ball. The trajectory
  is sampled from actual simulated basketball positions.

The simplified court is purpose-designed for simulation and is smaller than
regulation basketball. The hoop-height, distance, motor and ball parameters
are task-specific. The local coach grammar supports manual/learned shooting,
distance, pause/resume and resets. It rejects unsupported instructions rather
than claiming open-ended natural language understanding.

The [stationary basketball training record](../training/sports/README.md) covers native CPU and CUDA/Warp results. The CPU-trained paddle policy passed 60/60 independent CPU holdouts and 12/12 in a separate Tesla T4 evaluation. A bounded GPU-trained pilot scored 9/12 against 10/12 for constant power on both CUDA and CPU. The browser benchmark still uses the CPU-trained policy.
