# Robot · résumé bullets

- Built a browser-based robotics simulator with TypeScript, Three.js, MuJoCo and ONNX Runtime Web, using one vision–language–action policy to control four robot bodies through typed and spoken commands.
- Developed camera-guided navigation and manipulation tests across five robot configurations, passing 300 seeded trials within position and heading tolerances. The base model identified the skill and targets in 94 of 100 held-out instructions.
- Trained a basketball rebound controller on an NVIDIA Tesla T4 that reduced mean interception error from 48.83 cm to 4.30 cm across 16,384 held-out jumps. Integrated it into a six-player, 120 Hz simulation.
- Built a two-player badminton simulator with eight stroke drills and trained a jump-smash controller on 5,385 simulated strikes, reducing mean shuttle velocity error from 0.95 to 0.21 m/s against a fixed swing on 128 fresh feeds.

## Evidence

[Language and camera trials](validation.md) used known tasks in varied scenes. The language score measures interpretation before execution. The [rebound test](../training/half_court/rebound-report.json) measured isolated jumps against a fixed push. The [jump-smash comparison](../reports/sports/badminton-learning/rally/smash-evaluation.json) measured velocity after impact. Peak vertical contact force rose from 2,618 N to 2,623 N. The [sports guide](arena.md) describes the simplified basketball bodies and supported badminton players.
