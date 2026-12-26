# Table tennis: articulated free paddle and real table bounce

**Research, not gameplay.** A separate physical G1 model uses the licensed
29-actuator external locomotion actor and 14 independent source finger motors.
The 155 g representative rigid red/black paddle is a freely moving body contacted
by real fingers, no weld or synthetic hold force. Its initial position is
provided near the hand. The robot actually closes, seats and moves for 7 s,
with the source actor. The initial yaw heading is a declared cold-setup
orientation, not a during-episode state change.

The equipment follows [ITTF 2026 laws, sections 2.1–2.4](https://db.ittf.com/sites/default/files/public/2026-02/2026_Statutes_v1_consolidated_clean.pdf#page=39):
2.74 × 1.525 m playing surface at z=.76 m, physical 15.25 cm net, and a
40 mm, 2.7 g spherical ball. The physical table includes its legs and real
net/posts; player/paddle contact with equipment fails the research drill.
Ball flight uses 9.81 m/s² downward gravity and quadratic sphere drag. Spin
exists physically through the solver and friction, but lift/Magnus is not
validated and is intentionally not represented. The paddle material is a
simplified physical contact model, not a certified commercial blade.

## Historical numerical pilot and genuine grip gates

The initial ball/table contact pilot used a material that passed the 30 cm test
but later failed broader energy-conservation checks. Its contact counts are
retained only as numerical debugging evidence, **not physically qualified
sports contacts**. The moving free-paddle grip itself had no ball or table and
remains separate valid physical evidence.

| Prerequisite | Result |
|---|---:|
| Independent 30 cm physical table drops at six positions | 6/6 (23.452 cm rebound each) |
| Fresh active moving free-paddle grip | 8/12 |
| Paired fixed-finger physical hold | 0/12 |
| Separate post-move strike holdout: qualified grasp | 11/12 |
| Actual active paddle face contact | 3/12 |
| Strict contact: real own-side bounce, active paddle contact, no other ball/body/equipment/net contact, grip+recovery | 2/12 |
| Matched passive contact | 0/12 |
| Strict legal opposite-side returns | **0/12** |

Four initial placement overlaps in the independent grip test were rejected and
remain in the denominator. A separate calibrated contact family had 24 physical
paddle contacts, 21 active contacts with verified own-side bounce/grip/recovery,
and eight strict contacts without any other body/equipment/net contact; no legal
returns. All misses are preserved. The fresh 12-context strike bank freezes one
selected development candidate before independent evaluation. Both controls
retain the real moving-held state and receive the same new incoming feed.

## Strict return logic

A separate cold episode preserves the measured robot/paddle pose, velocity and
actor memory after the actual moving grip, and initializes a new inbound ball.
This is not a continuous rally or a legal serve demonstration. After reset,
only the real motor targets, actual solver and drag advance the system.
A legal research return requires one actual incoming clear net crossing, exactly
one own-side top-table bounce before contact, exactly one active paddle contact,
clear outgoing crossing, first opponent-side top-table bounce, no net or other
body/equipment contact, physically retained paddle and whole-body recovery.
It is deliberately stricter than all possible ITTF return types (around-net
and certain hand contacts are not modeled). Failed contacts never increment a score.

The historical table material passed the regulation 30 cm drop (23.452 cm
rebound), but broader actual tests found non-passive restitution, as high as
1.844 at another impact speed. A finer-timestep regulation-only alternative
also failed broader passivity (1.043). Both scene materials are rejected for
sports qualification. Their actual failed results remain in the evidence.

A new **separate 0.25 ms** direct passive material pair has qualified on both
physical equipment tests: table drop 24.593 cm at all six fresh locations;
new independent stress drop heights .22–2.5 m had actual normal COR .937–.948,
no increased rebound height, and no excessive contact penetration. The
new paddle rubber setting passes six fresh experimental-reference cases,
COR .798–.821, with no energy gain, using [Araki et al., Fig. 5](https://sasportssience.blob.core.windows.net/ijtts/IJTTS_3_pdf%20files/IJTTS_3_17_49_Araki_Collisional.pdf#page=11)
as a broad reference (not equipment certification). Three earlier paddle
material candidates were also rejected and are preserved. No manual rebound
velocity changes are made. The evaluation now refuses legal scoring unless
both exact matching-timestep material contracts pass, and independently
checks actual table-bounce normal restitution in every trial.

## Reproduce the native tests

With the exact licensed articulated-hand source model, compatibility report and
external source actor assets, run from the repo (native MuJoCo and ONNX Runtime):
The historical raw pilot is preserved byte-for-byte in gzip form; unpack with
`gzip -dc reports/sports/table-tennis/contact-pilot.json.gz > /tmp/table-contact-pilot.json`.
The [storage manifest](../reports/sports/pr8-research-compressed-storage.json)
records decompressed and compressed SHA-256s for the four large source-only
evidence files. No evidence is loaded by the live site.

```sh
python -m training.humanoid_table_tennis.calibrate_table --output /tmp/table.json
python -m training.humanoid_table_tennis.qualify_grip \
  --articulated-model /path/to/articulated-court.xml \
  --articulated-report /path/to/articulated-compatibility.json \
  --assets public/policies/unitree-g1 --output /tmp/paddle-grip.json
python -m training.humanoid_table_tennis.qualify_contact \
  --articulated-model /path/to/articulated-court.xml \
  --articulated-report /path/to/articulated-compatibility.json \
  --assets public/policies/unitree-g1 --material /tmp/table.json \
  --historical-regulation-only-pilot \
  --calibration /tmp/table-contact-pilot.json \
  --output /tmp/table-contact.json
```

For the new finer physical material contracts use:

```sh
python -m training.humanoid_table_tennis.calibrate_table --direct-energy --output /tmp/table-direct.json
python -m training.humanoid_table_tennis.calibrate_paddle --direct-fine --output /tmp/paddle-direct.json
```

## Separate qualified direct-material return

The calibrated actual native return uses the new matching-timestep passive
materials. The robot first physically moves with its free paddle and then
starts a distinct measured cold feed. Actual nominal incoming net clearance
0.691 m; first own-table bounce at y=1.091 m; actual active paddle contact at
0.80025 s; outgoing net clearance 0.11294 m; opposing first table landing
at x=-0.0455 m, y=2.5064 m. No other body/net/table contact; actual table
restitution 0.93943 and 0.93938 for the two bounces. Actual grip and recovery
both pass. The exact cold state/controller replay is under
`reports/sports/table-tennis/direct-contract/`, not recorded motion.

Fresh independent physical native test, before touching the held-out results:
12/12 qualified moving grip, 12/12 strict active paddle contacts, **11/12
legal returns**, 0/12 matched passive contacts or returns. All 12 active and
passive cases retain the paddle and recover physically. One actual active
miss is preserved. This is a narrow staged incoming-feed drill, not an
opponent, service, rally, autonomous game or learned full-body racket policy.

Initial WASM nominal replay achieved the same true legal decision, but the
predefined 2 cm clearance parity gate failed against the native manually
reconstructed NumPy actor (2.37 cm difference). The nominal diagnosis found
identical initial observations, first actor output differences about 4.2e-7,
and contact-state divergence thereafter. Replacing the *native inference
backend* with live exact ONNX Runtime WASM calls (not recorded controls) yields
nominal native 0.136568 m vs WASM 0.136644 m, difference 0.076 mm under the
unchanged gate. The separately predeclared independent same-actor bank subsequently passed in
both actual solvers. **24/24 active/passive score decisions agree**: 11/12
active legal returns and 0/12 passive in each, all 24 actual table energy gates,
physical grip and upright recovery pass. Every one of the 11 corresponding
outgoing crossings passes the unchanged 2 cm tolerance. Maximum clearance
difference 2.592 mm; maximum first opposite-table landing position difference
6.234 mm. The one authentic active miss agrees across both solvers. All
independent cold states and raw reports are preserved. This is independent
MuJoCo native/WASM solver and live actor parity, **not** a browser deployment
or measured real-time rendering performance.

No CUDA training, browser release, wider autonomous pickup or full match is
asserted. Research results are not a released sports mode.

![Actual physical table tennis qualification](../public/media/diagrams/g1-table-tennis-research.svg)

[Editable Excalidraw source](../public/media/diagrams/g1-table-tennis-research.excalidraw)

The independently measured same-actor reports are available losslessly under
`reports/sports/table-tennis/direct-contract/`. To verify the original paired
decision and numerical gates without rerunning physical training:

```sh
mkdir -p /tmp/table-paired-gate
cp reports/sports/table-tennis/direct-contract/independent-cases.json /tmp/table-paired-gate/
for n in independent-native-same-actor independent-wasm; do
  gzip -dc "reports/sports/table-tennis/direct-contract/$n.json.gz" > "/tmp/table-paired-gate/$n.json"
done
node scripts/compare_table_return_backends.mjs /tmp/table-paired-gate
cmp /tmp/table-paired-gate/independent-parity-summary.json reports/sports/table-tennis/direct-contract/independent-parity-summary.json
```

The separate [actual table-tennis UI](g1-table-tennis-ui.md) subsequently qualified the same exact narrow return contract with real production browser legal/passive/one-heldout-miss outcomes. The research logs above describe the earlier source-only qualification, not gameplay, and the new route honestly exposes slower measured physical time.
