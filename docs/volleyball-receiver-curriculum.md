# Isolated articulated teammate receiving curriculum

![Actual release and isolated receive curriculum](../public/media/diagrams/volleyball-receiver-curriculum.svg)

[Editable Excalidraw](../public/media/diagrams/volleyball-receiver-curriculum.excalidraw) · [Exact measured release states](../reports/volleyball/receiver-curriculum/actual-a-release-states.json) · [Native evaluation](../reports/volleyball/receiver-curriculum/evaluation.json) · [Exact isolated model](../reports/volleyball/receiver-curriculum/receiver.xml)

The opposite-facing pair remains the source of every reset. Its two actual articulated G1 bodies are prepared under original source locomotion actors and physical contact, and A makes a physical hand contact and releases the ball. Capture after the first contact-free tick records complete B qpos/qvel/ctrl, actor prior action and gait phase, the full ball quaternion and spin and the actual source contact chronology. All 50 captured source pair releases stayed within the original physical envelope before capture. The calibration and held-out source seeds (35731, 49037) each contain a nominal plus 24 independently sampled varied contexts. No synthetic release trajectory is substituted.

The isolated phase removes only A and its associated components, keeps B's original physical geometry and independent finger actuators, the ball, the floor and the net, and resets once from the actual captured B and ball state. It has 57 qpos, 55 qvel, 43 actuators, no equality constraints. The original 98→29 source actor remains unchanged; no learned volleyball actor claim. B's bounded arm targets may use the actual ballistic intercept, time and palm-normal discrepancy. No direct data-state changes, respawning or hidden ball impulses occur within a receiving episode. The low standing model and exploratory direct palm/ball contact compliance remain separate from regulation competition: the original hand material failed earlier evaluations; this experiment does not certify the modified material.

Six profiles were evaluated on the first 12 calibration releases; profile 4 was selected using the fixed score. A separate 24 varied source releases were evaluated with the selected active, static active and matched fixed-arm controls. Strong: actual clean hand contact, vertical release >1.2m/s, horizontal <.75m/s, apex gain >.05m, continuous gravity-only flight ≥100ms, floor, no non-hand contact before floor, and physical recovery. Weak: vertical >.7m/s, horizontal <1m/s, apex gain >.025m with those same other gates.

| Held-out, N=24 | Strong | Weak | Recovered | Any actual hand | Contact-only clean and recovered† |
|---|---:|---:|---:|---:|---:|
| Active | 6 | 11 | 22 | 23 | 15 |
| Static active | 6 | 10 | 18 | 18 | 11 |
| Fixed arm | 0 | 0 | 16 | 15 | 12 |

† Descriptive post-run audit from raw contact/recovery records; a hand contact and floor, no overlap or non-hand contact before floor, recovery. It is **not** an upward set or a training criterion. Active does not improve the strong gate over static. Do not promote this as a qualified receiving skill, pair performance or a regulation match. Full-pair independent tests must pass separately before integration. No GPU training is justified by this isolated result alone.

```bash
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/teammate_receiver_capture_bank.py --out reports/volleyball/receiver-curriculum/actual-a-release-states.json
python -m training.volleyball_residual.receiver_curriculum --policy-dir public/policies/unitree-g1
python scripts/learning_diagrams.py volleyball-receiver-curriculum
```

The exact raw source and evaluation checksums are retained in the report; the model and captured source-pair checksum are checked before evaluation. No physical hardware actuation.

## Observed intercept prediction and physical early preposition (negative)

[Concise evidence](../reports/volleyball/receiver-preposition/summary.json) · [Measured predictor](../reports/volleyball/receiver-preposition/observed-prediction.json)

Re-executed all 50 original actual source pairs and required exact equality of B pose, velocity, controls, actor prior and phase, ball pose/velocity, source contact chronology and actual intercept. The ridge predictor uses only **measured** initial palm-relative xyz and vertical ball velocity, fit on 24 source calibration contexts. Across 24 separate measured source contexts it reduces median XY intercept error from 6.339cm fixed to 2.213cm; it does not predict a successful receive.

Actual B preposition before A release uses only bounded original source actuator targets, not any model-state writes. A physical source pair is rerun for each gain. All 48 calibration releases are healthy, but score9.11 at zero gain beats 6.11/2.11/4.11 at gains0.75/1.5/2.0. Freeze the best nonzero challenger0.75 without accessing the fresh 24-case heldout source seed83621. Its actual B palm displacement vs matched baseline at release is only median9.15mm, max15.51mm, even with nominal target changes. A's actual ball pose is identical in all24 matched releases. The challenger then passes the strong isolated receiving gate **2/24 vs6/24 baseline**, weak10/24 vs13/24 and recovery21/24 vs24/24. Both source pair releases24/24 healthy. This demonstrates predictive accuracy does not imply useful motor control. The physically attained movement is small and the receiver's residual alignment assumes more of the early command was achieved than the physical palm actually moved; analyze, do not promote this experiment.

```bash
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/receiver_preposition_bank.py --out reports/volleyball/receiver-preposition
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/receiver_preposition_challenger.py --report-dir reports/volleyball/receiver-preposition
```

The original raw capture and evaluation remain immutable, reproduced by exact source commit `265cc0b`. New variants retain the same physical model/strong/weak/recovery gates but add separate measured feature records and actual source control evidence. No full-pair performance or trained-policy qualification.

## Live projected palm alignment (limited gain)

[Concise evidence](../reports/volleyball/receiver-feedback/summary.json) · [Raw native trials and feedback traces](../reports/volleyball/receiver-feedback/evaluation.json)

The next candidate estimates a local descending contact plane using the **actual measured** palm position, its Jacobian-derived velocity, the real ball velocity and Earth gravity. The adjustment is applied only to existing force-limited servo targets through the original source actor, with bounded per-axis corrections. The selected calibration profile (gain1.6, velocity lead0, desired relative y0, cap.30rad) beat the baseline calibration score13.12 vs8.12. Fresh source seed91171 provides 24 independently sampled actual A releases, all physically healthy before isolation.

| Held-out N=24 | Baseline | Live feedback |
|---|---:|---:|
| Strong clean upward set | 4 | 7 |
| Weak clean upward set | 16 | 13 |
| Physical recovery | 23 | 24 |
| Any actual hand contact | 23 | 24 |
| Non-hand before floor | 6 | 7 |
| Median upward release, measured | 1.082m/s | 1.285m/s |
| Median horizontal release, measured | .581m/s | .467m/s |
| Actual palm-relative XY contact offset | 66.1mm | 39.2mm |

Medians over episodes with actual contact and measured release. The stronger gate improves but not the weaker gate or non-hand faults, so it is unqualified. Many actually upward releases later contact the receiving G1 torso/head/shoulder/elbow before floor; improving hand targeting alone is insufficient. Further experiments must preserve final physical recovery and all pre-floor collision gates. No live sports promotion.

```bash
ROBOT_G1_POLICY_DIR=public/policies/unitree-g1 PYTHONPATH=. python scripts/volleyball_research/receiver_feedback_bank.py --out reports/volleyball/receiver-feedback
```
