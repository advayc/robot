# Physical ball-state adaptive intercept research

[Measured independent summary](../reports/volleyball/adaptive-intercept/summary.json) · [Calibration and held-out raw bank](../reports/volleyball/adaptive-intercept/adaptive-bank.log)

A separate research-only follow-on to the [two physical upward taps](volleyball-two-taps.md), same original source-derived articulated model, actual original locomotion actor, Earth gravity, 5ms timestep and **uncalibrated experimental palm/ball pair**. No ball write after reset; no real hardware, production sport promotion, or learned policy claim.

Current second contact releases too laterally. Wrist-yaw trials lowered nominal horizontal velocity to .79 m/s with upward 1.31 m/s and recovery, but produced an actual wrist/body collision before floor, so they fail. Recentring the physical arm and wrist was tested with all negative evidence retained.

The next controller measures actual first ball release position and velocity; estimates descending interception at z1.22 m from Earth-gravity ballistic motion; adjusts the second arm target roll, pitch and timing within ±.22 rad and bounded timing. A separately seeded calibration bank of 9 contexts × seven bounded profiles selects a profile using strict recovery/to-floor collision gates and a measured lateral-speed penalty. It chose wrist orientation adjustments and observed-ball feedback coefficients `(2, -3, 1)`. This is a fixed contextual controller, not a trained PPO actor. The subsequent separately seeded independent 16 test contexts compare that controller against static second motion and the no-second control:

| Actual result | Adaptive | Static second | No second |
|---|---:|---:|---:|
| Strict two upward contacts, clean to-floor | 5/16 | 3/16 | 0/16 |
| Recovered | 11/16 | 11/16 | 7/16 |
| Median second horizontal speed, strict passes | 1.313m/s | 1.141m/s | — |
| Strict and second horizontal <1m/s, first <.5m/s | 1 | 0 | 0 |

The small gain in strict completions is not robust, and the lateral median is worse. No promotion. A local differential palm position/normal correction around the actual second trajectory gives one nominal clean and recovered second upward1.387m/s and horizontal1.293m/s; stronger combined yaw/normal corrections still fail physical recovery or hit wrist/body. Exact raw sweeps and source are preserved.

The next bounded physical optimization should select actual trajectory coefficients across calibration contexts only, penalize horizontal release and invalid/body contact while retaining full independent recovery and two-contact gates. It must not weaken the physics or treat near-contact, post-floor rebound, or simulated animation as success.
