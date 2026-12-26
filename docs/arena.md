# Practice benchmarks · Stationary basketball and racket drills

Open the [stationary basketball benchmark](https://robots.advay.ca/arena/basketball) from the Arena. The primary [humanoid Arena](https://robots.advay.ca/arena) is a separate [actual G1 practice gym](g1-basketball.md). This first sports task is a
single purpose-built, simulated shooting trainer with a motor-driven paddle.
It is not a basketball-playing humanoid or a full match. It needs no remote
service: the XML, browser physics, renderer and small policy ship with the site.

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

Choose [Badminton](https://robots.advay.ca/arena/badminton) in the Practice benchmark selector for a separate real racket/shuttle task. Its [training and physical scoring contract](../training/sports/BADMINTON.md) is distinct from basketball.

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
