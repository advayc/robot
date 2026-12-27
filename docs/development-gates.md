# Development milestones and qualification gates

> **Archived research criteria, revision `8943bbe`.** The gates below address independently balanced humanoids and physical drills. For current controls and measurements, see the [VLA simulator](research.md), [3v3 basketball](arena.md#half-court-game) and [badminton singles](arena.md#badminton). Basketball uses simplified player dynamics with inverse kinematics. Singles uses supported bodies and fixed grips. Their game scores do not establish free-base humanoid performance.

Robot is a browser simulation research project. A verified solver, attractive rendering, a scripted physical skill, an imported model's isolated inference, and a trained closed-loop sports policy are different milestones. Do not treat one as evidence for another.

| Area | Reproducible progress | What must pass before a stronger claim |
| --- | --- | --- |
| Learned robot movement | Opt-in matching ONNX policies for four small walker models, actual native held-outs and browser replay; official Go2 pose controls; G1 finite supported steps without a reset between two steps and separately attributed Unitree official learned velocity actor with matching physics/ABI. | Disturbed Go2/G1 movement, ball-aware learned walking, more robust learned skills and independent multi-terrain holdout; exact model/observation/action ABI and browser closed-loop validation. |
| Natural-language robot interaction | Existing VLA classes, composed commands, re-observed redirections and painted-marker keep-clear; separate official learned G1 bounded language/actual planar RGB marker feedback with conditional and measured-distance commands. | General learned G1 language/perception weights and semantic/safety constraints under new scenes. The planar symbolic bridge is not head-camera perception. Painted markings are not hard collision obstacles. |
| Physical humanoid sports | A calibrated scripted scaled G1 basketball shot, actual regulation-size-ball possession step and two-player reciprocal close basketball exchange, voluntary learned foam lane clearing, paired standard-size-volleyball experimental two-touch exchange, and experimental G1 wrist-racket badminton with weak held-out reliability. The stationary shot/racket mechanisms remain separate benchmarks. | Stable motion while possessing a ball, repeated real dribble/return, physically accurate regulation equipment and full court use; independent multi-agent rollout without ball respawns or teleports, real held-out scoring/contact chronology and recovery. No staged animation or prerecorded policy trajectory presented as live gameplay. |
| Learned sports and GPU training | Actual bounded NVIDIA T4 MuJoCo Warp probes and pilots; CPU CEM research, external pretrained Brunson native/WASM comparisons and failed actual T4 warm-start; measured finite one/two-cycle regulation-ball curriculum, full failure banks. | A reproducible improved policy with independent native and exact browser holdouts; report misses, force limits, reset behavior, actual CUDA execution, resource use, and the comparison against a fixed baseline. Numeric ONNX agreement alone does not imply sports rollout parity. |
| Training lab | Interactive explicit CPU/CUDA config, generated notebook, training checkpoints and report import; verified recorded results, not simulated training curves. | User-visible measured whole-body sports experiments and multi-stage curriculum, robust export/versioning and independent evaluation. |
| Flexible/deformable physics | Native and WASM conventional elastic/contact solver with recorded stiffness comparison. | Separate pinned, licensed NeDO or alternative learned solver experiment, equal physical task and accuracy/compute comparison. No current learned-physics claim. |
| Production browser and local launcher | Next static export, same-origin local assets and worker runtime; true independent extracted ZIP browser tests. | Every added route, source diagram, offline dependency, mobile layout and exact physical replay covered by current regression suite. Preserve legacy controls. |

## Release gate for a new sports skill

1. **Physical contract first.** Free-base bodies, sport-specific mass/size, real gravity, physical joint/contact control, explicit reset only. Check measured no-contact gravity and actual rebound rather than relying on XML labels. Camera/UI must accurately disclose scaled practice equipment and the 1× target or device slowdown.
2. **Native reproduction.** Positive nominal, matched baseline/negative, independent held-out variations. Require actual ball/hand/racket/foot contact, chronology, floor/net boundaries, force limits and recovered support. Preserve all failures, not just best examples. A calibrated finite practice skill is not regulation match play.
3. **Exact browser reproduction.** Validate model/actor hashes and ABI, execute actual MuJoCo WASM and ONNX where relevant, test repeat/reset/pause, holdout parity and mobile rendering. Keep research-only actors out of the live app if the closed loop diverges.
4. **Transparent training.** Attribute external source and license separately from our own results. Record real device, solver version, transitions, seed, raw logs/checkpoints and evaluated behavior. No silent CUDA fallback, weights with unclear rights, or claim of improvement without independent comparison.
5. **Honest demo.** Record the actual rendered solver and controls with independently sampled motion at 1× physical time where advertised. Clearly distinguish still UI dwell from motion, retain the native source/measurements, and do not imply a complete game from a practice experiment.

## Evidence

- [Movement and natural language](phase1-2-preview.md)
- [Official G1 model and steps](g1.md)
- [Bounded language and real rendered RGB](g1-grounded-language.md)
- [Separate attributed official learned velocity baseline](g1-official-velocity.md)
- [Basketball physical possession](g1-basketball-carry.md) and [measured timing](g1-basketball-timing.md)
- [Actual reciprocal basketball](g1-basketball-reciprocal.md)
- [Voluntary physical foam-ball footwork](g1-foam-dodgeball-defense.md)
- [Physical standard-ball volleyball](humanoid-pass.md)
- [Experimental G1 badminton research and failures](g1-badminton-research.md)
- [Badminton readiness and moving physical free-racket grip](g1-free-racket-grip.md)
- [Attribution, native/WASM dribble failures and actual T4 warm-start](brunson-dribble-research.md)
- [Finite regulation-ball dribble research](regulation-dribble-curriculum.md)
- [Compatible learned teacher and failed standing-volley](volleyball-learned-base.md)
- [Articulated hand compatibility and failed sports gates](articulated-volley.md)
- [Audited low-height physical double-tap research](volleyball-two-taps.md)
- [Whole-body volleyball reference PPO recipe](volleyball-reference.md)
- [Interactive training lab](training-lab.md)
- [Conventional deformables and future learned solver](deformables.md)

All work is simulation only; no command is sent to a physical robot.
