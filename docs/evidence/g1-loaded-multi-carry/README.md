# Loaded alternating-step feasibility research

Keep the prior qualified acquired carry→pass policy unchanged. This separate
native study continues the exact real first loaded right step in one live
paired world, then derives a left swing trajectory from observed foot and base
positions using separate kinematic scratch data. Only original servo targets
are written to the live robot. No root/ball reset or hidden regrip.

Predeclare two supported steps with each swing foot >40 mm forward, cumulative
root and ball >=70 mm, unchanged strict possession/contact/standing gates
(≥99% true dual contact, no hand-free tick, no floor/forbidden/receiver
contact, supported swing >.18 s, clearance >.012 m, slip <.02 m, original
force bounds and both8 sole pads recovered). Conservative cumulative grip
drift bound <.025 m.

The first four fixed candidates adapted from the actual previously qualified
unloaded alternating gait **all failed** the loaded second-step gates.
All retained 100% bilateral ball contact, but forward root travel during early
swing/shift was ~.10–.118 m, peak tilt .16–.178 rad and supported lift only
0–.258 s / clearance .002–.0113 m. One made premature contact with the receiver;
others lost stance support. None actually recovered or met the multi-step
criterion; large movement while losing balance is not a qualified step.

Reproduce:
```sh
python -m training.humanoid_sports.g1_basketball_multi_carry \
  --out .cache/loaded-multi-carry-pilot.json
```
No browser, GPU or learned locomotion claim.

## Two targeted loaded re-centering corrections

After observing early forward overshoot in all four unloaded-derived plans,
two root-relative backward loading biases (−.045 m and −.060 m) were tried,
based on the proven first loaded-step negative longitudinal bias. Receiver
starts farther away (+.10 m cold spacing offset instead of +.08 m).
All motion, bilateral load, stance, recovery and no-receiver-contact gates
unchanged. No broad retuning.

Both candidates physically achieved a genuine supported left swing
(.328/.348 s, clearance16.90/18.46 mm, left foot56.84/66.01 mm forward,
stance slip2.34/5.16 mm), maintaining 100% true bilateral palm contact,
no floor/forbidden contact or actuator force excess. However after the
swing both overshot forward, made premature receiver contact and did not
recover: only4 sender pads and root velocity .285/.343 m/s when the
physical envelope stopped each trial. Despite cumulative ball/root
displacement >.18 m, **neither meets the complete stable multi-step
gate**, so no second carry is qualified and no subsequent pass attempted.
The original robust one-step carry/pass remains unchanged. Further
multi-step tuning paused, retain actual failed cases.

```sh
python -m training.humanoid_sports.g1_basketball_multi_carry \
  --loaded-recenter --out .cache/loaded-recenter-pilot.json
```
