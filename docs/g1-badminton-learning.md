# Physically gated G1 badminton learning research

These archived trials cover the [wrist-mounted racket](g1-badminton-research.md)
and a separate locomotion actor. See [Forehand](forehand-training.md) for
the later free-grip model and [singles](arena.md#badminton) for the game.

The [standing return](https://robots.advay.ca/arena/humanoid-badminton)
uses the original G1 sports model with a 2 ms timestep.
The separate official velocity actor is pinned to Unitree's Apache-2.0
98-observation/29-action pretrained reference (source commit
`9f77178c50d4276d9649689c4901b450a4069bb6`, actor SHA256
`2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28`).
It uses its verified 5 ms physical solver timestep, 20 ms policy ABI,
source force/PD limits, and canonical asset/notice files in
`public/policies/unitree-g1`. These are **different physical models**:
do not transfer a trained checkpoint or pose contract silently between them.

## 2 ms standing return research

A teacher predicts an incoming shuttle intercept from the actual measured
position/velocity using gravity and quadratic drag, creates physically
bounded racket servo proposals by kinematics, and scores each candidate
by an actual complete MuJoCo episode. No simulated ball position is
written after reset. Every candidate attempt and failure is retained.
This is online physical search, not a trained single-pass policy.

| Experiment | Independent results |
|---|---:|
| Initial teacher pilot, narrow | 4/4 legal + recovered |
| Initial teacher pilot, medium | 1/4 legal + recovered |
| Denser narrow teacher, 24 training contexts | 23/24 legal + recovered (280 physical queries) |
| Denser narrow teacher, 12 fresh independent contexts | 12/12 legal + recovered (69 physical queries) |
| Prior fixed controller, same student holdout | 5/24 legal + recovered |
| Actual CPU MLP distillation | 3/24 legal + recovered |
| Learned nearest exemplar | 7/24 legal + recovered |
| Learned exemplar + kinematic feedback | 7/24 legal + recovered |
| Actual 50 Hz analytic feedback, narrow | 4/24 legal + recovered |
| Same analytic controller, medium | 2/12 legal + recovered |
| Same analytic controller, broad | 1/12 legal + recovered |

The physical teacher is useful in the narrow band, but needs multiple
simulation queries and did not generalize to wider medium contexts in
the pilot. The learned single-pass policies fail the independent
release gate, despite upright recovery on all 24 student trials.
The analytic feedback test controls actual racket center and normal
via the robot's site Jacobian, not a visual trajectory; it remains
insufficiently accurate. It recovered upright on all 48 independent
trials, while legal returns remain rare.

`reports/sports/badminton-learning/` includes full physical attempt
banks, summaries, and negative outputs. The pilot used the original
fixed candidate family and random refinement; the subsequent denser
teacher uses online elite proposals after the initial deterministic
family. Recorded actions are exact and replayable, regardless of
proposal strategy. Rejected checkpoints remain research-only and are
not installed in the public site.

### Reproduce the narrow teacher, actual CPU or CUDA optimizer

```sh
python -m training.humanoid_badminton.generate_teacher \
  --stage narrow --train 24 --gate 12 --budget 48 --workers 2 \
  --train-seed 18344 --gate-seed 197331 --output teacher-narrow.json
python -m training.humanoid_badminton.train_student \
  --teacher-report teacher-narrow.json --output student-evaluation \
  --device cpu --stage narrow --epochs 180 --eval-per-band 24 --eval-seed 183721
```

Replace `--device cpu` by `--device cuda` only on an actually available
CUDA runtime. No silent CPU fallback. MuJoCo physics remains native CPU
in this implementation; PyTorch neural optimization is the part that
uses the requested device. The existing CPU run is not GPU evidence.
Training refuses incomplete reports, overlapped contexts, incorrect
model hashes, inadequate independent teacher performance, or insufficient
qualified training examples. The 75% independent student legal-return
and 95% recovery gate is intentionally not fulfilled by the recorded
student. Browser/WASM parity has not been tested for these new controls.

## 5 ms exact external locomotion actor with physical wrist racket

The original actor without residual commands qualified all 3 fixed
and 8/8 independently randomized physical move-then-stop attempts
with the 88 g racket attached, actual foot-support swings, Earth
gravity, physical racket/floor contact masks and actual 5 g shuttle.
The used source actor is external and attributed, not trained here.
This qualifies unloaded footwork only; it does not establish good
arm posture during sports, gait while striking, or sports success.

Naive arm override and bilateral counterbalancing did **not** qualify.
An initial small CPU PPO experiment (1024 real 50 Hz policy steps)
finished 0/8 independent readiness qualification, all recovered but
mean arm error approximately 0.248 rad. The historical v1 analytic
teacher tracked angles to about 0.037 rad but failed recovery on all
eight due heading/position drift; v2 tracked angles to about 0.016 rad
but caused even worse 5–6 m unintended travel. These outcomes are
retained, not claimed as successful training.

`official_residual_env.py` now provides a 150-observation, 29-action
residual environment. The official 98-observation actor remains
unchanged, actual source actuator order is mapped by joint name,
zero residual is the original actor output. The remaining observations
include last residual, shuttle flight context (or readiness progress),
actual racket center/normal, goal, support contacts and stage.
A small staged readiness transition after actual original-actor
movement and settling is separately gated before any increase in
readiness fraction. The separate strike stage uses actual physical
shuttle state and contact/landing events; do not deploy it before a
qualified readiness/strike teacher and fresh independent tests.

```sh
python -m training.humanoid_badminton.probe_official \
  --output official-footwork.json --random-trials 8
python -m training.humanoid_badminton.official_ready_teacher \
  --fraction .10 --output ready-teacher.json
python -m training.humanoid_badminton.distill_ready \
  --teacher-report ready-teacher.json --output ready-student --device cuda
```

The final command refuses a failed independent readiness teacher gate.
`train_official_ppo.py` similarly gates on the exact actor-with-tool
independent physical footwork report, uses bounded real CPU MuJoCo
rollouts and a commanded CPU/CUDA PyTorch optimizer, and rejects
larger posture fractions without a prior qualified native checkpoint.
These are research mechanisms, not a qualified learned sports match.
No new CUDA execution or browser deployment has occurred.

![Editable physical learning gates](../public/media/diagrams/g1-badminton-learning.svg)

[Excalidraw source](../public/media/diagrams/g1-badminton-learning.excalidraw)

### First native learned post-settle stage

After the v1/v2 direct posture override failures, v3 explicitly uses the
untouched official actor for the initial physical movement to a target
and then settles. Only after 5.5 seconds does it apply a small arm
residual. The 10% fractional posture teacher passed 8/8 independent
movement + arm tracking + recovery goals. Twelve distinct teacher
data episodes physically passed and yielded 1,500 actual post-settle
50 Hz observation/action samples. CPU PyTorch 2.6.0 trained a neural
residual for 90 epochs and it passed all **12/12 fresh independent
physical evaluation goals**, with mean absolute arm error approximately
0.011 rad. The learned phase receives no teacher actions during
evaluation; prior physical locomotion is still the external actor.
This is a tiny fractional arm posture only: the racket remains near
0.188–0.191 m height, not a raised strike, so it does not establish
simultaneous learned arm/footwork, contact or gameplay. The qualified
native numeric checkpoint and full report remain explicitly research
artifacts, not a browser runtime policy.

The 20% analytic teacher also achieved 8/8 fresh independent goals.
Further learned stages require an immediately preceding independently
qualified learner. The updated PPO implementation warms up the actual
robot under original-actor physics and only optimizes the post-settle
residual, then evaluates every episode from its original cold initial
state. It records physical warm-up failures and steps separately. CPU
PyTorch optimization is actual; CUDA execution of this new curriculum
remains future work, not claimed.

### Further native stage results and stronger functional gate

The 20% teacher and neural post-settle residual passed 8/8 and 12/12
independent readiness goals respectively, with mean arm error
0.083–0.089 rad. On a separate fresh 12-goal diagnostic of the exact
checkpoint and matching right/left action mask, all 12 also passed
the stronger **actual 3D racket pose, height and worst-joint gate**:
racket pose error 0.169–0.176 m, actual height 0.175–0.178 m versus
the target 0.202–0.205 m, worst joint error approximately
0.221–0.232 rad. This is still a low racket posture, not ready to hit
a regulation-height shuttle.

The 30% residual passed the earlier 12/12 mean-angle/target/recovery
criterion, but a new fresh diagnostic rejected **all 12/12 functional
reach attempts**: actual racket remained about 0.180 m, actual 3D pose
error 0.284–0.300 m and worst joint error 0.383–0.393 rad. The 30%
numeric checkpoint is explicitly marked mean-gate-only and rejected
for functional advancement. The 40% analytic teacher also failed
all 8 independent recovery trials and no further learned stage was
advanced. A larger PPO readiness stage now requires a prior exact
functional report, not just mean tracking, and uses actual racket
reach/worst joint error in its reward and independent evaluation.
It physically warms up the external actor, then learns bounded
whole-body corrections only after settling.

The actual learned action-proposal ranking experiment also failed
its narrow independent qualification. A CPU neural ranker trained on
all 280 teacher candidate attempts (23 physical positives), then
evaluated 24 new contexts using six genuine physical planning
queries at most, followed by a separate cold execution. The learned
ranker achieved 8/24 legal returns (116 physical queries, 4 first
attempts legal) versus the unlearned candidate order 13/24 (92
queries, 7 first attempts legal). No learned ranker or planning
policy is installed in the browser.

This actor study qualified **native small post-settle arm readiness**
and unloaded footwork. It left raised-racket readiness, reactive whole-body
striking, wider-context returns, sustained rallies and browser parity open
for this controller.

The exact 10% learner also passed all 12/12 new independent stronger
functional diagnostics: actual racket height 0.188–0.192 m, goal
height 0.199–0.200 m, 3D position error approximately 0.025–0.035 m,
worst arm-joint error approximately 0.027–0.032 rad. This is real
small posture tracking, not a useful raised badminton stroke.
Future larger distilled stages now require this same independently
measured functional report and checkpoint hash, rather than mean
tracking alone.

The further unconstrained post-settle CPU PPO (6,144 actual learned
policy steps) failed 0/12 functional and recovery qualification. Frozen
anchor correction PPO preserved all 12/12 recovery on paired fresh
goals and reduced mean actual racket reach error from 0.3064 m to
0.2892 m, worst joint error 0.4924→0.4672 rad, but both anchor and
learned correction still qualified 0/12 functional trials. The
anchored run used 81,776 actual solver steps including source warmups.
A measured analytic correction teacher also failed independent
0/12 recovery/functional qualification. **Do not consume CUDA credits
merely by repeating these unqualified trials.** The no-fetch source
bundle and bounded CUDA runner are provided for later qualified work;
the runner verifies a prior functional checkpoint, actual CUDA
parameters/Adam moments, CUDA optimizer event time, paired physical
baseline/holdouts, real policy/physics counts; CUDA has not actually
been run for this task.

The next independent actual physical progress uses the separately
licensed articulated-hand model and free racket, not a welded tool.
See [genuine free-racket moving grip](g1-free-racket-grip.md).

Separate [physical free-racket active shuttle contact](g1-free-racket-strike.md) research now independently qualifies contact, not a legal return.
