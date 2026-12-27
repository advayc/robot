# Arena

The sport switcher opens basketball and badminton. Both run locally. Drag to orbit or use **½ speed** to see contact.

## Half-court game

Can a robot team create an open shot, then recover if it misses? [Play 3v3](https://robots.advay.ca/arena) to see six robots play to 11. Leave **Auto plays** on for team decisions or call a jumper, three, layup or dunk. With **2 players**, take turns on one screen. Tap **Release** or press Space in the green zone to time the shot. Skipping the input leaves the controller in charge. **½× replay** reruns the last play from the same seed and inputs while the live score stays frozen.

Three controllers trained for five rounds each on a Tesla T4. Training used simulated play. The [NBA film study on spacing](https://www.nba.com/news/finals-film-study-empty-corners-and-screen-angles) and [Jr. NBA rebounding guide](https://jr.nba.com/chris-bosh-shows-you-how-to-rebound/) informed the tactics and poses.

- **Create space.** The [team policy](../training/half_court/team.py) evaluates two receivers and four finishes per receiver. A shared controller accelerates players toward their assignments. Game rules set routes, vary defensive coverage and decide when to pass out of a drive to an open teammate.
- **Finish.** The [shooting controller](../training/half_court/finish.py) learns the push against the floor and the force of the shooting hand. Jumpers use a continuous lift and a high release. Layups aim for the glass. Dunks release downward above the rim. A closing defender can deflect any of them.
- **Recover.** One player from each side chases a miss. The [rebound controller](../training/half_court/rebound.py) predicts the force for the last 14 grounded steps of the simulation. Momentum carries each robot toward the falling ball. The winner must reach it with both hands for an overhead catch. An offensive rebound near the hoop leads to another shot after landing and planting.

The [game](../src/arena/half-court/game.ts) advances a 0.62 kg ball at 120 Hz. A spring and damper model grip. Hand forces transfer momentum between the ball and the player. Gravity, defenders, the glass and the rim affect the shot. Only a downward crossing inside the ring scores. The [court dimensions](https://official.nba.com/rule-no-1-court-dimensions-equipment/) include a 3.048 m rim and a 7.239 m arc.

The six players use 88 kg bodies with horizontal collisions and vertical jumps. [Inverse kinematics](../src/arena/half-court/rig.ts) poses the 1.61× G1 meshes over those trajectories. The game omits joint torques, finger-level contact, fouls and full-court rules. The G1 lab below simulates an individual robot's joints.

### What the tests measured

All [100 seeded games](../training/half_court/games.json) reached a winner and included all four finishes. The teams took 225 shots after kick-outs and 179 second-chance shots. They secured 200 rebounds above 2.3 m. They made 273 of 288 layups and 208 of 233 dunks, down from every attempt on the [previous run](https://github.com/advayc/vla-sim/blob/3490337/training/half_court/games.json). Finishing near the basket remains unusually easy. A deflection counts as a contact even if the ball still drops in.

In [16,384 held-out jump trials](../training/half_court/rebound-report.json), mean distance from the target at the interception time dropped from 48.83 cm with a fixed 3,100 N push and no steering to 4.30 cm with the trained controller. Mean absolute vertical speed at that instant rose from 0.71 to 0.99 m/s. This test isolates jump accuracy. Opponents, rim bounces and catch checks only enter the game evaluation.

## G1 shooting lab

The [G1 lab](https://robots.advay.ca/arena?mode=shot) opens on a two-handed set shot. The real-size G1 starts with a 24 cm, 0.62 kg ball between its palms, loads its knees and extends through the release. The free base and free ball advance in MuJoCo at 500 Hz. The [controller](../src/arena/humanoid/trained.ts) writes only force-limited joint targets. Ankle feedback uses the measured pelvis motion. The moving net reads the ball position and has no influence on the ball or score.

Choose 1.75 m or [2.80 m](https://robots.advay.ca/arena?range=long) before the shot. Both use a 3.05 m rim and the same starting pose. The model has rigid palm contacts, so this drill does not model independent finger control, dribbling, a defender or a one-handed jump shot. See the [training and validation record](shot-training.md) for the five-round search and browser measurements.

## Contact lab

The [contact lab](https://robots.advay.ca/arena?mode=contact) uses the free-base, 29-servo G1 with rigid rubber hands. A pose search and physical settling produced the initial two-handed hold. The ball center starts 0.99 m above the floor, 0.26 m in front of the robot. A local cross-entropy search in MuJoCo fitted the joint excursions and timing in [set-shot.json](../src/arena/humanoid/set-shot.json).

The [controller](../src/arena/humanoid/set-shot.ts) bends the knees, drives through the hips, extends the elbows and rolls the wrists. The guide arm relaxes first. Ankle feedback counters drift. Only servo targets change after reset. The 20 cm ball flies freely toward a 1.05 m practice hoop.

In the browser solver both styles kept contact with both rubber hands through the 0.6 s setup. Set shot reached 1.45 m and High arc reached 1.62 m. Both cleared the rim on the way down and recovered on all eight foot pads. These are repeatable shots from a fixed setup. The [earlier lift](g1-basketball.md) has separate test results.

## Badminton

[Badminton](https://robots.advay.ca/arena/badminton-return) opens on **Game to 21**. Press **Play** for continuous singles. The point winner serves next, from the right on even scores and the left on odd scores. At 20–20 a player needs a two-point lead, with a deciding point at 29–29. **Quick game to 5** is a straight race. **Full rally** plays one point. Select **Blue** or **Orange** to follow either robot, or replay a point at half speed without changing the score.

Two G1s play one free shuttle in a [shared MuJoCo scene](../public/arena/side-on-badminton/rally.xml). At each impact the receiver predicts the descending interception. The [footwork controller](../src/arena/side-on-badminton/footwork.js) picks a stride, step height, knee bend, stance and weight transfer. The [racket policy](../scripts/fit_rally.py) aims the face. A reachable short lift can trigger a jump smash. The legs push off, switch in the air and flex on landing. The opponent can block to keep the point alive. A deeper lift calls for a standing overhead. A tight drop can draw a lunge and a net reply.

The court runs at 2,000 physics steps per second. Each pelvis has three force-limited slides and fixed orientation. The vertical motor switches off for the jump, including the push and landing. The horizontal supports remain active. The robots use fixed grips and a dropped serve feed. This models supported singles with simplified officiating. It does not demonstrate independent balance or professional shot speeds.

Select **Serve**, **Drive**, **Lift**, **Backhand**, **Overhead clear**, **Drop**, **Jump smash** or **Net shot** for an isolated attempt. The [rally report](../reports/sports/badminton-learning/rally/validation.json) checks each mode on the same 12 seeds. The [footwork report](../reports/sports/badminton-learning/rally/footwork.json) compares movement and support with the earlier grounded controller. The [game report](../reports/sports/badminton-learning/rally/game.json) records each score, service side, shot sequence, flight and peak load.

With the shipped settings and seed 1, Blue won 21–16. The game took 371 seconds of simulated play. All 57 airborne strikes drove the shuttle downward and 53 drew a block. The peak vertical contact force was 2.74 kN. Across the separate 12-seed comparison the robots covered less distance per player per point, 4.08 m against 5.98 m in the grounded version. Both shot placement and stroke selection changed.

### Jump smash training

The [sampler](../scripts/smash_rollouts.mjs) ran 6,000 simulated jumps. It retained 5,598 trials after contact, launch direction, load and joint speed checks. The [trainer](../scripts/fit_smash.py) fitted 4,477 examples across five rounds on an NVIDIA Tesla T4. A separate seed with 1,121 examples selected [round five](../reports/sports/badminton-learning/rally/smash-fit.json). Contact height, incoming velocity and the intended outgoing velocity determine racket yaw, pitch, face speed and leg extension. The game limits the extension command to a narrower range than the sampler.

The [paired evaluation](../reports/sports/badminton-learning/rally/smash-evaluation.json) uses 128 fresh feeds and measures outgoing velocity nine milliseconds after contact. The fixed and trained commands both produced 128 downward hits. The mean velocity error fell from 0.47 to 0.21 m/s. The largest vertical contact force increased from 1.66 to 2.45 kN. This is an isolated strike test. Blocks and point outcomes are measured in the game.

The movement references include [split steps in World Championship singles](https://pubmed.ncbi.nlm.nih.gov/39752623/), [rear-court footwork](https://badminton-insight.com/4-types-of-footwork-into-the-forehand-rear-court-corner/) and [jump-smash mechanics](https://pubmed.ncbi.nlm.nih.gov/33663330/). All model training data came from the simulator.

### Footwork training

The [offline fit](../scripts/fit_footwork.py) compares eight commands for each of 1,000 approach and recovery movements. It penalizes effort, slip, loss of support, hard landings, joint speed and tracking error. The [fit report](../reports/sports/badminton-learning/rally/gait-fit.json) records five NVIDIA T4 training rounds with 100 complete movements reserved for selection. Its ranked cost measures selection among sampled candidates. The [paired test](../reports/sports/badminton-learning/rally/gait-evaluation.json) runs the actual network output against fixed middle settings on fresh movements. Mean peak force fell from 558 N to 465 N. Mean pelvis position error 70 ms after a movement increased from 0.16 to 0.24 mm. The largest such error was 29.7 mm.

### Shot training

Open **Shot training** below the court. **Simulate** runs up to 500 trials with a chosen seed. **Train** runs five rounds of racket yaw, pitch and power adjustments with a separate check on four new feeds per drill. A single drill takes 23 simulations. **All drills** takes 207. Replay a row to inspect its input, or export JSON for the exact feeds, settings, contacts and outcomes. The browser stores accepted changes locally and uses them for future shots. **Reset training** restores the shipped settings.

The first [racket fit](../reports/sports/badminton-learning/rally/fit.json) used 22,831 measured impacts on an NVIDIA T4 with 2,537 reserved for validation. A separate [five-round calibration](../reports/sports/badminton-learning/racket-calibration.json) improved six drills. It reduced mean landing error from 18.97 cm to 13.74 cm on 64 additional paired feeds with 64 in bounds in both passes. Those six corrections ship by default. Browser adjustments build on them.

### Free-grip lab

Choose **Forehand** for the balance and grasp experiment. It starts with an 88 g racket already in the fingers. A 0.76 s preparation brings the racket up and away from the hip before the feed. The original Unitree balance actor runs at 50 Hz. The [forehand](../src/arena/side-on-badminton/physics.js) adds joint offsets fitted to the racket position, face angle and speed at contact. The free arm counters the swing, then the arms settle back into guard. The simulation advances at 2,000 Hz.

The [forehand network](forehand-training.md) uses the measured free racket angle and an estimate of the shuttle position after 350 ms. It predicts a bounded wrist angle and shoulder lead. It never receives the feed index or expected result. The original balance network stays frozen.

The free shuttle uses quadratic drag acting 45 mm behind the center of mass. The controller computes angular velocity in world coordinates, separates spin about the shaft and applies airspeed-dependent damping to tumbling. The transverse coefficient is a simulation fit. See [The physics of badminton](https://iopscience.iop.org/article/10.1088/1367-2630/17/6/063001) for experimental work on the flip and stabilization. No measured 1:1 match to a particular shuttle is claimed.

The trained stroke returned all 13 original feeds and 49 of 52 held-out perturbations. The earlier steering rule returned 15 of 52 on the same perturbations. In both cases the robot retained the racket and recovered on all 52. The [original trial records](g1-badminton-side-on.md) describe the earlier stroke.

The grip camera uses the articulated wrists, palms and fourteen finger links from the [pinned Unitree G1 model](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1). Each mesh tracks its simulated body. The feather skirt and string pattern follow the measured shuttle and racket poses. Rebuild the visual asset with `python scripts/g1_hand_assets.py` after installing the project dependencies. The [Unitree license](../public/licenses/unitree-g1.txt) covers these meshes.

## Reproducing the training

From the repository root, install the project Node dependencies and use a Python environment with PyTorch. The measured runs used a Tesla T4. Use `--device cpu` for local fitting. These commands replace the corresponding generated models and reports. Different PyTorch versions and devices can change the fit.

```sh
python training/half_court/finish.py --device cuda --output .cache/finish
cp .cache/finish/finish.json src/arena/half-court/finish.json
cp .cache/finish/finish-training.json training/half_court/finish-training.json
python training/half_court/team.py --device cuda --model src/arena/half-court/team.json --report training/half_court/team-report.json
python training/half_court/rebound.py --device cuda --model src/arena/half-court/rebound.json --report training/half_court/rebound-report.json
node --import tsx scripts/evaluate-half-court.ts

mkdir -p .cache/footwork
for i in 0 1 2 3 4; do
  node scripts/footwork_rollouts.mjs ".cache/footwork/train-$i.json" 200 "$((640757 + i * 7907))"
done
python scripts/fit_footwork.py .cache/footwork/train-*.json --device cuda --output src/arena/side-on-badminton/gait.json --report reports/sports/badminton-learning/rally/gait-fit.json
node scripts/footwork_rollouts.mjs reports/sports/badminton-learning/rally/gait-evaluation.json 256 935791 evaluate
git show 0084f56:reports/sports/badminton-learning/rally/footwork.json > .cache/footwork/grounded.json
node scripts/validate_footwork.mjs reports/sports/badminton-learning/rally/footwork.json 12 .cache/footwork/grounded.json

mkdir -p .cache/smash
for i in 0 1 2 3 4; do
  node scripts/smash_rollouts.mjs ".cache/smash/jump-$i.json" 1200 "$((642013 + i * 7907))"
done
python scripts/fit_smash.py .cache/smash/jump-*.json --device cuda --output src/arena/side-on-badminton/smash.json --report reports/sports/badminton-learning/rally/smash-fit.json
node scripts/smash_rollouts.mjs reports/sports/badminton-learning/rally/smash-evaluation.json 128 973761 evaluate
node --import tsx scripts/validate_match.mjs reports/sports/badminton-learning/rally/game.json

node scripts/rally_rollouts.mjs .cache/impacts.json
python scripts/fit_rally.py .cache/impacts.json src/arena/side-on-badminton/impact.json --device cuda --report reports/sports/badminton-learning/rally/fit.json
node --import tsx scripts/evaluate-racket-training.ts .cache/racket-trials.json
node scripts/validate_rally.mjs reports/sports/badminton-learning/rally/validation.json 12
```

## Verification

Run `node --import tsx --test tests/half-court.test.ts tests/basketball-rebound.test.ts tests/team.test.ts tests/humanoid-arena.test.ts tests/badminton-match.test.ts tests/badminton-rally.test.ts tests/badminton-training.test.ts tests/side-on-badminton-core.test.ts` to check contact, release, scoring, grip and recovery. The tests also replay the earlier controllers separately so their historical results stay reproducible.

## Archived stationary shooting benchmark

The [stationary benchmark](https://robots.advay.ca/arena/basketball) remains available by direct link. Its motor-driven paddle shoots a ball under local browser physics.

![Editable sports shooting state machine](../public/media/diagrams/arena-shot.svg)

[Open the editable Excalidraw file](../public/media/diagrams/arena-shot.excalidraw).
Regenerate the identical SVG and editable diagram with
`python scripts/arena_diagram.py`.

## What actually happens on a shot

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

## Other sport modes

Open the [stationary badminton benchmark](https://robots.advay.ca/arena/badminton) directly for a separate real racket/shuttle task. Its [training and physical scoring contract](../training/sports/BADMINTON.md) is distinct from basketball.

## Supported vs planned

| Available now | Not yet supported |
|---|---|
| Real basketball shooting and collision scene | Full regulation court and rules |
| Bounded motor and learned one-action policy | Whole-body passing, catching, dribbling, dunking |
| Manual / learned attempts, 2-point scoreboard, reset | Dodgeball, soccer and other sports |
| Local structured coach commands | General VLA sports coaching, opposition, team tactics |
| Responsive offline browser court, slow motion, camera views | Multi-agent training, self-play and tournaments |

The pretrained basketball policy is independent of the existing locomotion and
language VLA models. The browser uses MuJoCo WASM and simple local policy
evaluation; it does not run CUDA training. See the [sports training documentation](../training/sports/README.md)
for the native MuJoCo CPU and CUDA/Warp workflow and exact separate measured results. The shipped CPU-trained policy passed 60/60 independent CPU holdouts and 12/12 in a separate real Tesla T4 evaluation. A bounded GPU-trained pilot was worse than constant power on its 12-case holdout (9/12 versus 10/12 on both CUDA and CPU), so its coefficients are retained only as research evidence and do not replace the bundled policy.
