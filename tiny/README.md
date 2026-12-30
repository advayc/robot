# Compact robot controllers

Eleven short Python programs drive seven sports and three manipulation tasks in MuJoCo. Basketball has two separate overhand shots. Each controller takes a few measured inputs, such as the position of the ball or the desired fingertip positions, and returns an action or updates motor targets. The programs contain no neural network. They have no camera input or language model.

The byte count covers the entire UTF-8 file in [policies](policies), including imports, helper expressions, packed coefficients and the final newline. Every film prints its controller and includes the same text in the MP4 comment. Soft wraps on screen preserve the text. The grey return marks live in the margin. Copy the file for executable line breaks.

The count excludes the Python and NumPy runtimes, simulator, reset posture, observations, scoring, offline tuning and renderer. The reset supplies the G1's standing posture, ready grip and a fresh vector of 29 starting servo targets on each tick. The programs are specific to these inputs and these models. [reference](reference) expands the formulas and parameters. [variants](variants) contains separate range tests and a smaller Shadow Hand controller.

## Run the same play

Use Python 3.11. Run commands from the directory containing `tiny/` and `public/`. In the download this is `Reproduce/`. The simulator runs on the CPU, so no GPU is needed to test a policy. The example commands are for macOS or Linux.

```sh
python3.11 -m venv .venv
. .venv/bin/activate
python -m pip install -r tiny/requirements.txt
python -m tiny.run basketball badminton
python -m tiny.run
python -m unittest -v tiny.test_controllers
```

The default for each task is the take shown beside the code. The program prints the seed, zero-based trial number, inputs and score as JSON. Running a shot with a different seed resamples the drill. A passive run uses the same physical setup and holds the starting servo targets after the reset.

The short test suite runs without precomputed results. It compares each opening with the readable controller, checks each stationary sports baseline and reproduces the two side-by-side stress cases. The larger audit below also compares every action and the recorded joint positions.

```sh
python -m tiny.run basketball --trial 33
python -m tiny.run basketball --trial 33 --passive
python -m tiny.run badminton --seed 193410
python -m tiny.run basketball --policy tiny/reference/basketball.py
python -m tiny.run hand --seed 637222 --policy tiny/variants/hand.py
```

## What the tests measure

The sports are single-play drills. Each has a free base, gravity and physical contacts. The G1 has 29 actuators. No script steers the ball toward a goal after contact. The shot, return or dodge only passes after a recovery check. Each task defines the exact thresholds in its `run` function. The film uses the first 128 active trials for its sports counters. The additional test sets have their own records.

| Program | Randomized setup | Key parts of a pass |
| --- | --- | --- |
| [basketball](basketball.py) | Rim 1.45–2.10 m from the origin, 3.05 m high. Grip displaced up to 2 mm on each axis. | Maintain loaded contact until release. The left guide comes off first, the right hand stays behind the ball, the entire ball clears the head and the wrist finishes high. Backspin, a clean make and a balanced landing are required. |
| [setshot](setshot.py) | Same height, 1.75 m from the origin. Independent 2 mm grip offsets. | Two-hand overhead release and clean basket. The checks include hand contacts, joint limits and recovery. |
| [badminton](badminton.py) | 7.8–10.6 m/s feeds with lateral and height variation. The alternate batch changes the height distribution. | One cork-first strike, net clearance and a landing inside the singles court. No self-contact or out-of-range command. |
| [tabletennis](tabletennis.py) | 4.75–6.05 m/s, varying lane, height and upward velocity. | One bounce on the robot's side, one moving paddle strike, then a legal bounce across the net. |
| [soccer](soccer.py) | Ball x from 0.300 to 0.375 m and y from −0.183 to −0.063 m. | One strike into a 3 × 2 m practice goal without a post hit. Check the plant foot and the return to standing. |
| [dodgeball](dodgeball.py) | A 140 g foam ball at 11–17 m/s, with horizontal and vertical variation. | Avoid contact as the ball crosses the robot's plane, then recover. |
| [volleyball](volleyball.py) | 4.6–5.9 m/s tosses through a 24 cm wide receive lane. | Forearm pass over the net and in bounds, with foot support and hand clearance. |
| [baseball](baseball.py) | 8.5–15.5 m/s front tosses through an 11 cm wide training window. | Drive a fair ball, retain the two-hand grip and recover without self-contact. |

Both basketball shots start with a held 0.62 kg ball. The simulator settles the pose under gravity, then applies 18 grip commands before the small grip perturbation. The ball is free. A clean basket excludes rim and backboard contact. The falling ball can subsequently touch the support post. Wrist and foot contact tests use the collision geometry in the model.

