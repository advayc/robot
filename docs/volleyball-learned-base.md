# Official learned G1 sports residual foundation

This is the **compatible learned-balance foundation**, not a learned volleyball skill. The earlier synthetic-reference whole-body PPO pilot and 40-update continuation both failed 0/32 independent sports trials, and a separate static teacher probe failed 0/32. We do not imitate the failed teacher or fit around those gates.

Instead this experimental world uses the verified, explicitly Apache-2.0 official Unitree G1 velocity actor (exact [source revision](https://github.com/unitreerobotics/unitree_rl_mjlab/tree/9f77178c50d4276d9649689c4901b450a4069bb6), 98 observations → 29 actions), and training-compatible original compiled model. See [official source attribution](g1-official-velocity.md) in the official learned embodiment work. The current high-gain 2 ms scripted G1 and the reference author's 171-observation mjlab1.6 task are **not interchangeable** with this actor.

[Native report](../reports/volleyball/learned-base/report.json) · [Derived court model](../reports/volleyball/learned-base/court.xml)

## Verified physical foundation

- Source policy SHA `2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28`; exact base model SHA `e59468e01970adc080fec220da9e00191425aee23325c02ee5f010e8b512944f`. Preserve original inertial masses, named collision geometries, gains, joint hierarchy, actuator control semantics and force limits. Only additional ball-only hand hulls, a passive regulation-size 270 g volleyball and scaled net fixtures are added. Ball-only fixtures do not pretend to implement deformable cloth or robot/net collision; a robot crossing the court boundary is an explicit task fault.
- Exact original integration 5 ms and 50 Hz control (four physics steps per action), with actual −9.81 m/s² gravity. Separate 5 ms floor contact fitting measures 0.63611 m rebound from a 1 m drop; peak sampled force 213.15 N does **not** match the official indoor ball protocol's 387.5–402.5 N range. Do not reuse the different 2 ms scripted court's ball-floor force fit or claim lab certification.
- With ball physically parked away, all six original eight-second commands (stand, forward, faster, strafe, turn, reverse) complete upright with **zero native robot qpos and actor-action deviation** versus the original world. Actual MuJoCo WASM and ONNX Runtime Web also independently ran both models all six commands: exact same observed input, actor output and native/WASM robot state at every control step for the two models, within source comparison tolerance.
- Lateral passive practice-ball launches initialize ball position and velocity once from outside the virtual player. Five of five non-overlapping native probes first touch the original right-hand collision geometry at solver step 37; no claimed learned motion or return. Actual WASM code repeats a matched hand-contact and floor event. A rejected above-hand initialization overlapped source body geoms and is retained separately. A low ball also physically hits the net surface before crossing. These are safety/simulation compatibility probes, not sports scores.

## Residual curriculum

The frozen actor keeps the **exact** 98 inputs: local angular velocity, projected gravity, command, gait phase, relative joint positions, velocities and prior applied actor action. Source ONNX metadata determines natural joint order, affine offsets/scales, actuator mapping (transmission order differs from joint order). The learned-base ONNX is not overwritten, fine-tuned with mismatched observations or replayed as pose clips.

A separate 109-input/29-output residual network observes the teacher's 98 features and actual ball/hand-relative geometry, velocity, clock and contact status. The first arm-only curriculum limits added normalized corrections to ±0.25, only on shoulder/elbow/wrist joints. Whole-body stage optionally transfers a hash-verified successful arm residual into a separate bounded ±0.15 correction; actual actuator force/physical model remain original. The previous-action feature uses the combined applied action. Zero residual reproduces the official teacher.

The first subskill is directional hand contact from a reset-only incoming lateral volleyball; teacher already contacts the ball but sends it mostly down, so touch alone is not a success. Independent directional gate requires actual hand before body/net/floor, measured +x outgoing velocity >0.25 m/s and vertical velocity >−0.3 m/s 40 ms after contact, and recovered upright player. Full sports gate additionally requires above-rail crossing after genuine hand contact and in-court landing with no preceding net/floor/body foul. It remains separately reported even if zero. Neither gate represents a full legal match.

## Run in Colab (fresh compatible NVIDIA CUDA environment)

```bash
# Rebuild native parity fixtures with exact source policy directory.
python -m training.volleyball_residual.baseline
# Actual CUDA-only baseline and physical feeder validation, stops on failure.
python -m training.volleyball_residual.train --out /content/volley-base-probe --worlds 32 --probe-only
# If the baseline is valid, bounded 32 worlds × 120 control steps × 8 PPO updates.
python -m training.volleyball_residual.train --out /content/volley-arm-ppo --worlds 32 --iterations 8
```

Install compatible MuJoCo/MuJoCo-Warp, Warp CUDA, NumPy, ONNX, PyTorch; use actual CUDA, not a CPU fallback. The GPU code is a developmental source candidate, **not yet executed or accepted**. It preserves every independent fixed-seed result, teacher zero-residual negative, actual live transitions, nominal budget, checkpoint SHA and full sport gate. A failed contact curriculum does not qualify transfer into whole-body mode. Continue only after a meaningful gain under the same measured gates, then further test actual independent native/WASM rollouts before exposing a learned sports actor in the workbench.

No physical hardware deployment is included.

## Native feasibility follow-on

See [scaled standing-volley feasibility](standing-volley.md) for actual 1.0 m practice-net calibration, 200 failed immediate-feeder candidates, the physically prepared arm, matched fixed-arm controls and independent perturbation failures. It is a separate research drill, not a trained regulation spike. Do not spend GPU on the old infeasible immediate-contact curriculum without addressing its demonstrated failure.

See also [articulated G1 receive/set research](articulated-volley.md): exact licensed source-derived 14 finger joints, six successful native locomotion tests on the changed model, actual separated fingertip controls and matched 12/12 physical contacts, and failed upward-set research. This model is separately gated, never substituted for the original browser actor.
