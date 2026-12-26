# Learned RGB marker localization: frozen diagnostic-only research

This branch learns a spatial center/ambiguity classifier and a separate fragment-evidence classifier from **actual native simulated RGB camera renders**. It does not train language understanding, a locomotion actor, a general-purpose VLM/VLA, or a real camera/hardware controller. The existing G1 locomotion actor is attributed, pretrained Unitree; the existing strict language grammar and physical-motion controller are unchanged. Because an independent holdout false confirmation remains even after a predeclared baseline veto, the learned engine is diagnostic-only: RGB questions and explicit stop, never language motion or conditionals. All new non-plain paint diagnostic challenges have the same restriction even if using the old detector. Existing ordinary plain baseline mode remains the default.

## Data and model

- Render native MuJoCo 4.2.0 EGL scenes, 128 × 128 RGB, orthographic 4.2 m span, bottom-up to match WebGL. Colors are actual material reflectance, not synthesized RGB masks. The camera's segmentation ID render is used solely as offline supervision/ground truth. The inference consumes RGB(A) pixels only, no target world coordinates, object IDs or segmentation.
- Train 320 images, RNG seed 73111; calibration 96, seed 73112; sealed holdout 160, seed 73113. Eight balanced challenge families in each split: plain, dim/possible absent, colored rectangular distractors, partial cover, full cover, duplicate markers, clipped markers, mixed. Distinct camera yaw intervals per split, independent scene seed/origin/placement and actual illumination and material variation. This is a deliberately stressed simulated paint-layer benchmark, not representative field-camera data or a distribution-wide error guarantee.
- Actual training uses 2×2 pooling to 64 × 64; 7×7 RGB patches mapped via 147→32→16→7 ReLU MLP plus softmax. Auxiliary 3→12→4 ReLU MLP learns fragment evidence from native pixel labels, including occluded markers. RGB evidence, center separation and fixed border margin govern uncertainty (not calibrated probabilities). Sklearn 1.8.0, NumPy 2.3.5, model seed 77213. Center network 65 epochs, final training loss 0.019088; fragment network 45 epochs, 0.163765. Both reached iteration caps rather than claiming convergence. No GPU or external inference service.
- First center-only candidate rejected before opening holdout: 228/288 correct, 57 abstained, **3 false visible**, zero false absent. Auxiliary camera-fragment evidence and fixed 4 pooled-pixel border gate added during calibration. Threshold search lexicographic order minimized incorrect visible decisions, then incorrect absence, then maximized correct. Selected thresholds full=.55, weak=.22, partial=.50, fragment=.75, fragment count=1, separation=3.3 pooled px, border=4 pooled px. Exact calibration parameters and search results in `calibration-search.json.gz`.
- Exact model `public/policies/visual-grounder/marker-grounder.json`, SHA-256 `f6ef88cf7055b8aa0da3e7ab0e47215696e438294d302f7bfc4d93316be69466`, frozen before the **first** holdout evaluation. Runtime verifies the SHA before loading. Center/appearance shape, finite data, threshold and provenance validated. Existing baseline veto was fixed before holdout: it never supplies a learned position, only abstains on baseline ambiguity, learned ambiguity, baseline-visible/learned-missing disagreement, or position disagreement >0.18 m. Baseline absence does not veto a learned visible target because weak-light missing is the key studied failure mode.

## Locked evaluation

Use the actual TypeScript runtime implementation, unchanged deterministic baseline, and fixed learned+baseline veto against recorded native camera RGB, not a proxy Python metric. A visible result is correct only for one fully exposed marker and position error ≤0.18 m. A fully exposed marker is at least 79% of expected rendered disc area without touching camera border; duplicate/partial/clipped visible fragments are uncertain. A fully hidden or absent color is absent in the camera (not a claim it does not exist in the world). A correct uncertain answer is counted as correct, while an unknown on actually visible or absent is an explicit abstention. A false absence can be unsafe if used to choose an otherwise branch, and false visibility could create an invalid approach. Both are counted independently. No retuning on heldout.