The jump shot encodes two bytes per coefficient. Six zero slots in the last row also store arm timing in milliseconds. The decoder takes those entries out before using the row for pose targets. A live check compares the unpacked timing, follow-through and recovery poses with the named arrays in the readable controller.

Badminton and table tennis use wrist-mounted rackets. The bat mounts to the right wrist and two compliant points hold the left grip. The hands on these implements are posed meshes. These drills do not test individually actuated fingers or tool pickup.

### Shuttle flight

The 5 g shuttle is free to translate and rotate. Quadratic drag acts 45 mm behind its center of mass. As in this project's side-on rally simulation, the feather skirt resists end-over-end motion more strongly as airspeed rises. Spin about the shaft has separate damping. Every 0.5 ms, the simulator uses the current orientation to rotate these moments into world coordinates. The camera follows the resulting trajectory. The model is an approximation of the turnover and damped oscillation described by [Cohen and colleagues](https://doi.org/10.1088/1367-2630/17/6/063001).

The flight check compares the cork axis with the direction of travel until the first landing. It allows 5 ms for compression against the strings. The cork must turn forward, stay forward and settle within 10° of the flight path by 250 ms. The archived trials include the first forward crossing, time to settle, number of extra reversals and largest error after 200 ms. The flight close-up uses two physics steps per video frame and the string close-up uses one. The opening, real-time play, racket contact, turnover and landing all show the same trial. In the full film, the court and tracking cameras advance six solver steps together on each frame until the cork touches the ground. Only the final three-way comparison changes the feed.

Run `python -m tiny.search.turnover` to compare the earlier air model with the corrected model on the same filmed stroke. This saves half-millisecond angle samples to `artifacts/tiny/data/turnover.json`. Only this diagnostic uses the earlier model.

### Public benchmarks

The official Gymnasium Robotics environments supply the resets, time limits and success functions. The films count goals satisfied at **every one of the last eight environment steps**. The reports also give final-step success.

