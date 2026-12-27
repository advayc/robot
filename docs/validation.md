# Simulator measurements

The [simulator](https://robots.advay.ca/) uses the [trained policy](../public/model/policy.onnx), a frozen sentence encoder, [servo tables](../checkpoints/gaits/) and physics controllers. Four robot IDs give five configurations because the quadruped has two servo layouts. The measurements below separate raw language predictions, physical outcomes and recall after teaching. Everything runs in simulation. [Sports](arena.md) and [earlier experiments](https://robots.advay.ca/research) use other controllers.

## Can the robot complete a task it can see?

[300 camera trials](../reports/simulator/camera-280127.json) completed within their preset tolerances. The test passed actual WebGL pixels from the 96 × 96 overhead camera to the ONNX worker, fed each decision to the controllers and stepped MuJoCo. It measured resulting positions against the simulator state. A seeded shuffle varied the targets. Each configuration ran 12 prompt patterns in five layouts each. This tests visual grounding, motion and contact over repeated tasks. It does not measure understanding of 300 distinct phrases.

| Configuration | Passed | Median position error | Largest error | Allowed error | Largest heading error |
| --- | ---: | ---: | ---: | ---: | ---: |
| Biped, seven servos | 60/60 | 11.60 mm | 20.12 mm | 28 mm | 2.92° |
| Quadruped, four servos | 60/60 | 17.59 mm | 35.39 mm | 50 mm | 2.74° |
| Quadruped, six servos | 60/60 | 16.34 mm | 33.08 mm | 50 mm | 1.99° |
| Spot | 60/60 | 39.92 mm | 119.17 mm | 175 mm | 3.40° |
| Twin arms | 60/60 | 3.23 mm | 4.98 mm | 22 mm | — |

- For each walker, 50 trials measure ground-plane position and ten measure heading. Heading must be within 6° of the target and the robot must remain within 62 mm of the start for the two builds or 325 mm for Spot. During a tour of all markers the reported distance is the worst of the four nearest stops. Distances in different workspaces have different tolerances.
- For the arms the main distance is measured from the commanded cube to its destination. A lifted cube must exceed 100 mm, with final height within 10 mm of the specified support level. Sorting checks all three final positions and heights. Tower tests check the three levels. The harness checks for contact between the two arms every five physics ticks. One short regression checks every tick of a crossing transfer.
- The [test harness](../tests/scene.ts) checks for a fall or execution error. [Camera checks](../tests/camera.mjs) compare every byte of both full and zoomed sensor frames with the viewer in light and dark modes and the visible grid toggled. The pixels matched at initialization on all five configurations. The test covers the viewer controls only. Real lighting remains untested.

### What happens when two markers are nearly tied?

A [second suite](../scripts/benchmark.ts) uses synthetic images and the same ONNX and MuJoCo runtimes. With [one view per decision](../reports/simulator/rollouts-504127.json) the robot passed 299 of 300 trials. On trial 95, the four-servo quadruped chose green instead of red for “go to the farthest marker”. The true distances differed by less than 0.5 mm. One pixel spans about 12 mm, and the wrong choice left the robot 810 mm from the requested destination.

The browser can request a closer view of each candidate when distances are similar. Replaying the [same 300 layouts with that option](../reports/simulator/rollouts-504127-detail.json) used 32 extra images in 15 trials and passed 300/300, including [the near tie](../tests/conversation.test.ts). This second pass checks the effect of zoom on the same cases. It adds no independent trials.

The [previous camera report](../reports/camera-982047.json), [earlier crossing-transfer correction](../reports/camera-492611.json) and [older synthetic run](../reports/rollouts-601013.json) remain available as development history.

## What can the network understand?

The [120 conversational requests](../training/conversation_holdout.jsonl) include 25 supported and five unsupported requests per robot. We tested the previous weights from `eb06142` and the retrained weights on the same phrases. The [scorer](../training/holdout.py) rejects normalized training duplicates. Both evaluations map skill scores below 0.5 to `unknown`. This internal test scores single clauses before the planner handles units, sequencing, dialogue or unsupported actions. We also used some phrases to debug the planner after measuring the network.

The [browser check](../tests/language-browser.mjs) runs the [previous](../reports/simulator/baseline-browser-language.json) and [retrained](../reports/simulator/browser-language.json) ONNX models in Chrome. It sends one sentence at a time to the real policy worker with a neutral image. The separate PyTorch check uses the [previous](../reports/simulator/baseline-conversation.json) and [retrained](../reports/simulator/conversation.json) checkpoints and cached MiniLM features computed in batches.

| Raw prediction | Browser before | Browser after | PyTorch before | PyTorch after |
| --- | ---: | ---: | ---: | ---: |
| Task class | 106/120 | 114/120 | 107/120 | 114/120 |
| Ordered target references | 115/120 | 118/120 | 115/120 | 118/120 |
| Comparison | 116/120 | 120/120 | 118/120 | 120/120 |
| All three together | 99/120 | 112/120 | 101/120 | 112/120 |
| Supported, all three | 85/100 | 98/100 | 86/100 | 97/100 |
| Unsupported, all three | 14/20 | 14/20 | 15/20 | 15/20 |
| Biped, all three | 27/30 | 28/30 | 28/30 | 29/30 |
| Quadruped, all three | 21/30 | 28/30 | 21/30 | 27/30 |
| Spot, all three | 24/30 | 27/30 | 26/30 | 28/30 |
| Twin arms, all three | 27/30 | 29/30 | 26/30 | 28/30 |

The two runs on the retrained model agreed on the full prediction for 115 of 120 phrases. Batching, feature precision and inference engines differ between the runs. The site shows the browser scores. Both ONNX models misclassified six unsupported requests. For example, the retrained model interpreted a request to glue two blocks together as a transfer, with a score of 0.995. The planner explicitly rejects that verb and several others. Unfamiliar requests can still cause mistakes.

The [older 100 phrases](../reports/phrases.json) scored [98/100](../reports/simulator/phrases.json) in PyTorch after retraining, up from 94/100. Those phrases were visible during development.

In the [development checks](../reports/simulator/development.json), the model got 92/92 task labels and 92/92 ordered reference pairs correct. It located all 1,920 synthetic color centers within one pixel. The 95th percentile error was 0.45 pixels. Steering matched the geometric teacher on 19,875/20,000 generated states, two fewer than the [previous model](../reports/development.json). Mirroring just the image changed the next motor action in all 128 paired tests. Blank inputs produced no false targets in this check. These synthetic scenes use the training palette.

## What did the demonstration tests measure?

[Base training statistics](../checkpoints/training.json) cover 18,554 training instructions and 149,450 trainable parameters. For the gripper profile, the first eight simulated Panda episodes contributed 3,280 frames. The final two episodes contained 789 diagnostic frames. Gripper state accuracy was 99.75%, mean absolute height error was 5.12 mm and mean absolute normalized transfer error was 0.0233. This is an episode split within one scripted source. Real grasp success is unknown.

The [fine-tuning check](../tests/tuned.mjs) ran in a clean browser and imported just the [adapted ONNX](../examples/tuned.onnx). All four routine or skill executions and five newly taught movements completed. The movement checks inspect the recorded servo targets and duration. The separate Python recall check matched 14 of 14 training examples. The [adaptation report](../reports/adaptation.json) identifies the tested weights and the four simulator recordings, with 47 camera observations, 46 steering labels and three pick-and-place cycles. Recall on a training example and success on a novel prompt are different measurements.

## Repeat the checks

These commands apply to the current checkout. Use Node 24, Python 3.11 and a WebGL 2 browser. From the repository root, first install dependencies as in the [setup guide](../README.md) and [training guide](training.md). Install Playwright Chromium with `npx playwright install chromium`. Some tests also detect a local Google Chrome installation on macOS. Keep the JSON files under `reports/` as reference outputs. The camera, rollout and Python evaluation commands below write their new results under `artifacts/`.

```sh
npm run lint
npm test
npm run test:catalog
npm run test:catalog -- examples/tuned.onnx
npm run test:browser
npm run test:commands
npm run test:language
npm run test:workspace
npm run test:tuned -- examples/tuned.onnx --editor
npm run test:camera -- 280127 60
npm run benchmark -- 60 504127 --detail
npm run bundle
npm run test:portable
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
.venv/bin/python training/evaluate.py --checkpoint checkpoints/policy.safetensors --out artifacts/development.json
.venv/bin/python training/holdout.py --checkpoint checkpoints/policy.safetensors --out artifacts/phrases.json
.venv/bin/python training/holdout.py --conversation --checkpoint checkpoints/policy.safetensors --out artifacts/conversation.json
```

Use `npm run benchmark -- 60 504127` to repeat the single-view test. It exits with a failure status for the near tie described above. To repeat the earlier browser result, run `git show eb06142:public/model/policy.onnx > artifacts/previous.onnx` followed by `npm run test:language -- artifacts/previous.onnx`. To rescore the previous PyTorch checkpoint, extract it with `git show eb06142:checkpoints/policy.safetensors > artifacts/previous.safetensors` and use that path for `--checkpoint` with `--conversation`.

The [catalog check](../tests/catalog.ts) runs each robot’s [opening instruction, demo and command library](../src/catalog.ts) on every applicable configuration. Both the base model and the optional tuned model completed 200 runs apiece. Biped has 35, Quadruped has 45 and 48, Spot has 38 and Twin arms has 34. Shared commands appear in more than one configuration. The test checks execution and that questions leave simulation time unchanged. The separate measured trials check target accuracy.

The [browser tests](../tests/commands-browser.mjs) exercise follow-up instructions, dragging a moving target, stopping, keyboard controls, the interactive explanation and accessibility on phone and desktop layouts. The [main suite](../tests/browser.mjs) also blocks non-local fetches, tests the pose editor, persistence and replacement weights. The portable check extracts the ZIP outside the project and launches it on loopback. These checks do not certify every browser or assistive technology.

The [training guide](training.md) includes the full demonstration and notebook workflow. Retest personal tasks with separate prompts and target layouts. No controller has been validated on hardware or on uneven ground.
