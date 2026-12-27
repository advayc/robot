# Teach and fine-tune Robot

In the [simulator](https://robots.advay.ca/) at `/`, **Teach a routine** opens the editor for Biped, Quadruped, Spot or Twin arms. It fits a local cue or movement. The Python trainer can also adapt the [shared policy](research.md) using exported examples and recorded demonstrations.

For an optional walking controller, use [Continuous locomotion](continuous-browser.md). Its ONNX and JSON files belong together. [Experiments](https://robots.advay.ca/research#physics) includes the separate [training lab](training-lab.md) for configuring and evaluating those runs. The [sports controllers](arena.md) have their own training procedures.

## What the simulator already knows

The shared network was trained offline in PyTorch on 18,554 labeled instructions, simulated views, steering decisions and eight arm demonstrations. A frozen MiniLM encoder supplies language features. The [training breakdown](research.md#what-was-actually-trained) explains what each part learns. The website runs the exported model locally. Ordinary commands leave those weights unchanged.

Use **Teach a routine** for a few local cues or a movement made from poses. The Python workflow below updates the neural network and produces a portable ONNX file. **Restore original** returns to the bundled weights. A separate optional walking policy changes joint control.

## Try the trained example first

Choose **Teach a routine → Fine-tuned model → Import file** and open [tuned.onnx](../examples/tuned.onnx). This optional model was trained with the sample cues, authored poses and four simulator recordings. It carries its own routines and joint curves. No Python installation is needed to try it. Import it in a fresh browser profile for an exact comparison, since existing local examples can also match a command.

| Robot | Ask it to do this |
| --- | --- |
| Biped | Start the welcome ceremony |
| Biped | Take the oath |
| Quadruped with four servos | Get set for a race |
| Spot | Stretch your legs |
| Twin arms | Pack my order |
| Twin arms | Conduct the orchestra |

Reset the scene between trials. Under **Fine-tuned model**, choose **Restore original** to return to the built-in network. Saved local cues remain in place. The browser keeps imported ONNX weights in memory for this session. The [adaptation report](../reports/adaptation.json) includes file hashes, sample counts, commands and simulated durations.

## Teach a cue in the browser

1. Select **Biped** and open **Teach a routine**.
2. Enter *Start the welcome ceremony* in **When I say**. Leave **A custom routine** selected. Enter *Face green, then wave both hands*.
3. Choose **Train locally** and select the saved cue to run it. Try another wording. Add that wording as another example if it misses.
4. Choose **Export all** to save `robot-examples.jsonl` before changing browser profile, host or port. **Import file** restores examples. Removing a saved row retrains the local adapter.

The browser fits a small kernel ridge classifier to normalized 384-dimensional sentence features. It uses positive cosine similarity raised to the sixth power, with regularization of 0.035. A prediction needs both support and separation from the runner-up. Otherwise the base policy handles it. A cue is scoped to the selected robot. Saving the same cue on the same body replaces the previous response. The browser holds up to 96 distinct examples across all robots and saves them in local storage. Clearing site data erases those lessons. Only the current run is available for demonstration export.

## Teach a movement from poses

With **Biped** selected, choose **Teach a routine → Respond with → A new joint movement**. Name the cue *Take the oath*. Choose **Right hand**, move it to about −95° and select **Add pose**. Change it to −135°, add another pose, then adjust the neck and save one more. Preview the entire motion. If the robot tips, undo the last change, reduce the angle or give the transition more time. Select **Train locally** and run the saved example.

A separate physics instance previews your draft. The working scene remains untouched. Each pose stores **all** targets and a duration. Repeating a pose adds a hold. Use one to ten poses. The data format supports 0.35–2.5 seconds per pose. Both trainers fit a smooth trajectory with 48 normalized Gaussian basis functions, regularization of 0.0005, 257 fitting positions and 129 output samples. The motion includes a return to the neutral pose. The controller checks the target limits before playback. Balance, self-collision and the consequences of a particular pose still need testing.

Four- and six-servo quadruped poses require their respective variants. Use the same variant for training and execution. Avoid having an arm hold a cube when playing a learned movement.

## Fine-tune the neural policy locally

Use a Python 3.11 environment. The app itself needs no Python ML packages. Run from the root of the source checkout or extracted training ZIP. The ZIP contains the Python trainer, data and example weights. Links to the site code, other experiments and browser tests refer to the full repository.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python training/sources.py
.venv/bin/python training/train.py --examples examples/teaching.jsonl examples/poses.jsonl examples/editor.jsonl --out artifacts/tuned
.venv/bin/python training/check_examples.py --policy artifacts/tuned examples/teaching.jsonl examples/poses.jsonl examples/editor.jsonl
```

On Windows, substitute `.venv\Scripts\python.exe`. After installing the packages, these commands work offline. The first run creates a text feature cache in `.cache`. Repeated runs reuse that cache. The training script reads the released checkpoint, replays the base examples, and writes a separate model. Choose a new `--out` directory for each experiment you want to keep.

For your own lessons, replace the sample paths with the file from **Export all**. Use several different short expressions per response. Keep some out of training so you can measure generalization. The checker tests recall on the files you supply. It validates the plan or motion embedded in the ONNX, without simulating it. Add `--strict` to return a failure code on any miss.

| Export | How to use it |
| --- | --- |
| `policy.onnx` | Select **Teach a routine → Fine-tuned model → Import file** in the simulator. Choose a file produced by this trainer, up to 8 MiB. Use a clean browser profile or remove conflicting local examples to test it. Import lasts until reload or restoration. |
| `policy.safetensors` | Keep for future Python training. Pass it as `--base` with the combined set of examples you still want it to know. Without rehearsal the classifier can forget earlier custom cues. |
| `policy.json` | Describes the shared runtime interface, task order and camera size. The browser loads the base interface. Custom routines travel inside the ONNX graph. |
| `training.json` | Records seed, training set size, model size, and which custom data the run used. |

Use one short clause for each cue, up to 130 characters and 30 WordPiece tokens. Put conditions, sequences, built-in routines and repetitions in the response. Use one of `skill`, `plan` or `motion` in each row. Keep reserved stop cues available. Use basic instructions inside a plan. Nested custom routines are disabled. A plan has a 600-byte maximum, with at most 12 clauses and 24 expanded actions per basic sequence. A condition may choose one of two such sequences. A local training file can contain multiple bodies. These are independent JSON lines.

```jsonl
{"robot":"biped","phrase":"welcome the room","plan":"face green then wave both hands"}
{"robot":"quad","phrase":"check both doors","plan":"go to blue then face green"}
{"robot":"spot","phrase":"show respect","skill":"bow"}
{"robot":"arms","phrase":"pack my order","plan":"move red to purple then stack green on red"}
```

Use the pose editor for motion rows. [poses.jsonl](../examples/poses.jsonl) and [editor.jsonl](../examples/editor.jsonl) show the full schema. The editor displays degrees and finger millimetres. Exported vectors use **radians** for hinges and **metres** for finger slides. The trainer checks channel names, their order, neutral positions and joint ranges against the MuJoCo models.

## Train from a successful demonstration

Run a command, open **Inspect joints** and choose **Save demonstration**. Save before the next run, reset, shuffle or robot change. Examples with visible failure or a bad grasp are poor positive supervision. The file includes the instruction, RGB observations, pose, selected skills and targets, predicted and executed motor choices, 20 Hz measured joint positions and target values, contact counts and arm tool trajectories where applicable. Images use base64 RGB bytes with the bottom row first.

```sh
.venv/bin/python training/train.py --examples my-examples.jsonl --demonstrations blue-walk.json arm-sort.json --out artifacts/my-task
```

Omit either flag if you have only one kind of data. From the full repository, `npm run build` followed by `npm run record` drives the built app and saves one example per body in `artifacts/teach`. Then try the same combination used to verify the training path.

```sh
.venv/bin/python training/train.py --examples examples/teaching.jsonl examples/poses.jsonl examples/editor.jsonl --demonstrations artifacts/teach/*.json --out artifacts/tuned-with-recordings
npm run test:tuned -- artifacts/tuned-with-recordings/policy.onnx --editor
npm run test:catalog -- artifacts/tuned-with-recordings/policy.onnx
```

The default eight epochs of fine-tuning update the final task classifier at a learning rate of 0.0008 and the shared language layers at 0.00008. Smaller updates there help retain short instructions like “visit blue”. The catalog test checks the original prompts again after the new lessons.

The browser test is specific to the bundled cues. It starts with empty browser storage, imports only the exported policy, executes nine commands, and checks timing and motion logs. Use the separate recall checker and your own scene trials for personal examples.

- **Steering.** For a corrected example, insert an `expert` value into the relevant entry in `decisions`. Valid choices are `hold`, `walk`, `creep`, `turnL`, `turnR`, `adjustL`, `adjustR`, `trimL`, `trimR`, `curveL` and `curveR`. The trainer prefers `expert` to `executed`. Steering labels apply to go, face, midpoint and home decisions. Uncorrected self-recordings mostly reinforce the current behavior.
- **Perception.** The simulator includes ground-truth object centers in the exported training file. The trainer compares visible detections to these labels while replaying randomized colors. A run in which a target has vanished is unsuitable for steering supervision. No target coordinate list is passed into policy inference.
- **Grasping.** Complete picks, transport and releases adapt the shared hand profile. You can also provide CSV columns `t,x,y,z,opening`. Use strictly increasing seconds, tool-center coordinates in metres in a common Z-up frame, and the commanded aperture of **one** finger, ranging from 0 m closed to 0.04 m open. Record at approximately 20 Hz with time before closure and after release. Include at least 4 cm of transport and 5 cm of lift. Timeseries with no complete grasp and release teach no hand profile.

Python defaults to eight language epochs for custom cues and 160 demonstration updates. Control those with `--epochs` and `--steps`. These update the task and token heads, visual and steering networks and hand profile as applicable. The encoder stays frozen. To create a completely new physical capability such as a new gait or tool, add the necessary mechanics and controller, collect representative demonstrations, and evaluate on different scenes. New words alone cannot create a motor that the robot lacks.

## Optional Colab workflow

Open [Fine_tune.ipynb](../notebooks/Fine_tune.ipynb) in a local Jupyter environment or choose **File → Upload notebook** in [Google Colab](https://colab.research.google.com/). Local training avoids uploading anything. **Colab runs in Google’s cloud.** Only choose files there that you want Google to process. The notebook requires no Drive mount, login token or access to the private repository.

1. From a checkout, `python3 scripts/package.py training` creates `artifacts/Robot-training.zip` from an allowlist. It omits Git metadata, your local storage and private recordings. It includes the three named JSONL files and the sample tuned ONNX policy.
2. In Colab, select a CPU runtime. Upload the training ZIP when the first cell prompts you. The notebook installs packages in a separate environment. Locally it looks for the project and uses the current Python or the project virtual environment.
3. Run with the provided examples, or enable the personal upload option to select your JSONL, JSON and CSV exports. In local Jupyter, set `my_files` to paths instead.
4. The notebook checks example recall and produces a ZIP containing the ONNX, checkpoint, interface and run metadata. Extract it, import the ONNX and verify behavior on new inputs.

## Rebuild and evaluate

Training the complete policy from the frozen language features and fresh action heads takes more compute than adaptation. A clean output directory avoids replacing the released model. The evaluation programs check normalized duplicate phrases and physical decision diagnostics.

```sh
.venv/bin/python training/train.py --out artifacts/rebuilt
.venv/bin/python training/evaluate.py --checkpoint artifacts/rebuilt/policy.safetensors --out artifacts/rebuilt/development.json
.venv/bin/python training/holdout.py --checkpoint artifacts/rebuilt/policy.safetensors --out artifacts/rebuilt/phrases.json
.venv/bin/python training/holdout.py --conversation --checkpoint artifacts/rebuilt/policy.safetensors --out artifacts/rebuilt/conversation.json
```

The released base used seed 411 and 20 text epochs. Compare your run with the [recorded results](../reports/simulator/) and their [evaluation protocol](validation.md). The 120 conversational checks stay separate from the data generator and optimizer. Python package versions, platform math and runtime differences can affect reruns. With no examples, demonstrations or `--out`, `train.py` replaces the release weights, so keep `--out` for experiments. To regenerate public data from the original repositories, install `requirements-dev.txt` and run `python training/sources.py --verify` or `--rebuild`. These two flags need network access on the first run. Normal training uses [the included transformations](../training/replay/README.md).

**Kit motion optimization.** The shipped 21 movement primitives already contain the fitted parameters. `python training/export_gaits.py` resamples them into the public control tables after testing repeated strides. This command writes to the project’s `public/robots` directory. The following optional CPU searches reconstruct the original training schedule, followed by the export step. Each run optimizes only the requested gait family.

```sh
.venv/bin/python training/gaits.py biped --tasks walk turn adjust curve sidestep --epochs 120
.venv/bin/python training/gaits.py biped --tasks trim creep --epochs 110
.venv/bin/python training/gaits.py quad --tasks walk turn adjust curve sidestep --epochs 110
.venv/bin/python training/gaits.py quad --tasks trim creep --epochs 130
.venv/bin/python training/gaits.py quad4 --epochs 185
.venv/bin/python training/export_gaits.py --src .cache
```

After changing public assets, rebuild the site and run the [validation suite](validation.md). Keep the reference tests out of training and add fresh prompts of your own before drawing conclusions about new skills.
