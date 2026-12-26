# Actual articulated free-racket grip research

This is separate from the published rigid wrist-tool return and the
original 29-actuator models. The exact articulated hand source is the
licensed MuJoCo Menagerie G1 hand model and the source-derived hand
research in commit `cb4f3091bbc64b7eaff32b1bcf0b41ad88c787b1`, with
14 independently force-limited finger joints. The external Unitree
98→29 locomotion actor is attributed and mapped by joint/actuator names;
it does not emit finger actions. Source geometry, inertia, force limits
and physical model provenance are retained.

The new model has 57 qpos, 55 qvel, 43 actuators, 0 equality constraints,
5 ms physics and original 20 ms actor cadence. The badminton racket is
a **free 88 g body**, physical handle, shaft, frame and flat stringbed.
It is never welded, constrained to a wrist, or held by synthetic external
forces. An initial physically prepared low hand pose and supplied racket
placement near the palm are the cold reset; this is not autonomous
pickup. Initial soft contact can be up to 1.5 mm, deeper penetration
is explicitly rejected before a trial rather than treated as success.
Finger closure is scripted, using actual joint range and motor force limits.

## Verified native and WASM physical grip

- Calibrated 3 s grip: actual palm/index/thumb contact and 1.085 rad
  finger motion; 2.74 s contiguous stable grip, no floor or non-hand
  support, recovered standing.
- A stricter 5 s gate referenced the racket's initial placement
  throughout. It rejected all independent trials because the handle can
  physically seat/slip into the palm during closure. The calibrated
  grip still had actual 4.115 s contact under that gate and approximately
  4 mm steady relative drift, but was not accepted. The original failed
  report is retained.
- A **new independent seeded** seated grip test uses a 0.5 s initial
  seating interval then actual palm/finger opposing contact continuity,
  stable measured wrist-relative pose, no floor/non-hand support and
  physical upright recovery. All successful grips retained 4.5 s
  continuous hold within 5 s, steady drift approximately 4–10 mm.
  Active fingers: 10/12 narrow and 6/8 broad. Matched fixed fingers:
  0/20 physical holds. Four deeply penetrating initial placements were
  rejected, not removed from the denominator.
- After physical seating, the initial arm preparation is gradually
  released over 1.3 s. The original locomotion actor then drives actual
  feet while separate fingers physically retain the free racket.
  Four calibrated movement/stop cases held continuously for 6.5 s;
  forward travel 0.351/0.515 m, lateral travel 0.198 m, upright recovery,
  no floor/non-hand support. These are short physical locomotion cases,
  not a sport match.

Independent moving qualification:

| Seeded placement band | Active moving grip | Fixed-finger physical hold |
|---|---:|---:|
| Narrow (12) | 10/12 | 0/12 |
| Broad (8) | 2/8 | 0/8 |

Two narrow/five broad cases were rejected for deep overlap; another
broad trial failed physically. Successful active moving trials had
6.5 s continuous hold after seating within 7 s, alternating supported
foot swings (typically 5–8 per side), real displacement, recovery and
motor-force checks. A separate earlier attempt to walk while retaining
the arm preparation was rejected for root orientation instability.

The exact model and 20 cold contexts, source actor ABI, physically
prepared robot initial state, finger targets and command sequence are
exported in `reports/sports/badminton-learning/grip/free-racket-grip.{xml,json}`.
The contract contains **initial states and controls, not prerecorded
future trajectories**. The same genuine ONNX actor and MuJoCo WASM
solved all 40 active/fixed physical episodes independently.
Native/WASM match 40/40 moving-grip, physical-hold, recovery and
initial-overlap decisions; maximum measured root endpoint difference
1.5143 mm; maximum seated hold-duration difference 0.000 s. The original
43 motor limits remain actual. Contact forces are solver results, not
a real-world hardware safety certification.

Physical model SHA256:
`2170f9f7fd8c68e11034979539938ce8e4ed2144c02fc476f64e1ec6ba15afdf`.
External exact actor SHA256:
`2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28`.

Reproduce the actual WASM replay from the repo with the exact source actor:

```sh
node scripts/verify_free_racket_grip_wasm.mjs \
  reports/sports/badminton-learning/grip public/policies/unitree-g1/velocity.onnx
```

This proves a physically free short moving grip initialized at the hand.
It does **not** prove autonomous pickup, raised-racket strike, qualified
shuttle return, wider robust gameplay, full-body learned finger policy,
or browser-ready full match. Any live UI must render actual articulated
finger/body transforms and actual free racket pose, at true 1× solver time,
not a rigid wrist model or altered timing.

![Articulated physical grip](../public/media/diagrams/g1-free-racket-grip.svg)

[Editable Excalidraw](../public/media/diagrams/g1-free-racket-grip.excalidraw)
