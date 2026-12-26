# Paired G1 volleyball practice pass

![Paired physical volleyball pass](../public/media/diagrams/humanoid-pass.svg)

[Editable Excalidraw scene](../public/media/diagrams/humanoid-pass.excalidraw) · [Native report with every held-out case](../public/humanoid-pass/report.json) · [Exact reset/controller](../public/humanoid-pass/contract.json) · [Physical MJCF](../public/humanoid-pass/court.xml)

This is a close-range physical transfer, not a full volleyball serve, point, rally, capture, learned policy or real-robot controller. It extends the paired defensive drill in the same scaled court with an active two-handed movement from Blue; Coral stays in guard. Both robots use the original official Menagerie G1 bodies, visual assets and joint/force limits, independent free bases, and conservative hand collision hulls derived from the source geometry. Source and hull fingerprints are in the controller. The physics step is 2 ms. The net now includes a rigid ball-only sheet below the physical top rail (the rendered grid is only styling); it is not a flexible net.

The native reset physically settles both robots using bounded position targets. Before the episode, Blue is placed 10 cm closer to the net, then the unactuated 21 cm, 0.27 kg ball is initialized once at the measured two-hand cradle. It has no weld and no post-reset position, velocity or force injection. The active controller smoothly swings both shoulder/elbow pairs, returns to the cradle pose, then returns both bodies upright. The matched negative uses the same reset, physics and recovery but no swing.

## Measured nominal CPU result

- Center crosses x=0 at solver step 631 (1.262 s), height 1.20674 m: the ball underside clears the 1.004 m physical rail by 9.77 cm at the center-plane crossing, before any net/floor contact.
- Last sender hand contact step 673 (1.346 s). The solver has 29 consecutive no-contact samples through step 702; a velocity fit yields −9.81 m/s² over 56 ms. Coral's left and right hands touch at steps 703 (1.406 s) and 706 (1.412 s), respectively. The ball touches the rail at step 750, after receipt. This is a short controlled transfer, not a legal serve or rally.
- First floor contact step 1961, x=+0.15186 m on the receiving side.
- Both robots retain physical two-foot support throughout and settle with all eight sole pads each. Final pelvis heights ≈0.792 m. No solver warnings. Repeated exact cold reset matched.
- No-swing negative: no net-plane crossing, ball first lands x=−0.38800 m on Blue's side, both bodies recover.
- Fixed post-calibration seed 7216: **8/12** pass gates, **12/12** valid and recovered. Every failure is retained in the report. This is not a generalizable pass controller.
- Independent physical probe: 100 contact-free samples under actual solver gravity (0.2 s), fitted vertical acceleration −9.81 m/s². A low test ball strikes the physical net surface at step 47, x=−0.10990 m, before crossing the plane. It is not counted as match play.

## Sport dimensions and dynamics

