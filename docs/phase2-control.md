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

## Keep the conversation going

Choose **Browse all** for commands grouped by skill. The list reflects your robot and, for the quadruped, the servo layout. During a session it also shows up to five recent successful instructions. Reset, shuffle or change bodies to start a fresh conversation. A repetition reads the current camera again.

| Try this | What to watch |
| --- | --- |
| `Which is closer, red or blue?` then `face the other one` | The robot remembers both sides of the comparison. |
| `Is green behind you?` then `what about blue?` then `go there` | The second question checks blue against the same heading. Only the last request moves the robot. |
| `If red is within 40 cm, bow, otherwise sit` | A fresh camera reading selects one branch. |
| `Tap your rear left paw` then `now the other paw` | Quadruped and Spot shift onto the three supporting feet. Try `tap all four paws` or `stretch`. |
| `Crouch, wait two seconds, then stand up` | “Lie down” uses the same low crouch. The legs straighten before a walk. |
| `Watch blue for 10 seconds` | Drag blue in the viewer or map. The robot pivots in place. |
| `Follow blue from 15 cm away for 10 seconds` | On Quadruped, move the marker toward or away from the robot. It can back up to keep the gap. Try 80 cm on Spot. |
| `Bow at every marker from nearest to farthest` | Stops are ordered once by distance from the starting pose. The robot looks for each color again before moving. |
| `Repeat twice, turn right a quarter turn then wave` | The whole two-step sequence runs twice. |
| `Line up green, blue and red` | The arms work left to right from the original table view. They can use a temporary space to free an occupied pad. |
| `Pick up green`, `where is blue?`, `move it to the right of red` | A placement keeps the cube in the gripper as its subject. |
| `Pick up blue and place it on an empty pad` | The arm chooses the closest free pad it can reach and checks the cube and pad again before release. |
| `Build a tower, then unstack the cubes` | The arms remove the top cube before observing the next one. |

Tracking keeps the first selected color even if another marker becomes closer. Timed tracking accepts 1–30 simulated seconds and defaults to 12. It ends on a whole movement, so the last measured distance can differ from the request. `Stand 15 cm from red` aims for a fixed gap and ends when the robot settles. A question reads visible centers in the overhead image. Measurements and pad occupancy are estimates, and lower cubes can be hidden by a stack.

## While a robot is moving

- **Keep clear.** `Walk to red avoiding blue, then wave.` Move the blue painted marker between the robot and the red destination first. Both must remain visible with clear space around them. The planner computes a centerline around the blue area and replans after each gait chunk. It stops if the goal or exclusion marker is lost, the route is blocked in the observed area, or the robot makes no progress. For example the biped can visit red at (0.36 m, 0 m) with blue at (0.18 m, 0 m). Use the same ordering, repetition and conditional syntax as the existing commands.
- **Redirect.** While an ordinary command is running, edit the **Instruction** box and press **Redirect** (or Enter). This replaces the remainder of the plan after the current committed movement chunk or observation boundary. The robot keeps its pose and anything in its gripper. If paused, resume to start the new instruction. Starting it replaces the unfinished recording. Use **Stop** or submit “stop moving now” to interrupt immediately, even while paused. Redirection is unavailable during **Live demo** and isolated controller trials.
- In **Teach a routine**, give a short new cue and a routine such as `walk to red avoiding blue then wave`. The existing local classifier learns the cue; execution retains the constraint. Ordinary learned joint trajectories are still supported. The optional learned locomotion callback is restricted to motion skills; constrained routes continue to use calibrated component gaits until equivalent policy qualification exists.
- **Recovery.** If tracking is lost mid-route, the model may recover the target with up to two additional observations. It does not move using stale coordinates, switch the tracked color or teleport to recover. For a fallen robot, use Reset as before.

## Validation

`node --import tsx --test tests/phase2.test.ts` (or `npm test`) covers parsing, geometric exclusion and actual MuJoCo + ONNX paths. The real biped fixture achieved 0.081 m minimum center clearance and 0.012 m final destination error, with the subsequent wave completed. These are one reproducible synthetic camera fixture, not a robot-size clearance guarantee or field accuracy. Also tests transient target loss, bounded failed tracking and trained local alias behavior. `npm run build` then `node tests/phase2.browser.mjs` exercises the built app, including its model worker, WebGL camera and redirection. Set `CHROMIUM_PATH` if the default Playwright Chromium is not installed.

## Limits

The painted keep-clear marker is a virtual region, not a physical collider. Perception remains the network's existing six-color overhead RGB detections. There is no generalized object recognition, obstacle mapping, guaranteed safety, autonomous fall recovery, or real-world robot actuation here. A moving marker can change between observations, and unresolvable routes stop with a message. Long single gestures and manipulator actions finish their committed motion before redirection. No trained policy accuracy or GPU speed claim follows from these planning tests.
