# Paired G1 volleyball-style defensive contact drill

Open [Volleyball defense](https://robots.advay.ca/humanoid-defense) in
[Experiments](https://robots.advay.ca/research#sports). Two complete official Unitree G1
humanoids share one MuJoCo court (two free bases, 58 original position
actuators, 79 qpos, 76 qvel). They enter a stable guarded stance, a fixed
practice-ball hold constraint releases one soft passive ball, then both
recover upright. This is a bounded contact drill, not a full rally or team
match, learned locomotion, interception, targeting, or real robot actuation.

![Paired articulated humanoid defense](../public/media/diagrams/humanoid-defense.svg)

Edit the [Excalidraw source](../public/media/diagrams/humanoid-defense.excalidraw),
then run `python scripts/learning_diagrams.py humanoid-defense` to refresh the accessible SVG.

## Physics and evidence

`training/humanoid_defense/court.py` derives the single shared court from the
existing pinned, licensed G1 simulation source and conservative original
rubber-hand STL contact hulls. Both sets of original joints, servo gains,
control/force ranges, base and collision geoms remain intact. Ball-only
hand hulls preserve robot self-collision behavior and original wrist
collisions and add no finger actuators. The hull provenance and sampled
support-deficit measurement are recorded in
`public/embodiments/g1-hand-contact-hulls.json`. Official visual mesh
geometry is unchanged; team colors are visual tinting. The court posts and
top rail are physical; the grid net is a visual representation only.

Native CPU and browser WASM use the exact same court XML, fixed start poses,
0.002 s timestep and bounded scripted controller. Each guard/recovery
stage has a 1.5 s quintic ramp and 1.5 s settle. The stable defensive pose
bends both hips -0.30 rad, knees 0.60 rad, ankles -0.30 rad;
shoulder pitch -1.20 rad and elbow 1.00 rad. Larger shoulder raises failed
stability and are not provided. Recovery ramps from prior commanded guard
targets, rather than changing setpoints to the measured pose. The fixed
hold is disabled once; no ball position or velocity is written during the
trial. Hands, rail and floor contacts are read directly from MuJoCo.

Actual reference run:

- Settled heights 0.7916 m and 0.7916 m.
- Guard heights 0.7634 m and 0.7634 m, both feet throughout, peak tilt < 0.088 rad.
- Fixed-ball release: Blue left-hand hull contact at solver step 106
  (0.212 s after release), also right net post and floor contact.
- Both players return to 0.7915 m, 8/8 pads each, both feet supported.
- Original force limits held and no MuJoCo warnings occurred.
- Native and WASM match within 1e-5 m on end heights, exact hand-contact step.
  Repeated browser/WASM results are recorded by tests, not rendered animation.

The ball is not scored and is not a volleyball return. The experiment
does not establish robustness to other release locations, arbitrary
poses, untested mesh collisions, actual fabric/foam properties, or
whole-body locomotion. Physical robots are not connected.

## Reproduce

```sh
python -m pip install mujoco==4.2.0 numpy
python -m training.humanoid_defense.evaluate
node --import tsx --test tests/humanoid-defense.test.ts
npm run build
npm run test:humanoid-defense
```

The exact derived XML and reference report are in `public/humanoid-defense/`.
The browser independently checks source XML, derived model, GLB and hull
fingerprints; exports actual measured phase data after successful recovery.