The [FIVB 2025–28 rules, sections 2.1 and 3.1](https://www.fivb.com/wp-content/uploads/2025/01/FIVB-Volleyball_Rules2025_2028-EN-v05.pdf) specify a 65–67 cm ball circumference and 260–280 g mass (men's regulation net 2.43 m). This simulation uses radius 0.105 m, circumference 65.97 cm, mass 0.270 kg and explicit Earth gravity [0,0,−9.81] m/s². The ball is a rigid sphere with spring-damper contact, not a calibrated inflated shell; no aerodynamic drag/spin lift or calibrated robot/net restitution is claimed. The [FIVB indoor ball testing protocol](https://www.fivb.com/wp-content/uploads/2024/05/Homologation-Regulations-Testing-protocol-Balls-indoor.pdf) gives a 0.60–0.66 m rebound and 387.5–402.5 N impact-force target after a 1 m drop. Our original floor contact was overdamped; the ball-floor-only direct spring/damper pair now produces 0.62852 m rebound and 396.82 N peak sampled normal force, exactly reproduced in native and WASM at 2 ms. The pair does not modify original robot/body or ball/net contacts. Neighboring 0.99/1.01 m drops give 0.656/0.603 m rebounds and 409.9/384.2 N sampled forces; these retained results show timestep/impact phase sensitivity. A simulator fit to the nominal drop is not laboratory homologation or validated full inflated-ball dynamics. Rendering uses an original unbranded blue/yellow/white 18-panel surface mapped to the actual rotating ball. The 4.1×2.2 m practice court and 1.004 m rail are deliberately scaled for G1 reach, not regulation dimensions. The browser advances the unchanged 2 ms solver according to elapsed time with bounded catch-up; hidden tabs pause rather than accumulating seconds. Slow GPUs can render fewer frames; the solver's elapsed time and acceleration remain measured, not simulated with altered gravity. Legal volleyball prohibits carrying the ball during rallies; the two-hand cradle is a reset/setup practice action rather than a claimed legal volley.

Reference research: [Hamilton, Nguyen, Chen, humanoid-volleyball](https://github.com/matthewhamilton3141/humanoid-volleyball/tree/eddac66d5a1e07e592fed6fb707476c870949a6b) (MIT code) demonstrates synthetic reference motion and motion-tracking PPO with ball contact and landing rewards in mjlab/MuJoCo Warp. Their staged rally and browser game use recorded motions and a separate simplified ball/team simulator, not a live learned full rally. This repo's current pass is an independent physical baseline using our exact G1 assets; no private MotionDecode assets, checkpoints, or motion recordings were imported.

The acceptance gate checks real sender contacts after hold, first crossing above the full ball radius plus physical top rail with court-width clearance, no rail/sheet/floor before crossing, separate receiving hand contacts at least five solver ticks after the last sender contact, first floor contact on the receiving side, a measured contact-free flight consistent with Earth gravity, and supported stable recovery. Match rules, active receiver return, learned coordination, ball tracking and locomotion are out of scope.

## Reproduce

Install the repo's native MuJoCo/NumPy training requirements. Run:

```sh
python -m training.humanoid_pass.evaluate --stress 12
npm run build
node --import tsx --test tests/humanoid-pass.test.ts
npm run test:humanoid-pass
```

The browser route `/humanoid-pass` uses the same fixed reset and actual local MuJoCo WASM solver; it does not replay a trajectory video or claim CUDA training. Download its live report after either controller. Compare engine-level contact order and physically meaningful gates rather than assuming identical floating-point results on arbitrary hardware.

Official source: [MuJoCo Menagerie Unitree G1](https://github.com/google-deepmind/mujoco_menagerie/tree/0b8773ab17a2472e819ac366cd9f73d4df352435/unitree_g1), BSD-3-Clause; retain upstream notices and see [paired-defense documentation](humanoid-defense.md).


## Active two-touch practice exchange

![Actual active exchange architecture](../public/media/diagrams/humanoid-exchange.svg)

[Editable Excalidraw](../public/media/diagrams/humanoid-exchange.excalidraw) · [Complete native exchange report](../public/humanoid-pass/exchange.json)

The **Run two-touch exchange** mode uses the exact calibrated ball and court, with the prior Blue control unchanged. Coral now actuates its own original shoulders/elbows toward a return pose starting 1.3 s after reset and recovers. No ball position or velocity is written during the episode. This is a short controlled exchange, not a legal carry-free volleyball rally or a full multi-player match.

- First clear center-plane crossing step 631, 1.206743 m height. Last Blue contact step 673. 24 consecutive no-contact samples (674–697; 46 ms between first and last samples) fit −9.81 m/s². Coral hands first touch at steps 698 and 699.
- Last Coral contact step 714. 51 consecutive no-contact samples (715–765; 100 ms interval) fit −9.81 m/s². Blue's right hand reacquires the ball at step 766; second clear center-plane crossing at step 768 (1.536 s), height 1.166589 m. Both directions are over the full sphere-radius plus physical rail gate, and no net/floor contact occurs before the second crossing. Blue still touches during that second center-plane crossing.
- First floor contact step 1878, x=−0.11515m. Ball later touches the rail and net surface; all such contacts are logged. Both robots retain 2/2 feet through every solver step and 8/8 pads at recovery, final pelvis ≈0.792m each.
- Exact native nominal repeat matches. Matched control with Blue active but fixed Coral guard has only the first crossing, not a return. Independent stress seed 5761: **5/12** exchange gates, **12/12** valid and recovered. All misses retained. This demonstrates a two-arm scripted exchange, not generalized sport.

Run `python -m training.humanoid_pass.exchange --stress 12` after regenerating the standard pass model. The browser uses the same unchanged 2 ms physics and the same two arm trajectories, with native/WASM measured event comparison in `tests/humanoid-exchange.test.ts`.
