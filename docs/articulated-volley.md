# Articulated G1 receive/set research

![Articulated-hand physics qualification](../public/media/diagrams/articulated-volley.svg)

[Editable Excalidraw](../public/media/diagrams/articulated-volley.excalidraw) · [Physical model](../reports/volleyball/receive-set/articulated-court.xml) · [Native actor compatibility](../reports/volleyball/receive-set/articulated-compatibility.json) · [Actual WASM parity](../reports/volleyball/receive-set/articulated-wasm.json) · [Matched finger contact trials](../reports/volleyball/receive-set/dexterity-contact.json) · [All research sweep summary](../reports/volleyball/receive-set/sweep-summary.json)

This is a **new simulation-only hybrid source model**, not the existing validated rubber-hand G1, a regulation-ready set, or a learned hand policy. The official Unitree learned 98→29 velocity actor remains unchanged. New finger mechanics make this a distinct model; previous exact robot-state equivalence does not transfer automatically.

## Actual licensed articulated palm/finger geometry

Source: [Google DeepMind MuJoCo Menagerie Unitree G1 with hands](https://github.com/google-deepmind/mujoco_menagerie/blob/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1/g1_with_hands.xml), exact revision `0b8773ab17a2472e819ac366cd9f73d4df352435`. The source MJCF blob `fddc797985ccca1ab50d40ca70d7a2222c930595` and [BSD-3-Clause license](../reports/volleyball/receive-set/LICENSE) blob `62637c8d1416c57ef1aafdf0d4867502e96b9164` are preserved verbatim. All 14 palm/finger collision mesh files were read from that exact public revision. The thumb-1 link retains the actual source collision box. Mesh collision approximations use actual source binary STL extreme vertices, with 1,536 Fibonacci directions plus six axes and 3,072 distinct rotated audit directions. Worst sampled support deficit **0.299 mm**, not an exact all-direction guarantee or a full visual mesh. The source blob SHAs, triangle counts, retained vertices and sampled support losses are recorded in `articulated-hulls.json`.

Only the old rubber-hand collision geometry and its wrist inertials are replaced by the source articulated palm/finger inertials and link hierarchy. Original learned model lower-body and arm articulation, learned actuator gain and force limits, separate ball court geometry, Earth gravity and 5 ms timestep stay unchanged. Each new finger joint keeps its official axis, limits, armature and friction loss. Source per-finger position servos (kp500, dampratio1, explicit source force limits) are independently commanded; the original actor receives the exact named 29 relative joint positions, 29 joint velocities and 29 previous applied actions. It does not observe or issue the 14 finger actions. Native 57 qpos, 55 qvel, 43 actuators including free ball, with 29 actor motor channels and 14 independent finger motors. Total simulated robot mass increases from **33.341142 kg to 34.3942352 kg**.

The source-derived model completes all six original eight-second learned velocity commands upright with no solver warnings or robot-ball collision while the ball is parked. Ground-contact support is 99.5–99.75%, original force limits remain intact, and actual faster walking travels 7.324 m in eight seconds. Actual MuJoCo WASM and ONNX Runtime Web independently repeat all six commands with the split 29/14 actuator contract: maximum native/WASM final pelvis displacement difference **1.1361 μm**. These are six measured compatibility commands, not exact equivalence to rubber-hand physics, trained finger behavior, or production browser visual qualification.

## Contact is real; a volleyball set is not yet solved

The previous rubber-hand physically prepared model had 12/54 broad simultaneous arm poses within the tilt/height gate, but many drifted; tested timed bilateral/single-arm and Jacobian feedback schedules. Some actual upward deflections reached 1.55 m/s, but were not clean two-release sets with recovery, prior-foul exclusion and repeatable evidence. The new articulated-hand model initially rejected 54/54 high simultaneous arm preparation candidates. Slower staggered low preparation passed 11/24; a wrist-oriented sweep passed 9/32. Large upper-arm changes can exceed this locomotion actor's balancing envelope even though nominal locomotion passes. In the final smaller wrist-oriented contact bank, 28/28 recovered, but the highest measured post-contact vertical velocity was **−0.296 m/s**. Do not label these a set or train blindly on the failed teacher.

A separately seeded 12-case low-hand contact experiment now gives **12/12 true palm/index contacts with active finger commands, and 12/12 with matched fixed fingers**. All are non-overlapping passive ball initializations, actual collision solver and original physical robot motion, no ball writes after reset. Actual maximum finger joint excursion is 1.40674–1.41561 rad with active servos versus ≤0.000113 rad fixed. Ground support remains 100% throughout the three-second probe, and all recover upright. Matched first-release velocity vectors differ by 0.0054–0.2139 m/s; active releases still point down. This validates real finger movement and contact, **not a meaningful sports skill advantage**. No case meets the defined two-separated-upward-release set gate.

Raw exploratory sweep outputs (including failures) and their exact parameter scripts are included in `reports/volleyball/receive-set/sweeps` and `scripts/volleyball_research`. New high-arm controls need better physically qualified balance-aware preparation and release geometry before GPU PPO, followed by independent disturbed contact, receive, set, jump and full-height game gates. The regulation court remains separate. No remote or physical robot actuation.

```bash
python -m training.volleyball_residual.articulated_hands --policy-dir public/policies/unitree-g1
python -m training.volleyball_residual.dexterity_probe --policy-dir public/policies/unitree-g1 --heldout 12
G1_POLICY_DIR=public/policies/unitree-g1 node --import tsx --test tests/articulated-volley-compatibility.test.ts
# Optional independent source STL support audit, with local exact source assets:
python -m training.volleyball_residual.articulated_hull_audit \
  --assets /path/to/pinned/unitree_g1/assets --out /tmp/audit-hulls.json
```

To replay an exploratory bank, run from repository root, with `PYTHONPATH=.` and `ROBOT_G1_POLICY_DIR=public/policies/unitree-g1`; each script writes its raw trials to stdout. These are bounded native research runs, not GPU training or portable browser features.
