# Earlier experiments

The [experiment archive](https://robots.advay.ca/research#archive) opens the original labs. The [current games](arena.md) have separate controllers. Each result below applies to its own model, starting conditions and success criteria.

## Locomotion and language

| Experiment | What the result covers |
| --- | --- |
| [Continuous walking](phase1-2-preview.md) | Optional PPO control on selected walker skills, plus camera feedback, redirection and obstacle avoidance. |
| [Go2 and G1 poses](embodiments.md) | Standing and posture changes on the articulated Unitree models. |
| [G1 velocity tracking](g1-official-velocity.md) | An attributed, frozen walking policy and its browser implementation. |
| [Grounded G1 commands](g1-grounded-language.md) | Movement limits, visibility checks and language tests for a separate walking policy. |
| [Recovery benchmark](embodiment-recovery-benchmark.md) | Matched disturbances across four stationary controllers. |
| [Training lab](training-lab.md) | Recorded training, checkpoint selection and independent trials, including unsuccessful runs. |

## Possession and passing

- [G1 basketball contact](g1-basketball.md), [timing](g1-basketball-timing.md) and [carry](g1-basketball-carry.md) test hand contact, release and supported stepping. They use the articulated model. The [3v3 game](arena.md#half-court-game) uses lighter player dynamics.
- [Reciprocal passing](g1-basketball-reciprocal.md) follows one ball between two robots. [Dribble research](brunson-dribble-research.md) documents the source policy and a follow-up training run that performed worse.
- [Volleyball defense](humanoid-defense.md) and [two-touch passing](humanoid-pass.md) evaluate separate contact tasks. [Motion tracking](volleyball-reference.md) and [the walking baseline](volleyball-learned-base.md) describe the earlier learning experiments.

## Racket and ground contact

- The [stationary return](../training/sports/BADMINTON.md), [wrist-mounted racket](g1-badminton-research.md), [free grip](g1-free-racket-grip.md) and [free-racket strike](g1-free-racket-strike.md) each isolate one part of a return. The [side-on experiment](g1-badminton-side-on.md) separates approach and stroke tests. [Supported singles](arena.md#badminton) keeps a single shuttle in play.
- [Table tennis](g1-table-tennis-research.md), [soccer](g1-soccer-physical-ground-skills.md) and [dodgeball](g1-foam-dodgeball-defense.md) preserve the scored tasks, misses and relevant model limits.
- The [stationary shooting benchmark](../training/sports/README.md) uses a motorized paddle. [Deformable objects](deformables.md) use a conventional finite-element simulation.

See the [evidence map](phase-evidence-map.md), [qualification notes](final-qualification-notes.md) and [development gates](development-gates.md) for the tests that failed or remain incomplete. The [previous project log](https://github.com/advayc/vla-sim/blob/97bc84f3fd151eb66a538a3f6415edd6c67ea9f1/README.md) preserves the detailed chronology and figures.
