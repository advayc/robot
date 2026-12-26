# V2 visibility gate: independent heldout qualifies research only

![Independent visibility-veto research](../../public/media/diagrams/g1-visibility-v2.svg)

[Editable Excalidraw](../../public/media/diagrams/g1-visibility-v2.excalidraw).

The V2 training/calibration protocol was committed before any V2 data generation (`677ec63`, `24cb79b`). Frozen model and calibration threshold `.5` were committed at `719cb324ba90936d6ebf301c6af3c310b83ce333` **before the V2 heldout camera bank was even generated**. Exact frozen model SHA-256 `dc7926a263489224be669c0cc33179e9e50e91954821526a4f32a86fd80bfa7f`. No V1 heldout was accessed or retuned, and no V2 post-holdout adjustment performed.

Train 416 source images, actual RGB SHA `7fecc12fe1fb4352a28712fca21e9c0831bfcd5eba8f6980afa3abf14bcbc9b4`, seed 85131. Calibration 120 images SHA `05f4e8b0908e1a99411c2c6950911b74aa590d136d2398320e8fb612a0bcc462` seed 85132. Heldout 192 images SHA `ac25a5e10a7d0079351b701a4d79141ea93334f8eaf1309f4d47e9f8b8feae91`, seed 85133. Model train seed 85140, sklearn 1.8.0, NumPy 2.3.5, 55 iterations (cap reached, no convergence claim), loss 0.075213. Actual class sample counts 10170 not-target, 1485 partial/near-duplicate, 8784 complete, balanced training resample 4400 each. See predeclared PROTOCOL for geometry, labels, threshold grid and qualification.

| Split / detector               | Correct | Abstain | False visible | False absent | Correct visible / actual visible |
| ------------------------------ | ------: | ------: | ------------: | -----------: | -------------------------------: |
| Calibration deterministic      |     223 |      51 |            26 |           60 |                          161/278 |
| Calibration frozen V1          |     258 |     101 |             1 |            0 |                          179/278 |
| Calibration frozen V1 combined |     257 |     102 |             1 |            0 |                          178/278 |
| Calibration new V2 veto        |     251 |     109 |             0 |            0 |                          171/278 |
| Heldout deterministic          |     325 |      66 |            32 |          153 |                          235/448 |
| Heldout frozen V1              |     412 |     161 |             3 |            0 |                          288/448 |
| Heldout frozen V1 combined     |     408 |     165 |             3 |            0 |                          286/448 |
| Heldout V2 veto                |     395 |     181 |             0 |            0 |                          271/448 |

**Predeclared research gate passes.** Zero unsafe confident decisions, 271 correctly visible vs positive gate ≥229, correct total395 vs required≥368, while prior combined had three errors. V2 retains 94.76% of prior combined correct-visible coverage and 96.81% of total correct. Trade-off: extra 16 abstentions, 13 fewer correct overall; not an accuracy improvement in the ordinary sense. Mean correct visible localization error baseline 0.002976 m, prior learned 0.012499 m, prior combined 0.012503 m, V2 0.012019 m. Baseline remains substantially more precise when correct. V2 is not guaranteed safe beyond the bank.

All three frozen prior combined false confirmations were vetoed: frame5 green complete-marker truth but proposal 2.109436m away; frame35 blue actual visible fraction 0.697673 (partial); frame147 red actual visible fraction 0.500076 (partial). V2 cannot create a target, change location, or convert uncertainty into absence. This is learned RGB visibility research on an isolated planar simulated camera only. **No UI integration or new learned motion/conditionals**; no hardware or general multimodal VLA claim. Prior V1 read-only UI/first bank remains unchanged. Actual browser-domain validation and more independent motion-specific safety gates would be needed before any future action-use consideration.

Reproduction after a fresh independent render: `MUJOCO_GL=egl python scripts/visual-grounder-v2/render_bank.py --split train`, `--split val`, `python scripts/visual-grounder-v2/train_visibility.py`, `python scripts/visual-grounder-v2/export_bank.py val`, `node --import tsx scripts/visual-grounder-v2/evaluate.ts calibrate`. Only after lock use `--split heldout`, export heldout, and `node --import tsx scripts/visual-grounder-v2/evaluate.ts heldout`. Archived raw RGB fixtures, artifact and all metrics are immutable evidence. Do not overwrite them during experiments.

**Subsequent read-only diagnostic acceptance:** the frozen V2 research model and heldout remain unchanged. Exact PR10-based optional V2 selector passed scoped production WebGL RGB/diagnostic-guard testing; see [diagnostic acceptance](DIAGNOSTIC_CANDIDATE.md). No learned action or conditional execution enabled.
