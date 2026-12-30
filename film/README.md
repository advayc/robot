# Robot recordings

The [current tour](../public/media/robot-tour.mp4) is a silent 46-second, 1080p60 montage of all seven sports and four simulator bodies. It includes slow-motion sports replays and accelerated workbench footage. The launch edit and earlier films described below document older versions.

## Current sports recordings and tour

The [shot list](plays.json) sets simulation times, playback rates and camera paths. The basketball edit starts with **Drive & kick** on the default seed, then shows a rebound, a bank layup, a dunk and a putback. The badminton edit follows seed 1, then shows the same point in close-up. The cameras read the live rigs and MuJoCo snapshots. A half-speed shot samples 120 simulated poses per second. The recorder renders 2560 × 1440 frames and downsamples to 1920 × 1080 for H.264 playback at 60 fps.

After `npm run build`, install FFmpeg with libx264 and Chromium for Playwright. Set `CHROMIUM_PATH` to use another local Chromium. Run the recorder without `--record` to check framing at 960 × 540 first.

```sh
node film/sports.mjs basketball --record
node film/sports.mjs badminton --record
node film/matches.mjs table-tennis volleyball dodgeball penalties baseball --record
```

[The match recorder](matches.mjs) uses the same simulation and pose history as live play. It follows a 17-stroke table tennis rally (seed 30), a volleyball block (20), a catch and a low hit in dodgeball (147), two penalties (1) and two fastballs followed by a changeup in baseball (1). Each MP4 has a companion JSON with shot timings and contact frames.

The recorders write to `artifacts/motion/v07/` by default. Set `FILM_DIR` for another output directory. To recut the tour, place the four 1080p60 workbench masters from the portfolio (`biped.mp4`, `quad.mp4`, `spot.mp4`, `arms.mp4`) beside the sports masters. Biped and Spot run at normal speed, Quadruped at 1.25× and Twin arms at 1.5×. Run `python3 film/tour.py artifacts/motion/v07` with Python 3.9 or later to write the MP4 and a Premiere-compatible XML timeline. The XML references local files. Relink them after moving the edit. Copy the reviewed tour to `public/media/robot-tour.mp4` to publish it.

## Earlier films

Two exports show the same local policy and controllers. The [screen recording](../media/robot-demo.mp4) shows how to use the simulator. The [studio film](../media/robot-v04.mp4) isolates the motion and has mechanical sound effects. Both use 1920 × 1080 H.264 at 30 frames per second.

## Screen recording

[demo.mjs](demo.mjs) operates the production interface. It selects dark mode, teaches the biped *Greet the room*, chooses the six-servo quadruped, gives Spot a distance and a paw instruction, then follows a gripper while the two arms sort cubes.

| Start | In the included recording |
| --- | --- |
| 0:00 | Switch the workbench from light to dark |
| 0:02 | Train a custom phrase locally |
| 0:07 | Run the new two-step greeting |
| 0:14 | Change the quadruped to six servos, walk to blue and bow |
| 0:22 | Give Spot a two-part instruction |
| 0:30 | Sort three cubes and follow the gripper |

[record.mjs](record.mjs) starts a disposable browser profile, blocks requests outside the local build and captures the full viewport. A temporary cursor indicates which controls are being used. The tab recorder dropped movement frames under load, so this export uses Playwright’s clock to advance the running app one video frame at a time. The page still runs its own model worker, camera and physics. The simulation uses 1× for teaching and 2× from the quadruped onward. Robot-loading waits are trimmed. The app is silent.

With Node 24, local Chrome or Playwright Chromium, and FFmpeg with libx264 installed, run these commands at the repository root.

```sh
npm ci
npm run build
node film/record.mjs --board
npm run demo
```

The board is a 6 fps framing check. The full take writes `media/robot-demo.mp4`. `artifacts/workbench/robot-demo.json` contains the edit points and click times. Each take also has a JSON file with the active robot, elapsed simulation time and phase per captured frame. The app’s inference runs asynchronously, so regenerating the video can change its duration by a few frames.

## Studio film

[sequence.json](sequence.json) is the shot list, exact instructions and title copy. [stage.ts](stage.ts) runs those instructions through the browser policy and records the actuator targets of each physics step. The render then resets the world, replays all steps, moves the camera and checks the final generalized positions to a maximum difference of 10⁻⁷. It hides unused markers for the solo shots. The captions show the playback multiplier and simulation time.