* [FetchPickAndPlace-v4](https://robotics.farama.org/envs/fetch/pick_and_place/) uses the relative cube position and target displacement. The short gripper ramp relies on the environment clipping actions. The raw request can exceed the action box. Equivalence is checked at the clipping boundary and on the resulting states.
* [HandReach-v3](https://robotics.farama.org/envs/shadow_dexterous_hand/reach/) uses four target-dependent maps and a home pose. The ring finger has six extra quadratic terms. The aggregate goal tolerance is 10 mm across all 15 coordinates. The environment sometimes assigns the reset pose as its goal. Moving goals are counted separately in the summary.
* [AdroitHandHammer-v2](https://robotics.farama.org/envs/adroit_hand/adroit_hammer/) uses nail height and five smooth phases. A separate replay checks the contacts and grip at the individual physics steps.

## Reproduce the measurements

The download includes the trial records and checksums. From a fresh repository checkout, first run the audit below to generate them. Results go under `artifacts/tiny/`. Running the audit again replaces the corresponding local records. Leave assertions enabled.

```sh
python -m tiny.run --audit --extra
python -m tiny.verify --extra
python -m tiny.results --primary
```

A quick check on a packaged batch is `python -m tiny.verify basketball badminton --n 1`. Without `--n`, the verifier replays all stored starts. It compares the command vectors, runs the descriptive version from a separate reset and compares the complete recorded position arrays byte for byte, including the ball or implement where applicable. Fetch and HandReach record those arrays at environment steps. The other programs record every solver step. Each replay must also reproduce the archived metrics. The matching counts and digests are in `artifacts/tiny/equivalence/`.

These are same-build comparisons. Different math libraries, CPU architectures, solver versions and floating-point reductions can produce different contacts. To compare two controllers on another machine, rebuild the audit there first. Keep the supplied results for comparison.

### Fresh starts

After freezing the eight sports programs, we tested each on another 128 starts using seeds 20261230 through 20261237. These records stay separate in `artifacts/tiny/fresh/`. Each includes the stationary comparison and an independent replay using the readable program. The summary checks that none of these starts duplicates another trial for that task. The counts printed in the movies refer to the original batches.

The download already includes these records. Run the first command to regenerate them. Run the second after the range tests below, or directly on the packaged data.

```sh
python -m tiny.search.fresh_runs
python -m tiny.results --fresh --output artifacts/tiny/with-fresh.json
```

### Change one condition

The extended tests move the hoop from 2.10 to 2.31 m or increase shuttle speed from 10.60 to 11.66 m/s. Grip offsets, or launch height and lane, stay fixed within a pair. The original and extended controllers each run both settings. The higher-speed swing delays preparation and reduces shoulder windup. The longer shot adjusts its waist and arm commands using distance and grip. The adjustments vanish at the old limit.

```sh
for game in basketball badminton
do
    python -m tiny.search.extension "$game"
    python -m tiny.search.extension "$game" --adapted
    python -m tiny.search.range_check "$game"
done
python -m tiny.search.arm_envelope
python -m tiny.search.hand_tradeoff
python -m tiny.results --output artifacts/tiny/summary.json
```

The paired test checks the original commands at the old limit and the readable variant on every control update. Further tests vary the starting grip or shuttle feed, including intermediate values and extremes. The independent analytic estimate in [arm_envelope.py](search/arm_envelope.py) covers the seven commanded racket-arm targets in that feed box. The evidence for contact, flight and balance comes from sampled trials.

### How the snippets were found

The offline search used repeated physical rollouts and task-specific scores. The starting posture and motion phases came first. Local changes to timing and joint targets were evaluated on the approach, impact, flight and recovery. Packed integer coefficients were tested again after quantization. Only rewrites that preserved the motion were used to shorten the selected controllers. For a small worked example, `python -m tiny.search.tabletennis_fit` estimates local changes from nine simulated impacts. The scripts reproduce the final controllers and tests. They do not contain every discarded exploration.

## Render

For G1 film rendering, install the Node dependencies in the directory that contains `package-lock.json`. The renderer also needs a ModernGL standalone context, FFmpeg with libx264, ffprobe and system fonts. The tested system used macOS, Node 24 and Apple Silicon. A DejaVu font fallback is provided for Linux. Exact typography and GPU output can vary.

```sh
npm ci --ignore-scripts
python -m tiny.movie.encode basketball badminton --board --quality 1
python -m tiny.movie.encode basketball badminton --masters
python -m tiny.movie.check basketball badminton --decode
```

For the remaining films and combined cuts, run the following after the audits. These exports are compute intensive.

```sh
python -m tiny.movie.encode setshot tabletennis soccer volleyball dodgeball baseball fetch hand hammer --masters
python -m tiny.movie.reel --join
python -m tiny.movie.reel --join --uhd
python -m tiny.movie.shorts
python -m tiny.movie.compare basketball badminton --join
python -m tiny.movie.sampling
python -m tiny.movie.check --decode
python -m tiny.movie.shuttle_check
python -m tiny.movie.phone
python -m tiny.movie.phone --check
```

Each individual film has a full source shot. Combined reels use shorter excerpts and preserve every real-time segment. The shorts command renders the basketball and badminton pair (15 seconds), all seven sports (35 seconds) and the close-up shuttle film (12.7 seconds). The sampling command replays each cut and checks the time step selected by every camera. The video check verifies each exported stream and embedded program. It compares the H.264 picture data of every combined movie against the source clips in presentation order.

The phone command renders dedicated 9:16 camera views with the program visible in every frame. Each clip uses one trial for all its shots, including the real-time play. The two portrait collections and their source clips go into `videos/phone/` and `videos/uhd/phone/` below the output directory. The phone check also projects a box around the ball or shuttle from the start of each real-time play through the scoring event, first bounce or landing. It checks all eight corners against the image boundary. Close-ups intentionally concentrate on part of the play.

The shuttle check projects the skirt of the shuttle from the recorded 3D pose. It decodes the HD and 4K exports and tests the color in those pixels. Each view must have blue feathers in over half of the projected area and more blue pixels there by proportion than in a mirrored projection. This covers real time up to landing, string contact, turnover and both synchronized views wherever they appear in the main film and its excerpts. It checks rendering consistency. It cannot establish how closely the air model matches a real shuttle. To extract a source verbatim from an individual film, use the MP4 comment. Comparison films include both programs.

```sh
ffprobe -v error -of json -show_entries format_tags=comment artifacts/tiny/videos/basketball.mp4 |
    python -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["format"]["tags"]["comment"])'
```

The renderer draws recorded solver poses at 60 fps with the playback rate marked. Slow motion selects real intermediate steps. The materials, lights, camera moves, ground shadows and traces are presentation choices. The hoop net, soccer net, string deflection and surface of the foam ball respond visually to the simulated motion. Their decorative mesh deformation never applies forces. The basketball glove mesh is fitted once to the static rubber contact hull. Its vertices do not follow the ball. All clips are silent.

The G1 geometry comes from this project's conversion of the [Unitree G1 model in MuJoCo Menagerie](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1). The [Unitree license](../public/licenses/unitree-g1.txt) accompanies the assets. The challenge meshes come from the locally installed Gymnasium Robotics environments. No hardware control or manufacturer endorsement is implied.
