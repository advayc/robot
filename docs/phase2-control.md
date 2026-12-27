# Language commands and motion planning

The [simulator](https://robots.advay.ca/) uses the [shared ONNX policy](research.md) to identify skills, visible targets and ordinary motor choices. The planner adds spatial constraints for Biped, Quadruped and Spot. The separate [G1 walking experiment](g1-grounded-language.md) uses a different command set and camera.

## Type or speak

The microphone appears when the browser offers speech recognition in a secure context. Tap once to listen in English. A final transcript runs through the same planner as typed text. An interim transcript never triggers a movement. Tap again, edit the command, switch robots or leave the page to cancel. If the microphone is unavailable, enter the instruction with the keyboard. The browser may use an online recognition provider.

## Combine movements

| Body | Command | Behavior |
| --- | --- | --- |
| Biped | Walk to red while waving with your left hand | Combine the walking targets with an arm gesture until the marker is reached. |
| Quadruped | Walk a square with 10 cm sides, then bow | Take four measured legs with quarter turns. The six-servo version can also wag its tail. |
| Spot | Inspect the nearest marker, then offer your right paw | Approach the marker, pause for inspection and shift weight to lift a paw. |
| Twin arms | Swap the red and blue cubes, then park both arms | Use temporary space to clear one cube before moving the other, then return both arms to rest. |

The [planner](../src/model/routines.ts) recognizes supported combinations and checks the underlying model skill before execution. The routines use existing actuators and can be saved as cues. [Command checks](../tests/commands.test.ts) cover phrasing and [simulation tests](../tests/simulation.test.ts) measure motion and object placement.

## Try it

- **Keep clear:** `Walk to red avoiding blue, then wave.` Move the blue painted marker between the robot and the red destination first; both must remain visible, with clear space around them. The planner computes a centerline around the blue area and replans after each gait chunk. It stops if the goal or exclusion marker is lost, the route is blocked in the observed area, or the robot makes no progress. For example the biped can visit red at (0.36 m, 0 m) with blue at (0.18 m, 0 m). Use the same ordering, repetition and conditional syntax as the existing commands.
- **Redirect:** While an ordinary command is running, edit the **Give an instruction** box and press **Redirect** (or Enter). This replaces the remainder of the plan after the current committed movement chunk or observation boundary. It does not reset the robot or carry state. If paused, resume first. The old interrupted recording is not offered for export; the new command starts its own recording. Stop remains immediate. Redirection is unavailable during **Live demo** and isolated controller trials.
- In **Teach a routine**, give a short new cue and a routine such as `walk to red avoiding blue then wave`. The existing local classifier learns the cue; execution retains the constraint. Ordinary learned joint trajectories are still supported. The optional learned locomotion callback is restricted to motion skills; constrained routes continue to use calibrated component gaits until equivalent policy qualification exists.
- **Recovery:** If tracking is lost mid-route, the model may recover the target with up to two additional observations. It does not move using stale coordinates, switch the tracked color or teleport to recover. For a fallen robot, use Reset as before.

## Validation

`node --import tsx --test tests/phase2.test.ts` (or `npm test`) covers parsing, geometric exclusion and actual MuJoCo + ONNX paths. The real biped fixture achieved 0.081 m minimum center clearance and 0.012 m final destination error, with the subsequent wave completed. These are one reproducible synthetic camera fixture, not a robot-size clearance guarantee or field accuracy. Also tests transient target loss, bounded failed tracking and trained local alias behavior. `npm run build` then `node tests/phase2.browser.mjs` exercises the built app, including its model worker, WebGL camera and redirection. Set `CHROMIUM_PATH` if the default Playwright Chromium is not installed.

## Limits

The painted keep-clear marker is a virtual region, not a physical collider. Perception remains the network's existing six-color overhead RGB detections. There is no generalized object recognition, obstacle mapping, guaranteed safety, autonomous fall recovery, or real-world robot actuation here. A moving marker can change between observations, and unresolvable routes stop with a message. Long single gestures and manipulator actions finish their committed motion before redirection. No trained policy accuracy or GPU speed claim follows from these planning tests.
