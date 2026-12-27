# Forehand policy

Open [Forehand](https://robots.advay.ca/arena/badminton-return?drill=forehand)
from [Experiments](https://robots.advay.ca/research#sports). The robot balances
and grips a free racket for one return. The same page defaults to
[singles](arena.md#badminton), where both robots have supports and fixed grips.

The controller reads the free racket’s face angle and estimates where the
shuttle will be after 350 ms of gravity and quadratic drag. A small network
selects how early to start the shoulder and how far to steer the wrist. These
are joint targets on top of the existing 50 Hz balance actor. The fingers,
racket, shuttle, net and floor stay in MuJoCo at 2,000 Hz. The training changes
neither the balance actor nor the original qualification controller.

## Experiment

The browser solver collected 1,950 impacts or attempted impacts. For each
of 130 independent resets it tried five wrist angles at three different
shoulder leads. The search scored single, passive cork-to-string contacts
using outbound net clearance and a penalty for right-arm jerk. Search trials
end at net crossing or 0.99 s. Final scoring uses the complete 3 s episode,
including landing, grip, balance and impact gates.

All splits start from the same 13 measured states, with different random
seeds. We rotate the handle up to ±0.135 rad before the 760 ms grip warmup.
The lob position varies by up to ±(4, 3, 4.5) cm and velocity by up to
±(12, 9, 16) cm/s along the three world axes. The test measures new
perturbations in this range. It does not measure full-court play or transfer
to physical hardware.

Each round adds 26 observations and continues the same optimizer for 300
steps. The validation metric for net clearance subtracts the 75 mm shuttle
envelope and counts illegal returns as zero. Jerk is the mean across trials
of RMS third differences of seven measured arm joint angles, sampled at 50 Hz
during the first 440 ms.

## Recorded training and test results

MuJoCo and the frozen ONNX balance actor ran on CPU in WebAssembly. PyTorch
2.14.1+cu130 fitted the eight-unit hidden layer and steering and timing heads
on an NVIDIA Tesla T4 with CUDA 13.0. The training data SHA-256 was
`62b81903ad55d8f3b32b03ae7d995742a58b28bf884a4ca14bcbf6c1922db5b9`.

The old rule and all five trained controllers returned 13/13 original feeds.
The initial fifth checkpoint cleared the net but failed to settle on six of
26 validation feeds. On large inward strokes we now flex the elbow sooner
after contact, shortening the follow-through from 280 ms to as little as
160 ms. With that correction all five checkpoints retained the racket and
recovered on all 26 validation feeds.

| Round | Training feeds | Original clearance (cm) | Original jerk (rad/s³) | Validation returns | Validation clearance (cm) | Validation jerk (rad/s³) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Earlier rule | 0 | 16.07 | 377.01 | 11/26 | 8.08 | 381.54 |
| 1 | 26 | 21.68 | 363.45 | 25/26 | 17.64 | 368.21 |
| 2 | 52 | 21.85 | 363.64 | 26/26 | 16.12 | 367.10 |
| 3 | 78 | 21.73 | 363.45 | 25/26 | 15.43 | 365.44 |
| 4 | 104 | 22.14 | 361.67 | 25/26 | 16.00 | 365.20 |
| 5 | 130 | 22.00 | 359.36 | 25/26 | 16.31 | 365.78 |

Round 2 ships because it had the most legal validation returns. Round 5
gave a smoother stroke on the original feeds but missed a validation lob.

On the 52 held-out perturbations, the chosen policy returned **49/52**
legally versus **15/52** for the original rule. Both retained the racket
and recovered on all 52. Mean net margin rose from 5.17 to 17.58 cm,
including misses as zero. Mean right-arm jerk fell from 380.93 to 367.02
rad/s³ and maximum grip drift fell from 19.34 to 17.48 mm.

On the standard lob, the largest angle between the cork axis and direction
of travel fell from 62.2° to 55.5° over 0.55–1.45 s at 120 Hz. The stroke
changed the impact. The shuttle's orientation still comes entirely from
the free joint, contact and aerodynamic forces.

## Reproduce

Run from the repository root with Node dependencies installed and PyTorch in
the active Python environment. The rollout script runs one worker per
invocation. Optionally append a zero-based shard index and shard count and
supply all resulting JSON files together to the fitter.

```sh
out=.cache/forehand5
mkdir -p "$out"
node scripts/forehand_rollouts.mjs train "$out/train.json"
python scripts/fit_forehand.py "$out/train.json" --device cuda \
  --output "$out/checkpoints.json" --checkpoint 2 --weights "$out/forehand.json"
for split in standard validation
do
  node scripts/forehand_rollouts.mjs "$split" "$out/$split.json" 0 1 "$out/checkpoints.json"
  node scripts/forehand_rollouts.mjs report "$out/$split.json"
done
node scripts/forehand_rollouts.mjs test "$out/test.json"
node scripts/forehand_rollouts.mjs report "$out/test.json"
node --import tsx --test tests/side-on-badminton-core.test.ts
```

Use `--device cpu` for an explicit CPU fit. The standard and validation runs above
read all five newly fitted checkpoints. The test run omits the weights file
to compare the previous wrist rule with the shipped model. To test the fresh
checkpoints, append `0 1 "$out/checkpoints.json"` to the `test` command. The
fitter's `--checkpoint 2` selects only the model exported by `--weights`.
To install a validated fit, copy `$out/forehand.json` over
`src/arena/side-on-badminton/forehand.json` and run Prettier on it.