| Film time | Subject | Motion | Source time | Film frames |
| --- | --- | --- | ---: | ---: |
| 0.0–6.5 s | Biped | Reach red and wave both hands | 9.5225 s | 195 |
| 6.5–12.7 s | Four-servo quadruped | Turn, walk and bow | 6.6725 s | 186 |
| 12.7–19.0 s | Spot | Trot and offer the left paw | 6.8300 s | 189 |
| 19.0–28.4 s | Two Panda arms | Sort the outer pair together, then green | 16.7760 s | 282 |

[render.mjs](render.mjs) exports a clean camera plate and an alpha title layer for each shot. [finish.py](finish.py) builds stereo 48 kHz foley from changes in simulated joint velocity and contact counts. The servo and impact sounds are synthesized approximations. There is no music or recorded hardware audio. The final AAC export measured −31.1 dBFS mean and −12.5 dBFS peak.

After installing the [Python requirements](../docs/training.md), regenerate the editable sources with these commands.

```sh
npm run film
.venv/bin/python film/finish.py
.venv/bin/python film/verify.py
```

Use `npm run film -- --board` for five stills per shot. Set `SHOT=arms` to regenerate one camera pass. Run the finishing script only after all full-resolution passes exist. The verification script needs both movies and their generated capture logs. It decodes every frame, checks durations and media links, and measures image changes during each robot’s movement.

### Editing and review

The local edit lives under `artifacts/film/v04/`. `edit.xml` is a Final Cut Pro 7 interchange sequence with two video tracks and one audio track. Its absolute file URLs point to the machine that generated it. Regenerate locally or relink after moving the folder. Each shot has `camera.mp4`, `type.mov`, `motors.wav`, `mixed.mov` and `rollout.json`. The rollout contains the prompt, decisions, event times, sample measurements and final pose. `cues.json` lists contact times and sound levels. FFmpeg decoded the export and the XML check found all 12 linked media files. Import in a desktop editing application has not been tested.

Early cuts established camera distance, timing and synchronized contact sounds. Revision 04 updates the captions and renders the four shots from the current simulation. It is the version included here. There is no external footage or generated imagery in either recording.

## Launch edit

The launch edit shows three workbench commands in order: the twin arms build a tower, Spot bows twice, and the biped faces red and taps its foot twice. It uses eased zooms over [the dark background](dark.png) and a [plucked-synth score](score.py). Watch the [launch edit](../public/media/robot-launch.mp4).

After building the app, run `node film/record.mjs --launch`, then `.venv/bin/python film/promo.py` to cut the film, generate the score and render the site poster. The edit XML, shot clips, score and cue files live in `artifacts/film/promo-v04/`.

## Phase 1–2 development demos

The preview adds independently sampled **60 fps**, 1920 × 1080, silent MP4s with the existing dark backdrop, rounded framing and eased zoom, with no external title, subtitle, footer, logo or development labels. The language shots operate the actual production UI, capture every 16/17 ms video-clock increment, and assert the visible final outcome and measured pose. The learned-motion studio shot runs the actual six-servo quadruped ONNX actor in the browser and records the resulting actuator targets; it then replays those targets through fixed-step MuJoCo, confirms the final qpos to 1e-7 and renders 60 temporal samples per simulated second. It is a deterministic replay of a real rollout, not live UI footage or a manually animated pose. The video clips are generated outputs under the ignored `artifacts/film/phase-demos/` folder.

```sh
npm ci
npm run build
node film/phase-record.mjs
node film/phase-stage-record.mjs
python film/phase-finish.py
```

Use `SHOT=learned-policy-ui`, `SHOT=learned-turn-ui`, `SHOT=language-redirect` or `SHOT=language-detour` with the screen recorder for individual language shots. `--board` renders lower-rate framing checks only; these are not final 60 fps clips. Set `CHROME_EXECUTABLE` for an installed compatible Chromium or use the repository's usual Playwright Chromium. `DEMO_LIGHTWEIGHT=1` disables the optional ambient detail pass through the UI for slower software renderers. The screen sequence deliberately shows 4× simulator playback where selected. The finish script checks native frame counts, dimensions and frame rates, decodes all output frames, retains actual capture cadence, and adds no soundtrack or frame interpolation. Per-shot JSON files include capture clock, simulator status, measured coordinates and whether an independently captured frame matched the previous one.
