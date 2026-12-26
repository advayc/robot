# Longer actual airborne pass: bounded feasibility (negative)

This isolated CPU research pilot does not change the working close-range
pass or carry-pass. Two original free-base G1s, force-limited servos,
regulation .12 m/.62 kg free ball and real gravity −9.81 m/s²; no equality
constraints or state writes after cold setup and no respawns. Re-use the
physically acquired carry cradle snapshot; both sender palms actually contact
through the full initial 0.6 s in every candidate. All original transfer
gates remain; the extra goal is **at least 0.15 m actual world-forward
airborne motion from the final sender contact to first receiver contact**.
Vertical fall distance alone does not qualify.

One nominal close-reference probe, then a matched farther 1.20 m cold
receiver, no-release control, and three predeclared physically motivated
forward-push joint trajectories with one fixed-receiver negative; no
search/re-fit loop. The previous controller's close-reference spacing is
.969768 m.

| Candidate | Actual outcome |
|---|---|
| Near original controller + acquired cradle | Previous strict pass qualifies; airborne forward .04007 m, .108 s flight, 2.756 s exclusive bilateral catch, 8/8 pads both. Not longer pass. |
| Farther original controller | Release vx=.3703 m/s, vz=−.8230 m/s, no receiver contact; termination when ball z=.1375 m. |
| Same farther no-release | Ball remains held, no receiver contact, both robots 8 pads. |
| Far short forward push | Release vx=−.6261 m/s, vz=.7448 m/s; no receiver contact; 5 forbidden ticks and sender ends 4 pads. |
| Far longer forward push | Release vx=−.5094 m/s, vz=−.0693 m/s; no receiver contact. |
| Far longer push + higher receiver | Same backward release; no receiver contact. |
| Same higher receiver candidate + fixed-ready negative | Same backward release; no receiver contact. |

All seven scenarios had zero force-limit excess, zero respawns; no farther
receiver made even first anatomical contact. Failed cases may terminate at
ball z<.14 m before actual floor contact, as the original evaluator does;
zero floor ticks in those failures do **not** establish a stable airborne
catch. Near baseline retains the real catch and no forbidden contact.
The dominant measured obstacle is forward impulse: changing hand joint
targets to give forward hand reach did not guarantee forward ball release.
The existing .37 m/s release is too slow at its downward velocity to reach
the farther receiver. No candidate qualifies the new goal; no GPU run,
public runtime feature, policy promotion, or further broad tuning. This source-only report preserves the actual negative result.

Reproduce with the prior exact carry contract and MuJoCo dependency:

```sh
python -m training.humanoid_sports.g1_basketball_long_pass \
 --report /tmp/g1-long-pass-feasibility.json
```

All seven complete native outputs, initial source hashes, commands, solver
contacts, outcomes and limits remain in `feasibility.json`.
