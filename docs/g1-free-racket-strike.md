# Free-held racket: active contact research

This is a distinct research model, **not an autonomous badminton player**. It
uses the previously qualified free racket and real articulated G1 fingers,
and retains the source locomotion actor, the original named motor-force limits,
88 g physically free racket, and 5 g drag-aware shuttle. No constraints, welds,
synthetic grip force or post-reset pose/velocity writes are used.

## Staged experiment

1. Actually prepare, close, seat and move the real articulated hand with the
   external Unitree 98→29 walking actor over 7 s.
2. Accept only a qualified measured grip. Start a separate cold episode from
   this measured robot/racket state, including velocity and actor memory, and
   initialize an inbound shuttle. This is **not** a continuously served rally.
3. Run gravity, quadratic drag and actual physical contact at **2 ms** with the
   actor updated at 50 Hz. A brief force-limited wrist motor sequence is scripted.
4. Count actual cork/stringbed contact only on the own side after the incoming
   shuttle clears the physical net, with no preceding shuttle/body contact.
5. Check that the racket remained free and physically gripped, the whole body
   recovered, the robot and racket did not touch the net, and motor-force
   limits were respected. A legal return additionally requires clear outbound
   crossing and first landing on the opposite singles court. Contact alone is
   never scored as a legal return.

## Contact material

The simplified stringbed/cork contact was separately calibrated in a horizontal
physical jig, not by assigning rebound velocity or modifying score thresholds.
Published test reference: [Effect of the pull and diameter string of badminton
racket on restitution value](https://journal.walisongo.ac.id/index.php/JNSMR/article/view/1639),
reported tested restitution 0.374–0.541. Our gate is deliberately wider, 0.28–0.65,
and does not certify equipment performance. Two previous material configurations
failed independent drop checks and were rejected; the selected 2 ms formulation
(time constant .015 s and damping ratio .26) passed four calibration plus six
fresh off-center test drops. Fresh rebound ratios ranged 0.409–0.521. The
refined 2 ms contact model is separate from the 5 ms moving-grip parity model.

## Actual native qualification

The fixed training family contains 24 actual trial rollouts. Select the strongest
qualified physical contact from those, then evaluate 12 new seeded hand setups
and perturbed incoming shuttle trajectories, with an exact matched passive
motor-control case. All cases count, including disallowed initial overlap.

| Independent gate | Active sequence | Matched passive |
|---|---:|---:|
| Physical moving grip | 12/12 | Same measured states |
| Actual cork/stringbed contact | 12/12 | 0/12 |
| Racket retained | 12/12 | 12/12 |
| Whole-body recovery | 12/12 | 12/12 |
| Legal returns | **0/12** | **0/12** |

The active contact gate is a useful new physical prerequisite, not a completed
shot. Outgoing shuttle clearance remains the limiting step, independently of
contact and grasp success. No learned hit policy, CUDA training, full match or
browser/WASM parity is asserted for this model. Failed cases and the paired
negative control are in the raw qualification evidence.

## Reproduce

Install the project's native MuJoCo and ONNX Runtime requirements. Generate or
obtain the exact source articulated court and compatibility JSON from the
licensed hand research branch, plus the exact external actor assets under
`public/policies/unitree-g1/`. Run from the repository:

```sh
python -m training.humanoid_badminton.calibrate_stringbed --refined2 \
  --output /tmp/material.json
python -m training.humanoid_badminton.qualify_free_racket_contact \
  --articulated-model /path/to/articulated-court.xml \
  --articulated-report /path/to/articulated-compatibility.json \
  --assets public/policies/unitree-g1 \
  --material-report /tmp/material.json --output /tmp/contact-qualification.json
```

Raw source-model and material hashes are recorded in the qualification JSON.
The exact large independent bank is preserved in gzip form, with original and stored SHA-256 in the [storage manifest](../reports/sports/pr8-research-compressed-storage.json); unpack it with `gzip -dc reports/sports/badminton-learning/strike/strict-contact-native.json.gz`.
Curated counts and evidence hashes are in the research manifest. Earlier
exploratory strike, arm lift and IK cases remain negative research and must
not be presented as achieved returns.

![Physical staged racket contact and scoring gate](../public/media/diagrams/g1-free-racket-strike.svg)

[Editable Excalidraw source](../public/media/diagrams/g1-free-racket-strike.excalidraw)
