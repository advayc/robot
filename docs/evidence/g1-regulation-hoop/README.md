# Regulation-height hoop: bounded feasibility (negative)

This is a native CPU research pilot, **not a working regulation basket**. The
existing scaled layup is a different model/ball and remains unchanged. The
source regulation-ball G1 has 29 original force-limited position actuators, a
free base, no equality constraint, a free .12 m/.62 kg basketball and
gravity −9.81 m/s². The sole scene modification moves the official-sized hoop
horizontally from x=12.425 m to x=1.30 m, retaining rim elevation **3.05 m**,
radius .225 m, physical rim tubes .012 m, post and board. This is generous
near-hoop practice geometry, not the full regulation court layout.

Five fixed scenarios use the exact prior physically acquired carry cradle
reset (SHA in report), then 0.6 s gravity-on physical acquisition with loaded
bilateral palms and stable feet. No ball/root writes after initialization;
only original servo targets change. Score requires physical release ≥20 ms
then downward center crossing within .093 m of center, no prior floor or
forbidden body collision, and stable recovery with force limits respected.

| Frozen candidate | Ball apex (m) | Acquired | Recovered | Scored |
|---|---:|---|---|---|
| Neutral | .8576 | yes | yes | no |
| Prior scaled swing | 1.1968 | yes | yes | no |
| Faster scaled swing | 1.3677 | yes | no | no |
| Greater shoulder raise | 1.8189 | yes | no | no |
| Coordinated shallow extension | 1.7125 | yes | no | no |

The largest apex remains 1.231 m below the regulation rim; that trial
released from z=1.397 m with vertical velocity 2.886 m/s and backward
horizontal motion (−.974 m/s), then fell. A drag-free apex of 3.05 m
from that exact release height would require at least 5.695 m/s vertical
velocity, regardless of horizontal aim. The surviving swing reached only
1.197 m. No actuator force-limit excess occurred; all collision-free
vertical-acceleration samples agreed with −9.81 to 1.3e−13 m/s². Failed
stability/contact cases remain in the raw report. These few bounded
commands do not establish impossibility of future trained whole-body
shooting; they do establish that the current scripted release is not enough.
No CUDA training, no public route, and no change to the existing scaled
or close-range basketball modes.

Reproduce (from repository root with MuJoCo installed):

```sh
python -m training.humanoid_sports.g1_basketball_regulation_shot \
  --report /tmp/g1-regulation-feasibility.json
```

The exact already-published carry reset asset is required; the source and
modified scene hashes and all outcomes are in `feasibility.json`.
