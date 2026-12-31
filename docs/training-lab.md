# Training and benchmark lab

Open [Experiments](https://robots.advay.ca/research#physics) and select
[Training lab and validation reports](https://robots.advay.ca/training)
(`/training`). The lab prepares locomotion runs and inspects saved reports
and model files locally. Training runs separately in Python or Colab.
Opening the lab reserves no hardware and uploads no files.

For [teaching a cue or adapting the VLA](training.md), use the simulator.
For [3v3 and singles training](arena.md#reproducing-the-training), use the
game-specific trainers. The historical sports reports in the lab cover
earlier experiments.

![Training lab pipeline](../public/media/diagrams/training-lab.svg)

Edit the [Excalidraw source](../public/media/diagrams/training-lab.excalidraw),
then run `python scripts/learning_diagrams.py training-lab` to refresh the SVG.
The [diagram manifest](../scripts/learning_diagrams.json) holds each preview's
title, description and canvas size. Run `python scripts/learning_diagrams.py`
without a name to rebuild all listed previews.

1. Select a robot, one or more of the seven velocity-command skills, and
   choose a CPU physics or Warp CUDA backend. For CPU physics, choose either
   CPU or CUDA for PyTorch. Actual CUDA availability is checked by the notebook.
2. Choose the budget: worlds × horizon × updates, limited to 4,000,000
   transitions per export; the CPU UI caps parallel worlds at 64. Choose
   warm start or scratch, a seed, and a physics control interval.
3. Set six objective weights (0–3). The tracked objective is

   `linear × exp(-.32 × planar_error) + yaw × exp(-yaw_error) + upright × uprightness - height × height_error² - smoothness × joint_delta - vertical × vertical_velocity²`.

   `joint_delta` is the mean squared normalized target change.
   Defaults are the original PPO weights; the fall penalty remains -4 and
   validation skill gates never change. Weights are recorded in new checkpoints
   and reports, and incompatible reward settings are rejected on resume.
   Old checkpoints with no reward field imply the original defaults.
4. Download config or the configured notebook. Produce the source archive with
   `python scripts/package_locomotion.py` from the lab's revision; upload
   that archive and downloaded notebook in Colab. Alternatively choose the
   public source option in the notebook and enter its exact full commit SHA.
   Select the appropriate runtime yourself and run cells in order. Save the
   result ZIP and disconnect. No hidden credit purchasing or API credentials.
5. Import the resulting `*-evaluation.json` into the lab to see actual
   recorded updates and both holdout suites. The interface validates counts,
   shape and qualification consistency; this is **not** an independent rerun of
   imported reports. Select a bundled CPU pilot or the distinct Tesla T4
   integration run for comparison.
6. Import manifest + ONNX together to inspect file SHA-256 against the manifest
   and its released robot contract. The lab checks file integrity. To run
   the controller, load the pair in the simulator’s [Continuous locomotion
   panel](continuous-browser.md) with the matching body. The simulator checks
   compatibility and bounded inference before dispatch. Keep trusted
   `latest.pt` for resume. The lab fingerprints checkpoint bytes only; it
   never deserializes PyTorch or executes imported models.

## Archived locomotion runs

The built-in policy reports are the repository's actual
`reports/locomotion/*evaluation.json` files. Some have only one PPO update;
the chart explicitly labels these as a single point. Training curves only
show updates recorded up to the selected checkpoint. Different rewards,
skills and model bodies are not directly comparable.

The Tesla T4 pilot is the exact earlier verified run documented in
[locomotion.md](locomotion.md#verified-colab-t4-integration-run).
The recovered result archive SHA-256 is
`7e50bbb11db03cd532020dfecd56fee85e15f89bb2e92f05c52a86f6b2158ea3`;
the exact ONNX SHA-256 is
`3c94805ad546ba45b4b66c1231a36a8c0e47f71efd85bbf877dac8fca1dc2d1e`.
The exact export, separate manifest and evaluation report are provided as
an explicitly named comparison, not as a replacement of the original CPU
policies. Four worlds, 256 transitions, one update, 8/8 selection and 16/16
held-out forward/stand trials, native CPU holdout. Not a scaling or scratch
training result. This evidence predates configurable reward weights, and uses
the original defaults.

## Reproduction

`npm run build` exports the route to `dist/training.html`; run
`npm run test:training-lab` against that actual static build. No network is
necessary to view recorded evidence or prepare configuration. Optional
Colab setup, pip installs and loading the public source repository require
network access and are initiated explicitly in the notebook.

## Version-locked research ladder

![Research evidence: source hash, measured denominator, matched holdout, separate runtime proof and explicit gate](../public/media/diagrams/research-ladder.svg)

[Editable Excalidraw source](../public/media/diagrams/research-ladder.excalidraw) · [Frozen catalog](../src/training-lab/research-catalog.json)

The training lab's research ladder is a separate source-backed experiment view, not another trainer or a cross-sport leaderboard. Its first snapshot is the exact published PR7 revision `8943bbeeb29bd18e0be733cba9704318a1c75f54`, tree `c48270c650c996272dd4716b0d15896d7b900959`. At build time the loader validates the byte length and SHA-256 of each frozen report before deriving every displayed numeric result from its explicit JSON selector. The public pinned source links remain stable if the current branch changes. Missing/changed report bytes or malformed/inconsistent count selectors stop the build. PR8 updates the badminton learning summary, so the PR7 logical evidence path maps to the separate unchanged `learning-summary-pr7-snapshot.json` at build time; the pinned historical GitHub link still resolves to the original PR7 report. Do not regenerate hashes blindly; update the catalog with a new verified public revision only after auditing its actual evidence.

The workbench separates four recorded evidence environments: native CPU physical evaluation, MuJoCo/ONNX Runtime WASM, actual NVIDIA Tesla T4 CUDA training/evaluation, and production browser interaction. The GPU entries are recorded historical hardware, not a live device probe, credit estimate or browser training capability. Filter by task or recorded runtime, inspect counts/gates, failure analysis, exact seeds/config and public source paths, and export the selected evidence dossier. This action does not train or run a model. All catalog entries have `releaseEligible: false` as **no automatic new promotion**; an existing bounded practice route is not disabled, but neither is a source diagnostic promoted to game or hardware qualification.

Actual failures are retained alongside verified bounded results: the actual two-stage whole-body volleyball T4 experiment recorded 2,304 plus 61,440 additional transitions, yet 0/32 clean attempts and 32/32 falls in each separate evaluation. The small machine basketball T4 pilot loses to matched constant control, and the G1 T4 setpoint pilot does not improve the native holdout. In contrast, true CPU physical holdouts and fixed WASM/browser checks are shown with their own denominators, not merged or ranked. Badminton low readiness, free grip, PPO rejection, physical volleyball taps, foam-ball lane avoidance, and source physics calibration are separately labeled scopes and model contracts. The catalog never claims full match play or arbitrary model support.

To review provenance offline, use **Verify a local report copy** in the selected entry. The app calculates the file's SHA-256 on the local browser and compares the exact file length and digest to the chosen catalog. A mismatch is reported, not imported. A match verifies bytes, not scientific replication, safety or release eligibility. The exported JSON dossier contains the source revision/tree, observed numeric values, the original report path/hash/bytes, separate source links, gate/limits, and reproduction details; it never contains executable payloads, credentials or checkpoint bytes. The static UI does not fetch third-party sources; source links are optional navigation, and the hash check needs a secure origin or localhost.

Run `node --import tsx --test tests/training-research.test.ts` to check the evidence selectors.
After editing the Excalidraw source, run `python scripts/learning_diagrams.py research-ladder` to refresh the SVG.

## Cross-embodiment physical benchmark

[Stationary recovery benchmark](embodiment-recovery-benchmark.md) provides a separate measured native/WASM comparison of four exact supported controllers under one frozen physical velocity-reset task. All 52 paired case decisions match; Spot passes only 6/13 of the strict floor-contact/recovery gate, while the other three pass all 13 in both runtimes. This is a bounded simulation benchmark, not an embodiment leaderboard. The exact source inputs, raw reports, timing and editable diagram are included; update the interactive catalog only in a later verified public snapshot.


The curated ledger is intentionally pinned to the published PR7 source commit. PR8
extended the free-racket evidence summary; the build reads the actual exact
PR7 bytes from [a separate historical snapshot](../reports/sports/badminton-learning/learning-summary-pr7-snapshot.json)
for that logical reference. The original pinned PR7 URL, digest and counts remain
unchanged; the newer report is separate. No generated hash substitution or claim
of new promotion is made.
The next interactive cross-body panel reads the exact included benchmark config, native/WASM measurements, parity comparison and Spot audit by their frozen SHA-256, reconciles per-case physical decisions and trajectory differences, and displays each model in fixed source order. Filter a source body and scenario, inspect actual gate failures/recorded trajectory and separate elapsed timings, then export only the recorded case dossier. The panel does not execute any model or start training.

**Archived browser test.** [Recorded Chromium acceptance](../reports/training-research-browser.json) independently verified the exact PR8-based source `88f463bfd305f5a713164b177f7095d6115c4eff` on the built Next static `/training` route: actual research filters, frozen failed CUDA values and downloaded dossier, local byte-match/rejection, cross-body case selection with expected Spot ground failure and positive G1 case, actual selected-case dossier and editable diagrams. Desktop and dark mobile accessibility scan each zero violations; 390/375/320px no page overflow; zero off-origin, page-error or compute-asset requests. Actual available browser GPU adapter method was instrumented: zero calls. This is a verified offline evidence interface, not an execution or training run. If two source evaluation files are byte-identical, a digest match certifies those identical bytes, not which original path the file was copied from.
