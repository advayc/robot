# Phase 2 · bounded language control

This iteration extends the existing browser VLA. The original ONNX policy still supplies the skill prediction, visible object centers and ordinary motor choices. The new planner combines that perception with explicit spatial constraints; it is not a general-purpose language or RGB-D model.

## Try it

- **Keep clear:** `Walk to red avoiding blue, then wave.` Move the blue painted marker between the robot and the red destination first; both must remain visible, with clear space around them. The planner computes a centerline around the blue area and replans after each gait chunk. It stops if the goal or exclusion marker is lost, the route is blocked in the observed area, or the robot makes no progress. For example the biped can visit red at (0.36 m, 0 m) with blue at (0.18 m, 0 m). Use the same ordering, repetition and conditional syntax as the existing commands.
- **Redirect:** While an ordinary command is running, edit the Instructions box and press **Redirect** (or Enter). This replaces the remainder of the plan after the current committed movement chunk or observation boundary. It does not reset the robot or carry state. If paused, resume first. The old interrupted recording is not offered for export; the new command starts its own recording. Stop remains immediate. The guided demo is not editable.
- **Teach:** In Teach, give a short new cue and a routine such as `walk to red avoiding blue then wave`. The existing local classifier learns the cue; execution retains the constraint. Ordinary learned joint trajectories are still supported. The optional learned locomotion callback is restricted to motion skills; constrained routes continue to use calibrated component gaits until equivalent policy qualification exists.
- **Recovery:** If tracking is lost mid-route, the model may recover the target with up to two additional observations. It does not move using stale coordinates, switch the tracked color or teleport to recover. For a fallen robot, use Reset as before.

## Validation

`node --import tsx --test tests/phase2.test.ts` (or `npm test`) covers parsing, geometric exclusion and actual MuJoCo + ONNX paths. The real biped fixture achieved 0.081 m minimum center clearance and 0.012 m final destination error, with the subsequent wave completed. These are one reproducible synthetic camera fixture, not a robot-size clearance guarantee or field accuracy. Also tests transient target loss, bounded failed tracking and trained local alias behavior. `npm run build` then `node tests/phase2.browser.mjs` exercises the built app, including its model worker, WebGL camera and redirection. Set `CHROMIUM_PATH` if the default Playwright Chromium is not installed.

## Limits

The painted keep-clear marker is a virtual region, not a physical collider. Perception remains the network's existing six-color overhead RGB detections. There is no generalized object recognition, obstacle mapping, guaranteed safety, autonomous fall recovery, or real-world robot actuation here. A moving marker can change between observations, and unresolvable routes stop with a message. Long single gestures and manipulator actions finish their committed motion before redirection. No trained policy accuracy or GPU speed claim follows from these planning tests.