| Split / engine                       | Correct | Abstain | Incorrect visible | Incorrect absent | Correct visible / actual visible |
| ------------------------------------ | ------: | ------: | ----------------: | ---------------: | -------------------------------: |
| Calibration baseline (288 decisions) |     216 |      45 |                 6 |               21 |                          158/221 |
| Calibration learned                  |     221 |      67 |                 0 |                0 |                          157/221 |
| Calibration combined                 |     219 |      69 |                 0 |                0 |                          155/221 |
| Holdout baseline (480 decisions)     |     249 |      62 |                28 |              141 |                          171/372 |
| Holdout learned                      |     353 |     126 |                 1 |                0 |                          248/372 |
| Holdout combined                     |     351 |     128 |                 1 |                0 |                          247/372 |

Holdout learned correct visible precision 99.60% (248/249), but coverage/abstention tradeoff is material. Mean / p95 error among correctly localized visible instances: baseline 0.003177 / 0.006165 m, learned 0.011080 / 0.023785 m, combined 0.011094 / 0.023785 m. The prior detector is considerably more precise when correct. The learned method improves certainty and dim-marker coverage on this specific distribution; it is **not** a universally safe or more precise detector. On sealed holdout frame 123, partially covered red is incorrectly confirmed by both learned and combined modes. This exact error remains in the fixture/report and regression test. On distractor and duplicate groups, both learned engines explicitly abstain frequently. Per-challenge outcomes and every incorrect decision are retained in the exact JSON files. Any retraining/improvement requires a distinct calibration and new independent heldout bank; the original heldout remains locked and reported.

## Reproduce

From repository root, with native MuJoCo/EGL, NumPy, Pillow and scikit-learn installed:

```sh
MUJOCO_GL=egl OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python scripts/visual-grounder/render_dataset.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python scripts/visual-grounder/train_grounder.py
# Only after model/threshold lock, generate evaluation fixtures (the archived
# fixtures in this branch are already fixed, and should not be overwritten).
python scripts/visual-grounder/export_evaluation.py val
python scripts/visual-grounder/export_evaluation.py heldout
node --import tsx scripts/visual-grounder/evaluate.ts val
node --import tsx scripts/visual-grounder/evaluate.ts heldout
node --import tsx --test tests/g1-learned-visual-grounding.test.ts tests/g1-grounded-language.test.ts
```

Exact RGB SHA-256, generated twice from the same source (second geometry segmentation mask pass reproduced every RGB hash):

- train `6f8decf0429a82f4804f4d55c496ed6132e4c010491b18cdf52b134762640035`
- calibration `dcefc97b9bf0c6581d3b837e1d86db41232ac8606a68a9f558412bda5843f376`
- heldout `1a27dc83c5c366e50c7913ec79ae143a894dcbcf257ae789171678d44ce522dd`

Compressed calibration/heldout fixtures include exact raw RGB, physical camera and label metadata. Ground-truth data is not present in public runtime assets. `tests/g1-learned-visual-grounding.test.ts` independently checks artifact corruption, exact saved metrics, the known heldout failure and query-only dispatch guards. Existing bounded G1 actor tests still exercise real ONNX+MuJoCo WASM and test-only pixel fixtures. **Actual production-browser acceptance:** tested on exact PR9 base `e7c8fd187dfdea6877fa944c90037bc858fa6acc` plus the V1 source commits (CSS merge preserves PR9 navigation styles). Next compiled and exported all 20 static routes. Chromium replayed the fresh real WebGL RGB pixels displayed in the camera preview independently with the frozen model and deterministic baseline; all seven observed scene readings matched the UI. Plain three markers; dim baseline recognized blue only while learned confirmed red 1.378 m, green 1.249 m and blue 1.391 m; cover removed red; dim/square clutter caused the baseline false red reading 1.071 m while combined correctly abstained on red. The optional diagnostic rejected language motion/conditionals at solver time and displacement zero. Restoring plain baseline still permitted the original actual physical conditional: 0.43 m measured root displacement after 2.50 simulated seconds, then stand. 390px and 320px layouts, Axe 0, no browser/HTTP/off-origin errors. Exact per-scene readings and image hashes in `browser-production.json`, real UI screenshot `browser-clutter-guard.png`. This is scoped browser transfer evidence for independent diagnostic modes only; the original heldout false confirmation remains and no learned motion is enabled.**
