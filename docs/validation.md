# Simulator measurements

These are archived runs of the [simulator](https://robots.advay.ca/) at `/`. The five configurations below use four robot IDs because the quadruped has two servo layouts. Revision `5c635f2` contains the original reports, model and test harnesses. The interface and command interpreter have since changed. They provide reference results for the listed trials only. See [sports measurements](arena.md) for 3v3 basketball and badminton singles, and [Experiments](https://robots.advay.ca/research) for earlier controllers.

The tested simulator paired the trained [policy](../public/model/policy.onnx) with the frozen sentence encoder, the [servo tables](../checkpoints/gaits/) and the physics controllers. The raw network, the instruction interpreter and a complete closed-loop trial answer different questions. This page reports them separately. All measurements are from simulation.

## Can the robot complete a task it can see?

[300 camera trials](../reports/camera-982047.json) completed within their preset tolerances. The test passed actual WebGL pixels from the 96 × 96 overhead camera to the ONNX worker, fed each decision to the controllers and stepped MuJoCo. It measured resulting positions against the simulator state. A seeded shuffle varied the targets. Each configuration ran 12 prompt patterns in five layouts each. This tests visual grounding, motion and contact over repeated tasks. It does not measure understanding of 300 distinct phrases.

| Configuration | Passed | Median position error | Largest error | Allowed error | Largest heading error |
| --- | ---: | ---: | ---: | ---: | ---: |
| Biped, seven servos | 60/60 | 10.28 mm | 18.81 mm | 28 mm | 2.16° |
| Quadruped, four servos | 60/60 | 19.40 mm | 31.77 mm | 50 mm | 2.69° |
| Quadruped, six servos | 60/60 | 17.40 mm | 34.62 mm | 50 mm | 2.44° |
| Spot | 60/60 | 43.50 mm | 109.27 mm | 175 mm | 3.28° |
| Twin arms | 60/60 | 2.96 mm | 5.31 mm | 22 mm | — |

- For each walker, 50 trials measure ground-plane position and ten measure heading. Heading must be within 6° of the target and the robot must remain within 62 mm of the start for the two builds or 325 mm for Spot. During a tour of all markers the reported distance is the worst of the four nearest stops. Distances in different workspaces have different tolerances.
- For the arms the main distance is measured from the commanded cube to its destination. A lifted cube must exceed 100 mm, with final height within 10 mm of the specified support level. Sorting checks all three final positions and heights. Tower tests check the three levels. The harness checks for contact between the two arms every five physics ticks. One short regression checks every tick of a crossing transfer.
- The [test harness](../tests/scene.ts) checks for a fall or execution error. [Camera checks](../tests/camera.mjs) compare every byte of both full and zoomed sensor frames with the viewer in light and dark modes and the visible grid toggled. Repeating the 300 trials in dark mode produced the same report byte for byte. This only establishes invariance to the viewer controls, not robustness to real lighting.

### Development history

An earlier 240-case run missed a crossing transfer on seed 1357662. The idle wrist obstructed the next grasp after moving green to orange. The controller now moves that wrist clear. The [same set after correction](../reports/camera-492611.json) completed 240/240. The 300-case report above uses a new seed. A separate [150-case test](../reports/rollouts-601013.json) uses generated camera fixtures, the exported network and MuJoCo. It is an additional integration check with a different image source.

## What can the network understand?

The [100-phrase set](../training/holdout.py) was written after training with 25 phrases per body. The check excludes normalized exact matches with training commands. The author knows the vocabulary and task design, so this is an internal evaluation. It exercises language heads before the browser applies ordering, units and explicit direction checks. It does not score movement.

| Raw prediction | Correct |
| --- | ---: |
| Task class | 95/100 |
| Ordered target references | 99/100 |
| Comparison | 99/100 |
| All three at once | 94/100 |

The [report](../reports/phrases.json) includes all six mistakes. The model sometimes confuses looking at a target with walking toward it. It also reversed a quarter turn. The interpreter now respects a written direction when choosing the sign of a turn. The recorded neural score still includes that mistake. A high confidence score does not guarantee that the model understood an unfamiliar request. Test new cues with the robot at rest.

The separate [development report](../reports/development.json) includes 91/92 task labels and 92/92 ordered reference pairs. A synthetic perception test located 1,917 of 1,920 color centers within one pixel. The 95th percentile error was 0.45 pixels. The steering head agreed with its geometric teacher on 99.385% of 20,000 generated states. Mirroring only the image changed the next motor action in 128/128 paired tests. Blank inputs produced no false target in this test. These generated scenes share the training palette.

## What improved through demonstration training?

[Base training statistics](../checkpoints/training.json) cover 12,910 training instructions and 149,450 trainable parameters. For the gripper profile, the first eight simulated Panda episodes contributed 3,280 frames. The final two episodes contained 789 diagnostic frames. Gripper state accuracy was 99.75%, mean absolute height error was 5.12 mm and mean absolute normalized transfer error was 0.0233. This is an episode split within one scripted source. Real grasp success is unknown.

The [fine-tuning check](../tests/tuned.mjs) ran in a clean browser and imported just the [adapted ONNX](../examples/tuned.onnx). All four routine or skill executions and five newly taught movements completed. The movement checks inspect the recorded servo targets and duration. The separate Python recall check matched 14 of 14 training examples. The [adaptation report](../reports/adaptation.json) identifies the tested weights and the four simulator recordings, with 47 camera observations, 46 steering labels and three pick-and-place cycles. Recall on a training example and success on a novel prompt are different measurements.

## Repeat the checks

These commands apply to the current checkout. Use Node 24, Python 3.11 and a WebGL 2 browser. From the repository root, first install dependencies as in the [setup guide](../README.md) and [training guide](training.md). Install Playwright Chromium with `npx playwright install chromium`. Some tests also detect a local Google Chrome installation on macOS. Keep the JSON files under `reports/` as reference outputs. The camera, rollout and Python evaluation commands below write their new results under `artifacts/`.

```sh
npm run lint
npm test
npm run test:catalog
npm run test:browser
npm run test:workspace
npm run test:tuned -- examples/tuned.onnx --editor
npm run test:camera -- 982047 60
npm run benchmark -- 30 601013
npm run bundle
npm run test:portable
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
.venv/bin/python training/evaluate.py --checkpoint checkpoints/policy.safetensors --out artifacts/development.json
.venv/bin/python training/holdout.py --checkpoint checkpoints/policy.safetensors --out artifacts/phrases.json
```

The [catalog check](../tests/catalog.ts) runs each robot’s [suggestions, opening instruction and demo](../src/catalog.ts) on every applicable configuration. The current catalog has 19 suggestions plus those two prompts per configuration, for 105 runs. Revision `5c635f2` had 16 suggestions and 90 runs. Completion checks execution, including that questions leave simulation time unchanged. Only the measured trial suites enforce target accuracy. The browser suite blocks non-local fetches, checks both appearances, tests the pose editor, persistence and replacement weights, and runs automated accessibility checks on desktop and phone layouts. The portable check extracts the ZIP outside the project and launches it on loopback. These checks do not certify every browser or assistive technology.

The [training guide](training.md) includes the full demonstration and notebook workflow. Retest personal tasks with separate prompts and target layouts. No controller has been validated on hardware or on uneven ground.
