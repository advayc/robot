# Training and benchmark lab

The main site’s `/training` route is a reproducible experiment workbench,
not a GPU execution service. It does not reserve hardware or upload files.
The existing browser simulator and optional learned-controller interface
remain separate. The lab's current learned task is locomotion; it does not
claim VLA training, sports PPO, arbitrary model loading or hardware transfer.

![Training lab pipeline](../public/media/diagrams/training-lab.svg)

[Editable Excalidraw source](../public/media/diagrams/training-lab.excalidraw),
generated together with the matching SVG by `python scripts/training_lab_diagram.py`.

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
   and its released robot contract. This is an integrity check, not execution
   or model safety verification. Download the pair and use the simulator’s
   learned-controller importer with the matching body. The simulator checks
   compatibility and bounded inference before dispatch. Keep trusted
   `latest.pt` for resume. The lab fingerprints checkpoint bytes only; it
   never deserializes PyTorch or executes imported models.

## Recorded results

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
