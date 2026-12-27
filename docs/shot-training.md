# G1 set shot

Open the [G1 shooting lab](https://robots.advay.ca/arena?mode=shot) under [Experiments](https://robots.advay.ca/research#sports). Select 1.75 m or [2.80 m](https://robots.advay.ca/arena?mode=shot&range=long). These measurements cover the single-robot MuJoCo drill. The [3v3 game](arena.md#half-court-game) has its own physics and shooting controller.

The demo uses two policies fitted to the same free-base G1 and regulation-size ball. Both start from a physically settled grip. The only change to the [dribble model](../public/arena/g1-basketball-dribble.xml) is the static hoop's horizontal position. The browser checks the original XML digest, ball size and mass, free joint, servo limits and scoring plane before play.

The shot is a two-handed push with a high release. Both palms support the ball through the load. The hands can briefly lose contact as the ball rolls toward the fingertips. In the nominal browser trials, the longest such gaps were 4 ms and 14 ms respectively. The ball flies freely after final separation. Scoring requires both rubber hand contacts during the drive, at least 0.2 s since the last hand contact and a downward crossing within 93 mm of the center. Rim or backboard contact is possible. Recovery is evaluated separately after 3.2 s.

## Training

A preliminary native MuJoCo search fitted the symmetric grip, push and follow-through. The [seed](../training/humanoid_sports/release_seed.json) contains the initial state and joint parameters. Neither the seed nor the learned weights contain ball trajectories.

For the 1.75 m shot, native MuJoCo 4.2.0 on CPU generated contact rollouts. PyTorch 2.14.1+cu130 on a Colab NVIDIA Tesla T4 sampled actions, evaluated rewards and updated a distribution over 26 joint and timing parameters. Each of five rounds evaluated 12 generations of 72 candidates. The optimizer retained 24 elites and used reward-weighted means and deviations. The dense objective estimates the descending crossing from the last hand contact. It penalizes lost support, wrist contact, excess speed, hand overlap and unstable motion. That estimate never enters the browser.

| Round | Cumulative attempts | Best short-horizon loss ↓ | Release height (m) |
| --- | ---: | ---: | ---: |
| 1 | 864 | 1.298 | 1.471 |
| 2 | 1,728 | 1.150 | 1.482 |
| 3 | 2,592 | 1.014 | 1.482 |
| 4 | 3,456 | 1.011 | 1.482 |
| 5 | 4,320 | 0.991 | 1.483 |

The lowest launch loss did not predict a stable landing. Full-episode WebAssembly screening favored **round 2, zero-based elite 12** after checking recovery and eight additional starting offsets. A separate recovery search with a 2 mm shift toward the body identified a higher takeoff that needed extra hip and ankle flexion. The controller blends that correction using the pelvis height before release. The grid below includes those development cases.

The 2.80 m policy started from a shorter shot. Native CPU CMA-ES evaluated 4,284 candidates over 126 generations, including a second arm and torso drive. Another search evaluated 780 recovery actions and screened 104 finalists. Rank 80 (zero-based) supplied the follow-through. Both policies use the same closed-loop balance correction at runtime.

## Recorded browser solver results

| Distance | Release height | Apex | Rim plane offset | Final foot contacts | Grid | Random |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.75 m | 1.482 m | 3.373 m | 17 mm | 8/8 | 43/43 | 64/64 |
| 2.80 m | 1.428 m | 3.505 m | 75 mm | 8/8 | 43/43 | 64/64 |

The first four measurements are from unperturbed WebAssembly trials. Both test columns require a basket and upright recovery. The grid includes the original grip and six axis and eight corner offsets at each of 0.5, 1 and 2 mm. Random trials draw fresh independent offsets within ±2 mm on each axis. The two distances use the same test set. These are small initial-state changes in one solver. Native and WebAssembly contacts can diverge. On native replay, some 2.80 m perturbations approached or exceeded the 93 mm threshold. Larger disturbances, new court positions and hardware transfer have no qualification here.

## Reproduce

Install the Node dependencies and use Python with MuJoCo 4.2.0, PyTorch, NumPy and cma 4.6.0. The short trainer requires the seed and XML beside the script when run outside this repository. For a CPU fit, pass `--device cpu` to `train_release.py`. The distance search already runs on CPU. Sampling can differ across devices.

```sh
mkdir -p .cache/shots
python training/humanoid_sports/train_release.py --device cuda --output .cache/shots/rounds.json
python training/humanoid_sports/train_distance.py --output .cache/shots/distance.json
node --import tsx scripts/validate_shots.ts
node --import tsx --test tests/humanoid-arena.test.ts
```

The deployed [short policy](../src/arena/humanoid/trained.json) takes its action from `rounds[1].actions[12]` with the seed's initial state, target and follow-through. The [distance policy](../src/arena/humanoid/distance.json) contains the long-range optimizer output. Validation reads the deployed policies. The regression test also adds a sideways impulse after release and checks that both shots miss.
