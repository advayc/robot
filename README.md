# Robot

Give a robot an instruction, change the scene and watch what its joints do. Robot runs a shared vision–language–action policy in a browser. Three.js draws the workbench, ONNX Runtime Web runs inference in a worker, and MuJoCo simulates the motors, contacts and gravity. The models, tokenization data, fonts and geometry ship with the project.

[Play online](https://robots.advay.ca/) · [Overview](https://robots.advay.ca/about) · [Interactive explainer](https://robots.advay.ca/learn) · [Watch the launch demo](public/media/robot-launch.mp4) · [Watch the full workbench demo](media/robot-demo.mp4) · [Watch the four-robot film](media/robot-v04.mp4) · [Teach a new task](docs/training.md) · [How it works](docs/research.md) · [Results](docs/validation.md)

[![Twin arms sorting colored cubes in the simulator](media/preview.jpg)](media/robot-demo.mp4)

## Run it

**On a Mac**, double-click `Robot.command` in the project folder. The first launch from a source checkout uses npm to install dependencies and build the site. With a prebuilt local ZIP, extract the full folder first. Its launcher only needs Python 3.9 or newer.

**From source**, use Node 24, npm, Python 3.9+ and a modern browser with WebGL 2 and WebAssembly SIMD.

```sh
npm ci
npm run build
npm start
```

The launcher opens [127.0.0.1:5193](http://127.0.0.1:5193/) or prints another loopback address if that port is busy. Keep the terminal open, then press Ctrl+C to stop. `npm run dev` runs Next.js during development and watches the browser runtime bundles. After changing code or public assets, run `npm run build` to refresh the launcher’s copy. Opening `index.html` directly cannot start the model worker.

Click **Run** on the biped or choose **Watch live demo**. The sun or moon in the top bar switches themes. Robot follows your system setting until you pick a theme. Your selection and taught examples are stored in this browser for this site. The simulator runs locally. Training on your computer requires no online account.

## Site architecture and deployment

The site uses the **Next.js App Router** with a static export. Its routes (`/`, `/about`, `/learn`, `/embodiments`, `/arena`, `/arena/basketball`, `/arena/badminton`, `/humanoid-defense`, `/training`, `/flex`) are prerendered into `dist/`. Three.js, MuJoCo, the dedicated ONNX workers, model and mesh assets all run locally in the browser. No Next.js server, account, external asset CDN, or server inference is required. The version-controlled HTML templates retain the simulator's established DOM controls; Next prerenders them, loads per-route CSS, then starts the browser runtime after hydration.

Run `npm run build` to generate independent browser ES modules and binary assets before Next builds the site. `npm start` (or `npm run preview`) serves that same export on loopback through the portable Python launcher. `npm run bundle` includes the complete static export in the local ZIP. Vercel runs the same Next.js build and hosts only the generated `dist/` files. In `vercel.json`, `framework: null` selects static hosting (the Other preset); the Next.js server preset instead expects a server routes manifest, which is deliberately not part of the portable export. The separate Vite dev server is retained solely for source-based offline film, brand and camera diagnostics, not the website build, development server or production tests.

Run `npm run test:site` after the build to check the Next routes, loaded diagrams, local theme, UI interactions, and browser simulation.

## Try a command

| Robot | Try typing |
| --- | --- |
| [Biped](https://github.com/advayc/humanoid-robot) | Walk to the red marker, then wave both hands. |
| [Quadruped](https://github.com/advayc/Quadruped) | Turn right 45 degrees, walk forward 20 cm, then bow. |
| Boston Dynamics Spot | Trot forward 1 m, then give me your left paw. |
| Twin Franka Panda arms | Place blue on yellow, then stack red on blue. |

- Choose **Quadruped** and click **4 servos** to switch between the four- and six-motor builds.
- Try *Which marker is closest?* Drag a floor marker, ask again, then try *If red is closer than blue, wave, otherwise march* with the biped. The policy sees the change through its overhead RGB image. Its calibrated camera stays the same in dark mode.
- For the arms, reset the scene and try *Sort all three cubes*. Each hand grips a real simulated block. **Follow** brings the camera close to the working gripper.
- Drag to orbit, right-drag to pan and scroll to zoom. **1**, **2** and **3** change views. **Space** pauses or resumes, **Esc** stops, and **R** resets. **Inspect joints** shows the actual and commanded joint values, the last decision and the raw camera image.

## Phase 1–2 development preview

The optional [learned locomotion controller](docs/continuous-browser.md) drives actual MuJoCo joint targets from live state using a matching exported PPO model. Reset a walker, choose **Teach → Load bundled policy**, inspect its qualification, then explicitly enable the supported skills. Try `Walk forward 20 cm, then stand` on the six-servo quadruped. Existing movement remains the default.

You can now redirect a running instruction at the next movement boundary without resetting the world and add painted-marker keep-clear constraints. See the [phase 2 commands](docs/phase2-control.md), [training and Colab guide](docs/locomotion.md), [development evidence and limits](docs/phase1-2-preview.md), and [60 fps recording instructions](film/README.md#phase-1–2-development-demos).

Select **Go2** in the [main simulator](https://robots.advay.ca/?robot=go2) for the original Unitree body’s simulated torque-controlled stand, crouch and return-to-stand. The same controller is available in the [embodiment details lab](https://robots.advay.ca/embodiments). This pose-only body includes all 398,432 official visual triangles, with calibrated material rendering and live contact shading. It is not a trained Go2 VLA/locomotion policy or a CUDA benchmark. Select **G1** in the same [main simulator](https://robots.advay.ca/?robot=g1) for the official 29-servo humanoid, including all 393,270 source visual triangles and independently verified stand, shallow squat and return with actual sole contacts. G1 is also pose-only; it has no learned locomotion or language controller. [Model and test evidence](docs/g1.md).

![G1 pose controller and measured feedback](public/media/diagrams/g1-pose.svg)

[Editable Excalidraw scene](public/media/diagrams/g1-pose.excalidraw) · [Pose validation details](docs/g1.md)

## Humanoid sports practice

[Open the humanoid Arena](https://robots.advay.ca/arena) for a genuine single-player Unitree G1 close-range basketball shot: the actual free-base, 29-servo articulated robot cradles a free ball in its two physical hands, executes bounded servo motion, releases the ball through contact and recovers its ready stance. The hoop is scaled to 1.05 m for this controlled practice setup, not regulation height. Browser and native MuJoCo use the exact model and calibrated scripted controller; gym finishes and jerseys are visual only. Native independent perturbations gave 11/12 score+recovery, 12/12 stable recovery; a negative no-swing test failed to score. This is scripted physical practice, not a learned humanoid policy or a team match.

![Humanoid sports contact and scoring](public/media/diagrams/humanoid-arena-shot.svg)

[Editable Excalidraw diagram](public/media/diagrams/humanoid-arena-shot.excalidraw) · [Exact G1 basketball physical contract and evidence](docs/g1-basketball.md)

Separate CPU CEM trajectory-parameter research (136 actual training/selection rollouts) improved a small paired seed-3419 holdout from scripted 9/12 to experimental 11/12 score+recovery (both 12/12 recovered, mean reward 3.698 → 4.494). The small pilot remains separate; the public default is scripted. [Experimental report](reports/humanoid-sports/g1-cem-report.json) · [Bounded Colab G1 notebook](notebooks/G1_basketball_learning.ipynb), explicit CUDA path with real hardware execution pending.

### Paired articulated humanoid volleyball defense

Actual two-G1 practice court at `/humanoid-defense`. Both official free-base
robots perform an actuator-driven guard and recovery; one passively
released soft practice ball makes real measured hand contact. No full
match, scoring, learned locomotion or physical robot dispatch is claimed.

![Paired articulated G1 defense architecture](public/media/diagrams/humanoid-defense.svg)

[Editable Excalidraw](public/media/diagrams/humanoid-defense.excalidraw) ·
[Exact model, tests and limits](docs/humanoid-defense.md).

## Stationary sports-physics practice benchmarks (not humanoid games)

[Open the basketball shot benchmark](https://robots.advay.ca/arena/basketball) to shoot with manual power or a bundled learned one-action policy, change hoop distance, compare actual makes and misses, and review the shot trajectory. The same free ball, motor-driven paddle, collision geometry and exact scoring rule are used by browser MuJoCo and native sports training. This is a narrow simulation shooting skill, not humanoid basketball or multi-agent competition. These stationary drills are separate calibration and policy benchmarks, not the new articulated G1 Arena. General humanoid walking, sports understanding and team gameplay require additional physical training and verification.

![Arena shot and scoring state machine](public/media/diagrams/arena-shot.svg)

[Editable Excalidraw diagram](public/media/diagrams/arena-shot.excalidraw) · [Arena architecture and supported skills](docs/arena.md)

The shipped CPU-trained shot policy passed 60/60 independent holdouts (fixed 48/60, random 8/60). A real Colab Tesla T4 CUDA evaluation of those same coefficients passed 12/12. A separate bounded two-iteration CUDA CEM training pilot produced 9/12 on both CUDA and CPU holdouts, below the fixed baseline's 10/12; it verifies the GPU training path, not a better policy. The stronger CPU-trained policy remains bundled. See the [exact reports and reproducible training guide](training/sports/README.md#verified-tesla-t4-colab-integration-not-a-replacement-policy).

### Badminton return practice

[Open the badminton return benchmark](https://robots.advay.ca/arena/badminton) from the Practice benchmark selector. Adjust an incoming planar serve's speed and height, then choose a manual racket height and stroke delay or use the bundled learned two-action policy. The browser uses the same MuJoCo contact, quadratic shuttle drag and active-strike/net-clearance/landing gates as the native training task. This is a stationary racket return skill, not whole-body badminton or full rallies. The bundled CPU-trained policy scored 51/60 independently randomized legal returns (85%) versus 40/60 fixed actions and 12/60 random actions. CPU and Node MuJoCo WASM agreed on all 180 held-out decisions across these three policies; nine learned attempts still failed. Badminton CUDA training is not implemented; basketball and locomotion have separate real T4 evidence.

![Badminton return and learning diagram](public/media/diagrams/badminton-return.svg)

[Editable Excalidraw diagram](public/media/diagrams/badminton-return.excalidraw) · [Native training and evaluation](training/sports/BADMINTON.md)

## How learned movement works

![Control loop showing the VLA and planner choosing a fitted-gait or opt-in ONNX PPO controller, with MuJoCo and feedback closing the loop](public/media/diagrams/control-loop.svg)

[Editable Excalidraw diagram](public/media/diagrams/control-loop.excalidraw) · [Browser controller guide](docs/continuous-browser.md) · [Natural-language planner guide](docs/phase2-control.md)

The VLA and planner still choose a skill and target. The optional PPO model reads live simulated joint and base state at its control interval and produces continuous bounded actuator positions. MuJoCo advances the robot under gravity and contacts; feedback informs the next control. Matching robot/ONNX checks and per-skill qualifications gate use, and the legacy controller remains the default.

![Training pipeline showing Colab CUDA and optional Warp worlds, checkpoints and ONNX export, held-out qualification, then local browser WebGPU or WASM and MuJoCo WASM](public/media/diagrams/training-pipeline.svg)

[Editable Excalidraw diagram](public/media/diagrams/training-pipeline.excalidraw) · [Detailed training instructions](docs/locomotion.md) · [Colab notebook](notebooks/Learned_locomotion.ipynb) · [Open in Colab](https://colab.research.google.com/github/advayc/vla-sim/blob/main/notebooks/Learned_locomotion.ipynb)

| Layer | What it does |
| --- | --- |
| **NVIDIA CUDA / PyTorch** | Explicitly selected training device for PPO model and optimizer. |
| **MuJoCo Warp** | Optional CUDA-batched physics backend. CPU MuJoCo remains available for reproducible diagnostics. |
| **ONNX Runtime Web** | Local browser inference via WebGPU when available, with WASM fallback. Browser MuJoCo itself stays WASM. |

To create a Colab kit, run `python scripts/package_locomotion.py`. Open the notebook, select a GPU runtime, upload `artifacts/Robot-locomotion-training.zip` (or fetch an exact public revision in the notebook), start with the bounded budget, and download the matching ONNX/JSON, checkpoints and evaluation before disconnecting. A real Colab Tesla T4 run compiled Warp CUDA kernels, processed 256 policy transitions across four worlds, completed one PPO update, and produced an exact export that passed 16/16 separate native CPU MuJoCo holdout trials. [Run evidence and checksums](docs/locomotion.md#verified-colab-t4-integration-run). This is a bounded GPU training-path proof, not a speed or train-from-scratch benchmark. Browser WebGPU and the earlier CPU policy artifacts are separate evidence.

The [phase 1–2 evidence report](docs/phase1-2-preview.md) describes the tested capabilities and what remains out of scope. On the site, see [Learned control and GPU training](https://robots.advay.ca/learn#learned-control).

Both diagrams are editable vector Excalidraw scenes. Their SVG previews are generated from the same scene geometry; run `python scripts/learning_diagrams.py` to reproduce them.

## Make it yours

**Try an already fine-tuned model.** Open **Teach → Import file**, select [examples/tuned.onnx](examples/tuned.onnx) from the checkout or local ZIP and return to **Instructions**. Try *Take the oath* with the biped or *Conduct the orchestra* with the arms. **Restore original** switches back. [See the training run and test commands](reports/adaptation.json).

In **Teach**, name a cue such as *Greet the room*. Enter *Walk forward 10 cm, then wave both hands* as a custom routine and choose **Train locally**. Click the saved cue to run it. To create a new movement, select **A new joint movement**, set one or more joint targets, add poses and preview the result. **Export all** saves the examples as JSONL. **Inspect joints → Save demonstration** records the last completed run with camera observations and joint samples.

The browser fits a small personal classifier and motion trajectories. For neural fine-tuning, the [Python guide](docs/training.md) and [notebook](notebooks/Fine_tune.ipynb) start from the [checkpoint](checkpoints/policy.safetensors) and export a replacement ONNX file for **Teach → Import file**. The optional Colab path runs in Google’s cloud and requires uploading the training ZIP there.

Run `npm run bundle` to create `artifacts/Robot-local.zip` and `artifacts/Robot-training.zip`. The simulator archive contains the built site and a loopback launcher. The training archive contains the notebook, weights, replay data and sample lessons. Neither package includes your saved browser examples or personal demonstration files.

## Scope and evidence

The task-specific policy learns from [HuRIC commands](https://github.com/crux82/huric), [simulated Panda demonstrations](https://huggingface.co/datasets/av120/panda-pick-place-lerobot-14-24-53_01-06-2026), generated instructions and synthetic observations. It combines learned perception, task choice, steering and gripper profiles with explicit sequencing, target checks, fitted gaits and inverse kinematics. It works with a limited vocabulary of objects, skills and spatial relationships.

The raw network got all labels right for 94 of 100 author-written test phrases. The complete simulator passed 300 seeded trials using its rendered camera. These trials repeat known prompts across changed scenes. See [validation](docs/validation.md) for tolerances, failures and reproduction commands.

The two Arduino builds approximate the original sketches. Their dimensions, masses and motor responses are estimates. Spot and the arms use adapted MuJoCo Menagerie assets. Everything runs in simulation on a flat floor. No code sends commands to physical robots.

[Source notes and licenses](public/licenses/index.txt) · [Data preparation](training/replay/README.md) · [Video production](film/README.md)

### Interactive training and benchmark lab (Phase 4)

Open [Training lab](https://robots.advay.ca/training) in the main site's navigation.
Choose a locomotion body, command modes, explicit CPU / CUDA backend,
bounded rollout budget and reward weights. Download the generated notebook or
the exact validated config, run it on your own Colab or local runtime, then
import the trainer's evaluation report. Inspect **recorded** PPO rewards,
checkpoint selection and independent held-out skill trials; no fabricated live
learning curves or CUDA claims in the browser.

![Training lab: configuration, CUDA or CPU training, checkpoint export, validation and browser inference](public/media/diagrams/training-lab.svg)

[Editable Excalidraw diagram](public/media/diagrams/training-lab.excalidraw) ·
[Reproduce the experiment and interpret evidence](docs/training-lab.md)

### Deformable physics baseline

Open **Deformables** from the training lab (or `/flex`). The interactive
elastic mesh and rigid ball use actual MuJoCo 4.2 finite-element and contact
dynamics, with measured stiffness comparison, reset, pause and report export.
This is a conventional baseline, **not** NeDO or learned physics.

![Elastic net conventional solver architecture](public/media/diagrams/flex-baseline.svg)

[Editable Excalidraw source](public/media/diagrams/flex-baseline.excalidraw) ·
[Reference report, task limitations and NeDO verification path](docs/deformables.md)
