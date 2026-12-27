# Arena

The sport switcher opens two single-player drills. Each runs locally in MuJoCo. Drag to orbit, select **Grip** to follow the hands, or choose **½ speed** before starting. Slowing playback keeps the same physics timestep and scoring rules.

## Basketball

[Basketball](https://robots.advay.ca/arena) uses the free-base, 29-servo G1 with rigid rubber hands. A pose search and physical settling produced the initial two-handed hold. The ball center starts 0.99 m above the floor, 0.26 m in front of the robot. A local cross-entropy search in MuJoCo fitted the joint excursions and timing in [set-shot.json](../src/arena/humanoid/set-shot.json).

The [controller](../src/arena/humanoid/set-shot.ts) bends the knees, drives through the hips, extends the elbows and rolls the wrists. The guide arm relaxes first. Ankle feedback counters drift. Only servo targets change after reset. The 20 cm ball flies freely toward a 1.05 m practice hoop.

In the browser solver both styles kept contact with both rubber hands through the 0.6 s setup. Set shot reached 1.45 m and High arc reached 1.62 m. Both cleared the rim on the way down and recovered on all eight foot pads. These are repeatable shots from a fixed setup. The [earlier lift](g1-basketball.md) has separate test results.

## Badminton

[Badminton](https://robots.advay.ca/arena/badminton-return) starts with an 88 g racket already in the fingers. A 0.76 s preparation brings the racket up and away from the hip before the feed. The original Unitree balance actor runs at 50 Hz. The [forehand](../src/arena/side-on-badminton/physics.js) adds joint offsets fitted to the racket position, face angle and speed at contact. The free arm counters the swing, then the arms settle back into guard. The simulation advances at 2,000 Hz.

The standard forehand cleared the net by 25.9 cm. On the twelve selectable variations used during tuning, the G1 retained the racket for all three seconds and recovered in every case. Eleven returns were legal. Lob 06 landed on the near side. **Hold still** missed the standard feed. The [original trial records](g1-badminton-side-on.md) describe the earlier stroke.

The grip camera uses the articulated wrists, palms and fourteen finger links from the [pinned Unitree G1 model](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1). Each mesh tracks its simulated body. The feather skirt and string pattern follow the measured shuttle and racket poses. Rebuild the visual asset with `python scripts/g1_hand_assets.py` after installing the project dependencies. The [Unitree license](../public/licenses/unitree-g1.txt) covers these meshes.

## Verification

Run `node --import tsx --test tests/humanoid-arena.test.ts tests/side-on-badminton-core.test.ts` to check contact, release, scoring, grip and recovery. The tests also replay the earlier controllers separately so their historical results stay reproducible.

## Archived stationary shooting benchmark

The [stationary benchmark](https://robots.advay.ca/arena/basketball) remains available by direct link. Its motor-driven paddle shoots a ball under local browser physics.

![Editable sports shooting state machine](../public/media/diagrams/arena-shot.svg)

[Open the editable Excalidraw file](../public/media/diagrams/arena-shot.excalidraw).
Regenerate the identical SVG and editable diagram with
`python scripts/arena_diagram.py`.

## What actually happens on a shot

- **Reset** recreates the same arm, free ball and static collision world. Range
  sets the hoop's fixed position for that attempt; it cannot move mid-shot.
- **Manual / learned action**: set normalized motor force from 0 to 1 (0–130 N
  before joint/solver effects). The learned CEM contextual-bandit policy takes
  the exact hoop distance and chooses one bounded action. The browser verifies
  the policy's model SHA-256, observation, action and scoring contract.
- **Physics:** MuJoCo steps the 0.002-second model. The slide motor stops driving
  when its extension reaches 0.38 m. The paddle must actually contact the free
  ball to qualify; the source does not set the ball's position or velocity
  during the shot. Rim capsules, backboard and floor collide with the ball.
- **Scoring:** at the first downward crossing of the 2.15 m hoop plane, the
  browser interpolates position between consecutive physics steps. A make needs
  paddle contact and center distance ≤ 0.157 m (the conservative clear opening
  after accounting for the rim tube and ball radius). The first floor landing
  or 3-second time limit also stops scoring. A scored attempt earns 2 points.
  Exactly one result is logged per completed attempt. The scene continues for
  another 0.8 s purely to show the physical aftermath; nothing can re-score.
- **Rendering:** Three.js reads each MuJoCo geom's world position and orientation.
  The hardwood markings, seam texture, net cords and cosmetic robot panels are
  visual only; the depicted net doesn't collide with the ball. The trajectory
  is sampled from actual simulated basketball positions.

The simplified court is purpose-designed for simulation and is smaller than
regulation basketball. The hoop-height, distance, motor and ball parameters
are task-specific. The local coach grammar supports manual/learned shooting,
distance, pause/resume and resets. It rejects unsupported instructions rather
than claiming open-ended natural language understanding.

## Other sport modes

Open the [stationary badminton benchmark](https://robots.advay.ca/arena/badminton) directly for a separate real racket/shuttle task. Its [training and physical scoring contract](../training/sports/BADMINTON.md) is distinct from basketball.

## Supported vs planned

| Available now | Not yet supported |
|---|---|
| Real basketball shooting and collision scene | Full regulation court and rules |
| Bounded motor and learned one-action policy | Whole-body passing, catching, dribbling, dunking |
| Manual / learned attempts, 2-point scoreboard, reset | Dodgeball, soccer and other sports |
| Local structured coach commands | General VLA sports coaching, opposition, team tactics |
| Responsive offline browser court, slow motion, camera views | Multi-agent training, self-play and tournaments |

The pretrained basketball policy is independent of the existing locomotion and
language VLA models. The browser uses MuJoCo WASM and simple local policy
evaluation; it does not run CUDA training. See the [sports training documentation](../training/sports/README.md)
for the native MuJoCo CPU and CUDA/Warp workflow and exact separate measured results. The shipped CPU-trained policy passed 60/60 independent CPU holdouts and 12/12 in a separate real Tesla T4 evaluation. A bounded GPU-trained pilot was worse than constant power on its 12-case holdout (9/12 versus 10/12 on both CUDA and CPU), so its coefficients are retained only as research evidence and do not replace the bundled policy.
