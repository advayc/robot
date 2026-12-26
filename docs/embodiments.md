# Unitree Go2 embodiment lab

Select **Go2** in the main simulator robot selector (direct entry: `/?robot=go2`).
The Go2 viewer and pose controls replace the ordinary instruction workbench in the
same page, navigation and theme. Switching to another robot stops the Go2 action,
settles its home pose and restores the normal language/learning workbench. The
model details route `/embodiments` uses the same controller and renderer. This is a
pose-only physical test, not an additional trained VLA robot. The **Go2** model
renders 13 actual MuJoCo link bodies with all 398,432 visual triangles from the
pinned official source and has 12 original torque actuators.

Use **Crouch** and **Stand** to run a two-second physics test (one-second
quintic transition and one-second settle); **Pause** freezes simulation time and
**Reset** settles the original home keyframe before resetting the display clock.
The inspector displays actual joints, target positions, applied torque,
height, tilt, and measured floor contacts of the four named feet.

## Model provenance and adaptation

- [Pinned Unitree Go2 in Google DeepMind MuJoCo Menagerie](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_go2)
- Original Unitree Robotics copyright and BSD-3-Clause text in
  `public/licenses/unitree-go2.txt`.
- The model retains the 19 position coordinates, 18 velocity coordinates,
  original inertias, collision bodies, motor force bounds, and 12 physical
  actuator-to-joint mappings. The runtime validates names, addresses,
  actuator transmission type, ranges and gear mapping against the generated
  manifest before running.
- The portable physics XML removes visual assets, retains collision shapes
  (inline hulls if necessary), adds the workbench ground plane and simulation
  timestep, sets the motor torque values to zero in the initial keyframe, and
  places the original visual meshes in a compressed body-local GLB.
  The original geometry and link mapping are preserved: the upstream model
  contains 33 visual geoms and 398,432 instantiated visual triangles; the browser
  checks the full triangle count and all 13 named body mappings before showing it.
  Four original material classes are visually calibrated for brushed metal,
  gray shell, dark polymer and white markings, with separate metalness and
  roughness. They are approximate PBR appearances, not a manufacturer's
  photogrammetric textures. The workbench uses a close responsive camera,
  common simulator metric floor and physically positioned foot/root contact
  shading from the live model, in addition to real mesh shadows.
- Offline checksums bind the physics model and visual asset to their manifest.
  The GLB contains no external assets.

The only controller is an explicit simulation PD pose regulator:
`tau = clip(Kp (q_target - q_actual) - Kd qdot_actual, torqueMin, torqueMax)`.
There is no joint-state teleportation after reset. Each control is in the
original motor's torque units and uses live state feedback. No policy training,
zero-shot VLA transfer, unsupported sports behavior, hardware connection or
manufacturer endorsement is implied.

## Rebuild the assets

In the repository root, install the MuJoCo/NumPy/SciPy/trimesh Python mesh
conversion requirements and the locked Node dependencies. Run:

```sh
python scripts/unitree_assets.py
node scripts/compress-unitree.mjs
npm run build
```

The generator fetches the exact revision in a sparse local cache, converts
visual and collision geometry, writes the manifest and copies the license.
The compressor preserves visual triangles, quantizes the compressed positions,
and updates the GLB checksum in the manifest. Run the compressor only after a
fresh generation (it converts material color space as part of compression).

## Evidence and boundaries

`node --import tsx --test tests/go2.test.ts` loads the **actual** generated
MuJoCo WASM model. The deterministic stand/crouch/return test measured:

| Metric                              | Result     |
| ----------------------------------- | ---------- |
| Home height following settle        | 0.259105 m |
| Crouch height                       | 0.174738 m |
| Returned standing height            | 0.257392 m |
| Peak tilt during transitions        | 0.0308 rad |
| Floor-foot contacts after each pose | 4 of 4     |
| Simulated transition time           | 4.00 s     |

The same tested fixed-control sequence also passed native MuJoCo 4.2.0. These
measurements are a pose-controller smoke test on one flat-floor scene, not a
walking, running, balance-recovery or hardware qualification. No claim is made
about unknown disturbances or terrain.

`CHROMIUM_PATH=/path/to/chromium node tests/go2-browser.mjs` (after build)
exercises the rendered web page with the actual browser physics engine,
asset load, joint table, pause/resume, controls, accessible interface and
mobile viewport. Network traffic is restricted to the local site.
`CHROMIUM_PATH=/path/to/chromium node tests/go2-workbench.mjs` additionally
checks the primary selection, complete mesh count, actual pose controls, camera
and theme, switching to an ordinary language-controlled body, returning to Go2
with a fresh settled state, and mobile layout.

The G1 and H1 official Menagerie models are compatible source candidates,
but are not added to the workbench until their own physical joint/actuator
contracts and an upright control path are verified. The next step is to add
this exact Go2 XML to the training ABI with torque actions instead of using
the existing position-controlled robot export unchanged, then establish
held-out locomotion and stationary transition qualifications before enabling
language-directed movement for this body.
