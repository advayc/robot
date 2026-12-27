# Robot

Give a robot an instruction, change the scene and watch what its joints do. Robot runs a shared vision–language–action policy in a browser. Three.js draws the workbench, ONNX Runtime Web runs inference in a worker, and MuJoCo simulates the motors, contacts and gravity. The models, tokenization data, fonts and geometry ship with the project.

[Play online](https://robots.advay.ca/) · [Overview](https://robots.advay.ca/about) · [Interactive explainer](https://robots.advay.ca/learn) · [Research archive](https://robots.advay.ca/research) · [Watch the launch demo](public/media/robot-launch.mp4) · [Watch the full workbench demo](media/robot-demo.mp4) · [Watch the four-robot film](media/robot-v04.mp4) · [Teach a new task](docs/training.md) · [How it works](docs/research.md) · [Results](docs/validation.md)

[![Twin arms sorting colored cubes in the simulator](media/preview.jpg)](media/robot-demo.mp4)

## Run it

**On a Mac**, double-click `Robot.command` in the project folder. The first launch from a source checkout uses npm to install dependencies and build the site. With a prebuilt local ZIP, extract the full folder first. Its launcher only needs Python 3.9 or newer.

**From source**, use Node 24, npm, Python 3.9+ and a modern browser with WebGL 2 and WebAssembly SIMD.

```sh
npm ci
npm run build
npm start
```

The launcher opens [127.0.0.1:5193](http://127.0.0.1:5193/) or prints another loopback address if that port is busy. Keep the terminal open, then press Ctrl+C to stop. `npm run dev` runs Next.js during development and watches the browser runtime bundles. After changing code or public assets, run `npm run build` to refresh the launcher’s copy. Opening `index.html` directly cannot start the model worker.

Click **Run** on the biped or choose **Live demo**. The sun or moon in the top bar switches themes. Robot follows your system setting until you pick a theme. Your selection and taught examples are stored in this browser for this site. The simulator runs locally. Training on your computer requires no online account.

## Workspace and research

The home page is the four-body VLA workspace: choose a body, issue an instruction, inspect live vision and joints, or teach a routine. **Learn** explains that control loop. The separate **Research** archive preserves existing routes, experimental controllers, reports and earlier sports benchmarks without presenting them as the primary product. Unitree learned movement is attributed and bounded; the half-court game is separate from the measured robot drills.

## Site architecture and deployment

The site uses the **Next.js App Router** with a static export. Its routes (`/`, `/about`, `/learn`, `/research`, `/embodiments`, `/g1-locomotion`, `/arena`, `/arena/basketball`, `/arena/badminton`, `/arena/carry`, `/arena/reciprocal`, `/arena/dodgeball`, `/arena/soccer`, `/arena/table-tennis`, `/arena/humanoid-badminton`, `/arena/badminton-return`, `/humanoid-defense`, `/humanoid-pass`, `/training`, `/flex`) are prerendered into `dist/`. Three.js, MuJoCo, the dedicated ONNX workers, model and mesh assets all run locally in the browser. No Next.js server, account, external asset CDN, or server inference is required. The version-controlled HTML templates retain the simulator's established DOM controls; Next prerenders them, loads per-route CSS, then starts the browser runtime after hydration.

Run `npm run build` to generate independent browser ES modules and binary assets before Next builds the site. `npm start` (or `npm run preview`) serves that same export on loopback through the portable Python launcher. `npm run bundle` includes the complete static export in the local ZIP. Vercel runs the same Next.js build and hosts only the generated `dist/` files. In `vercel.json`, `framework: null` selects static hosting (the Other preset); the Next.js server preset instead expects a server routes manifest, which is deliberately not part of the portable export. The separate Vite dev server is retained solely for source-based offline film, brand and camera diagnostics, not the website build, development server or production tests.

Run `npm run test:site` after the build to check the Next routes, loaded diagrams, local theme, UI interactions, and browser simulation. `npm run test:workspace` checks actual camera queries, motion, teaching, keyboard/mobile navigation and the research archive. After `npm run bundle`, run `ROBOT_PORTABLE_SEGMENT=workspace npm run test:portable` to check the freshly extracted local workspace without external requests.

## Try a command

| Robot | Try typing |
| --- | --- |
| [Biped](https://github.com/advayc/humanoid-robot) | Walk to the red marker, then wave both hands. |
| [Quadruped](https://github.com/advayc/Quadruped) | Turn right 45 degrees, walk forward 20 cm, then bow. |
| Boston Dynamics Spot | Trot forward 1 m, then give me your left paw. |
| Twin Franka Panda arms | Place blue on yellow, then stack red on blue. |

- Choose **Quadruped** and click **4 servos** to switch between the four- and six-motor builds.
- Try *Which marker is closest?* Drag a floor marker, ask again, then try *If red is closer than blue, wave, otherwise march* with the biped. The policy sees the change through its overhead RGB image. Its calibrated camera stays the same in dark mode.
- For the arms, reset the scene and try *Sort all three cubes*. Each hand grips a real simulated block. **Follow** brings the camera close to the working gripper.
- Drag to orbit, right-drag to pan and scroll to zoom. **1**, **2** and **3** change views. **Space** pauses or resumes, **Esc** stops, and **R** resets. **Inspect joints** shows the actual and commanded joint values, the last decision and the raw camera image.

## Phase 1–2 development preview

The optional [learned locomotion controller](docs/continuous-browser.md) drives actual MuJoCo joint targets from live state using a matching exported PPO model. Reset a walker, choose **Teach → Load bundled policy**, inspect its qualification, then explicitly enable the supported skills. Try `Walk forward 20 cm, then stand` on the six-servo quadruped. Existing movement remains the default.

You can now redirect a running instruction at the next movement boundary without resetting the world and add painted-marker keep-clear constraints. See the [phase 2 commands](docs/phase2-control.md), [training and Colab guide](docs/locomotion.md), [development evidence and limits](docs/phase1-2-preview.md), and [60 fps recording instructions](film/README.md#phase-1–2-development-demos).

Open the separate **Go2** research pose test from the [research archive](https://robots.advay.ca/research#motion) or its [direct workbench link](https://robots.advay.ca/?robot=go2) for the original Unitree body’s simulated torque-controlled stand, crouch and return-to-stand. The same controller is available in the [embodiment details lab](https://robots.advay.ca/embodiments). This pose-only body includes all 398,432 official visual triangles, with calibrated material rendering and live contact shading. It is not a trained Go2 VLA/locomotion policy or a CUDA benchmark. Open the **G1** research pose test from its [direct workbench link](https://robots.advay.ca/?robot=g1) for the official 29-servo humanoid, including all 393,270 source visual triangles and independently verified stand, shallow squat and return with actual sole contacts. G1 includes an opt-in **Step forward (scripted)** and **Two steps forward (scripted)** weight-shift/lift/plant recovery from one reset, validated in native and browser MuJoCo. This scripted model has no compatible learned language or continuous-velocity controller. [Model and test evidence](docs/g1.md). A separate compatible-physics [official learned G1 mode](https://robots.advay.ca/g1-locomotion) uses Unitree’s own attributed Apache-2.0 licensed pretrained velocity ONNX, not our trained policy. The original [source pin, both licenses, exact model and evidence](docs/g1-official-velocity.md) document six eight-second native/WASM commands (stand, forward, faster, lateral, curved, reverse), actual foot contacts and continuous 21 s/15 s command sequences without resets. The actor must never be used with the incompatible scripted G1 model. No learned ball control, hardware deployment or whole-body sports claim.

![Official compatible G1 velocity actor and actual physics](public/media/diagrams/g1-official-velocity.svg)

[Editable Excalidraw](public/media/diagrams/g1-official-velocity.excalidraw) · [Exact attributed controller and limitations](docs/g1-official-velocity.md).

### Grounded language on actual learned G1

The same [official learned G1 page](https://robots.advay.ca/g1-locomotion) now accepts a bounded, fail-closed language grammar for known velocity commands, measured distances, read-only questions, simple conditions and a visible marker straight ahead. A 128 × 128 actual robot-centered downward planar RGB render supplies color-component positions; the controller uses pixels, not layout coordinates. In production Chromium, the conditional red approach travelled 0.91 m and stopped 0.47 m away in 5.00 simulated seconds. A following 0.50 m request measured 0.51 m with no intermediate reset. A real neutral render cover removed red pixels from the camera; an early cover during approach caused learned stand at 2.10 s and 0.26 m actual displacement, with an explicit failed-goal report. Invalid clauses/read-only queries did not advance simulation. This symbolic language/visual bridge uses the unchanged attributed learned actor, not newly trained perception/VLA weights or physical obstacle avoidance.

![Bounded language and actual planar RGB feedback](public/media/diagrams/g1-grounded-language.svg)

[Editable Excalidraw](public/media/diagrams/g1-grounded-language.excalidraw) · [Actual browser evidence and limits](docs/g1-grounded-language.md).

The same G1 page now also offers an **experimental read-only trained RGB diagnostic**. Its frozen V1 locator/fragment MLPs use only actual camera pixels; on 160 independent rendered scenes (480 color decisions) combined inference produced 351 correct, 128 abstentions, one false visible and zero false absent. The real browser reproduced seven fresh displayed RGB images, regained some dim markers, rejected a covered marker and abstained on clutter. All language-driven movement and conditional requests in learned/nonplain-challenge modes are blocked before physics advances; the separate manually selected velocity demonstration remains independent of vision. Default plain deterministic vision and the original attributed learned gait remain unchanged, including its real 2.50 s conditional walking/standing test.

![Frozen V1 RGB diagnostics and read-only guard](public/media/diagrams/g1-learned-rgb.svg)

[Editable Excalidraw](public/media/diagrams/g1-learned-rgb.excalidraw) · [V1 heldout and real browser evidence](reports/visual-grounder/README.md).

Separate V2 visibility-veto research locked a new predeclared protocol and frozen model before generating an independent 192-render / 576-decision bank. The V2 gate yielded 395 correct, 181 abstentions and zero false visible/absent on that bank, versus prior combined 408 correct, 165 abstentions and three false visible. It met its locked coverage gates but traded accuracy/coverage for caution; it is not a guarantee beyond the bank. V2 cannot add or relocate a target. The exact frozen artifact is now an optional read-only diagnostic selector alongside V1; the plain deterministic baseline remains default. Actual production Chromium independently replayed 11 fresh displayed WebGL RGB scenes, matched all UI results, and rejected learned/diagnostic language motion at time and displacement zero. V2 matched the previous combined outputs on four simple browser challenges; its three additional vetoes are evidence from the independent native bank, not a demonstrated browser-specific improvement. No learned movement, learned language conditionals or general VLA claim.

![Independent V2 visibility veto and measured tradeoff](public/media/diagrams/g1-visibility-v2.svg)

[Editable Excalidraw](public/media/diagrams/g1-visibility-v2.excalidraw) · [Frozen V2 protocol and actual result](reports/visual-grounder-v2/RESULTS.md).

![Read-only live V2 diagnostic and action guard](public/media/diagrams/g1-visibility-v2-diagnostic.svg)

[Editable Excalidraw](public/media/diagrams/g1-visibility-v2-diagnostic.excalidraw) · [Actual V2 production browser proof](reports/visual-grounder-v2/DIAGNOSTIC_CANDIDATE.md).

![G1 pose controller and measured feedback](public/media/diagrams/g1-pose.svg)

[Editable Excalidraw scene](public/media/diagrams/g1-pose.excalidraw) · [Pose validation details](docs/g1.md)

## Qualification boundary and remaining work

[Final qualification notes](docs/final-qualification-notes.md) preserve actual negative multi-step possession, regulation-height shooting, longer airborne pass and wider free-racket tests. Independent native V2 shadow studies remain inert/read-only, and the exact upstream NeDO T4/Triton and checkpoint-rights gates remain unexecuted. The verified draft PR11 runtime is unchanged by this source-only evidence closure. Full sports games, learned action grounding and a neural physics solver are not yet qualified.

## Robot Arena

The [Arena](https://robots.advay.ca/arena) has two sports. Both run locally. Use **½ speed** or the camera controls to study a play.

- **[Basketball](https://robots.advay.ca/arena)** opens a 3v3 game to 11. Watch the robots draw a defender, pass to an open shooter and fight for a rebound. Call a jumper, three, bank layup or dunk, then replay the shot at half speed. The game uses simplified body physics. The [G1 lab](https://robots.advay.ca/arena?mode=shot) simulates individual joints and a two-handed shot in MuJoCo.
- **[Badminton](https://robots.advay.ca/arena/badminton-return)** starts with two robots playing a full rally. Practice eight different strokes, simulate batches and train the racket over five rounds. The supported rally uses fixed grips. Choose **Forehand** for the free-racket experiment.

[Motion, tuning and checks](docs/arena.md) explains how the browser simulates each drill and where the controllers still miss.

<details>
<summary>Earlier controllers, experiments and stationary benchmarks</summary>

### Original close-range lift

The original scripted lift used the same free-base robot, two rubber hands and 29 force-limited servos. Its native perturbation tests recorded 11 baskets and 12 stable recoveries in 12 trials. The negative control without a swing missed.

![Humanoid sports contact and scoring](public/media/diagrams/humanoid-arena-shot.svg)

[Editable Excalidraw diagram](public/media/diagrams/humanoid-arena-shot.excalidraw) · [Exact G1 basketball physical contract and evidence](docs/g1-basketball.md)

Separate CPU trajectory-parameter CEM research (136 actual training/selection rollouts) initially scored 11/12 versus scripted 9/12, but 90 later independent paired trials scored **79/90 for both** (calibrated 53/60 vs 52/60, expanded 26/30 vs 27/30), all recovered and retained original actuation caps. An actual NVIDIA T4 CUDA backend probe agreed 8/8 with native CPU; a bounded 30-rollout CUDA CEM smoke exported the unchanged initial setpoints and did not improve CPU holdout (both 5/8; CUDA disagreement retained). This verifies CUDA execution, not a learned advantage. [Complete raw CPU/CUDA evidence and limits](docs/g1-basketball.md) · [Bounded Colab G1 notebook](notebooks/G1_basketball_learning.ipynb) · [Measured gravity and 1× timeline](docs/g1-basketball-timing.md).

### Articulated basketball possession

[Open ball possession](https://robots.advay.ca/arena/carry) for a finite scripted supported step with a regulation-size basketball (24 cm diameter, 0.62 kg) on a 28 × 15 m court. The same free-base articulated G1 uses its original 29 force-limited position servos; both palms retain actual contact with the unbound ball for every one of 6,300 ticks in a 12.6-second nominal replay. Measured ball displacement is 3.70 cm, pelvis 3.74 cm and swing foot 5.24 cm. All eight contact pads recover. Five of six independently perturbed native trials meet every strict gate; the sixth loses contact for 6 ms at the initial raised-ball perturbation and recovers, but remains a failure. Native and browser WASM nominal replays agree. Playback targets real-time (1×) and reports when slower rendering lags. This is genuine physical possession in a calibrated finite exercise, not a dribble, continuous learned walk, or match.

![Actual physical possession and support during a step](public/media/diagrams/g1-basketball-possession.svg)

[Editable Excalidraw](public/media/diagrams/g1-basketball-possession.excalidraw) · [Exact source and evidence](docs/g1-basketball-carry.md).

The separate [attributed Brunson learned-dribble research](docs/brunson-dribble-research.md) evaluates an external MIT-licensed actor without mid-episode ball respawns. The complete native six-seed bank includes two 20-second successes and four early losses (106 credited cycles); the exact browser-WASM path only credits nine cycles and no complete episode despite close isolated ONNX inference parity. The pinned reproducibility scripts and all failures are retained. No live learned dribble route, bundled external weights, or claim of a newly trained robust dribble is warranted. Separately, the possession court uses a regulation-height hoop and ball with actual native drop rebound calibration; it is not the upstream actor's world.

A subsequent actual T4 warm-start PPO pilot of that attributed actor completed 1,280 control transitions, but degraded paired independent native performance from 34 to 15 physical cycles with no full-duration episodes in either bank. No candidate weights are shipped. Our separate [regulation-ball physical dribble curriculum](docs/regulation-dribble-curriculum.md) achieved one cycle in 17/20 independent trials against 10/20 calibrated fixed control; a second distinct rebound-strike stage attained two cycles in only 2/20 against 0/20 fixed feedback, then lost the ball. A [separate exact 48-case native/WASM oracle](docs/g1-dribble-chain-cuda.md) also confirms sparse extra cycles in the predeclared calibrated/stress banks and a separate actual Tesla T4 probe matched 16/16 native cycle classifications. One bounded CUDA CEM generation across 20 physical training/selection worlds retained the original parameters, with the same 16/16 paired repeat holdout and no improvement. No full-duration episode or GPU improvement is claimed. These are measured but weak finite skills, not sustained dribbling or legal moving play. Source, case banks and editable research diagrams remain separate from the live arena.

### Reciprocal physical basketball exchange

[Try two-player exchange](https://robots.advay.ca/arena/reciprocal). Two original free-base 29-servo G1s pass the same unbound regulation ball from Blue to Coral and return it to Blue without any intermediate state reset. Real first/second free flights are .100/.112 s and exclusive held contact 2.896/2.914 s; both bodies recover with real sole contacts. Native and WASM agree on every one of 49 paired decisions: nominal1/1, calibrated19/20, wider stress9/20, no-return0/4, fixed receiver1/4. Actual Chromium nominal/repeat, no-return and stress failure, physical export and mobile verified. Close-range practice only, not a full game or a generalizable learned basketball policy.

Optional **three-transfer research** keeps the same ball and roles A→B→A→B through actuator-only preparation. Exact native/WASM 49/49 classifications; independent calibrated 15/20, wider stress 5/20 (third passes 15/15 and 5/6 conditional on prior reciprocal success), no-third-release 0/4, fixed-third receiver 1/4. Nominal elapsed 16.0 s. Actual production Chromium completed the nominal three-transfer and matched no-third-release negative, both 16.0 s, with the explicit optional 3D drawing freeze while physical solving and live measured metrics continued; the live drawing accurately resumed at current solver time. Full visual quality remains default, and the two-transfer default was separately rendered. Two-transfer remains the default; wider-stress robustness and full-game play are not established. [Source and raw evidence](docs/evidence/g1-triple/README.md) · [Editable Excalidraw](public/media/diagrams/g1-basketball-triple.excalidraw).

Optional **acquire, step and pass** on the same route uses actual gravity-based cradle settlement, a supported possession step and physical airborne catch in one continuous paired world. Native/WASM 53/53 across qualification and negatives; acquired positives 20/20 calibrated and 20/20 wider matched independent resets (immediate-contact baseline 4/20 and 3/20). Actual 18s nominal solver duration, ball ~38mm and swing foot ~52.5mm advance, bilateral physical grip throughout carry. No-step/no-release physically fail their corresponding gates. Actual production Chromium verified nominal, both negatives, a wider held-out positive and unchanged two-transfer default with explicit rendering-only pause/live solver and accurate current-pose redraw. The default stays two-transfer. Close-range drill only, not legal dribble or full sport. [Source and raw evidence](docs/evidence/g1-carry-pass/README.md) · [Editable Excalidraw](public/media/diagrams/g1-basketball-carry-pass.excalidraw).


![Physical two-player reciprocal ball exchange](public/media/diagrams/g1-basketball-reciprocal.svg)

[Editable Excalidraw](public/media/diagrams/g1-basketball-reciprocal.excalidraw) · [Exact two-player source and independent evidence](docs/g1-basketball-reciprocal.md).

### Learned G1 foam-ball footwork practice

[Try Dodgeball footwork](https://robots.advay.ca/arena/dodgeball). The same licensed official G1 actor executes a voluntary sidestep away from a premarked lane as a genuinely free rolling 7-inch 140 g foam proxy passes. Eight matched native/actual WASM sidesteps give zero ball contact and recovered support, with 5/8 neutral trials physically contacting legs/feet and three naturally passing. Four additional perturbed trials pass. This is a voluntary lane-clear cue (not ball-aware reaction or a catch). Real sidestep ~0.757 m and supported swings 6/5, original force limits, Earth gravity and 1000 solver ticks in 5 s. Physical catching and broader sport remain unqualified: earlier palm-only and articulated trials failed sustained retention, and a separately audited wrist/palm nominal three-second hold passed only 8/12 independent perturbations (four floor escapes). A [separate passive foam receive experiment](docs/g1-foam-aligned-wrist-receive.md) uses a tiny measured Jacobian correction on the distinct high-gain standing body: nominal plus 16/16 gentle vertical releases passed both native and actual WASM (≥2.168 s real bilateral palm contact, recovered eight sole pads). This is not a thrown/moving catch or the locomotion actor. No catch UI; all earlier failed cases retained.

![Actual foam-ball physical avoidance comparison](public/media/diagrams/g1-foam-dodgeball.svg)

[Editable Excalidraw](public/media/diagrams/g1-foam-dodgeball.excalidraw) · [Exact source physical limitations](docs/g1-foam-dodgeball-defense.md).

### Real G1 soccer ground practice

[Try soccer ground practice](https://robots.advay.ca/arena/soccer). A separate exact physical soccer model uses the unchanged attributed Unitree learned gait, a free 0.11 m radius/430 g ball, and a measured compliant turf calibration (not FIFA certification). Genuine foot-only nominal pass 0.385 m in 5 s and close dribble 0.704 m in 7 s with seven separated actual foot-contact episodes, no other body contacts, real recovery; neutral no movement/contact. Fresh heldout ground pass and bounded experimental local-frame dribble 15/16 actual WASM each (dribble native 16/16); the 0.6433 m shortfall against the locked 0.65 m gate is explicitly shown as incomplete. All 51 exact reusable runtime ORT/MuJoCo WASM trials reproduce prior WASM classifications. Actual production Chromium and mobile verified with both full-rendered pass and explicitly optional 3D draw freeze (solver/metrics continue; default full rendering). No trained soccer actor, opponent, goal scoring or match.

![Physical soccer ground practice and evidence gates](public/media/diagrams/g1-soccer-ground.svg)

[Editable Excalidraw](public/media/diagrams/g1-soccer-ground.excalidraw) · [Physical source, calibration and all failures](docs/g1-soccer-physical-ground-skills.md).

### Paired articulated humanoid volleyball defense

Actual two-G1 practice court at `/humanoid-defense`. Both official free-base
robots perform an actuator-driven guard and recovery; one passively
released soft practice ball makes real measured hand contact. No full
match, scoring, learned locomotion or physical robot dispatch is claimed.

![Paired articulated G1 defense architecture](public/media/diagrams/humanoid-defense.svg)

[Editable Excalidraw](public/media/diagrams/humanoid-defense.excalidraw) ·
[Exact model, tests and limits](docs/humanoid-defense.md).

### Paired humanoid volleyball pass

[Live practice pass](https://robots.advay.ca/humanoid-pass) · [Technical and reproduction guide](docs/humanoid-pass.md). Two original G1s share a physical court; Blue's bounded two-hand swing transfers a regulation-size 270 g volleyball over the scaled rail to Coral's guard. Actual nominal clearance, active send, receiver contacts, matched no-swing control and all 12 held-out stress outcomes (8 passed, all recovered), plus measured −9.81 m/s² free-flight gravity. A real 1 m drop exposed the original overdamped floor rebound (0.01526 m); the sport-ball-only floor-contact calibration now gives 0.628515 m rebound and 396.82 N sampled normal force (native/WASM exact match to this checked nominal case). This is a simulator fit to FIVB nominal reference ranges, not laboratory homologation. This is a scripted close-range transfer, not a legal serve, learned controller or rally.

![Paired physical pass architecture](public/media/diagrams/humanoid-pass.svg)

[Editable Excalidraw](public/media/diagrams/humanoid-pass.excalidraw) · [Attributed bounded synthetic motion-tracking PPO research path](docs/volleyball-reference.md). The external MIT code reference and its staged/recorded examples are not our own learned motions or evidence of a live solved rally. Our subsequent actual Tesla T4 PPO runs (2,304 initial + 61,440 additional nominal transitions) completed but both independent 32-attempt evaluations recorded zero hits and all 32 falls; no failed policy is shipped. A subsequent actual static balance teacher failed all 32 nominal/perturbed attempts, so the gated balance-stage PPO was not launched. Raw reports and the balance-first curriculum are linked in the research guide.

The new **two-touch exchange** mode adds an actual Coral arm return over the same net: two clear crossings, independently measured −9.81 m/s² outbound/return flights, matched fixed-Coral negative and actual recovery. Five of twelve held-out exchange trials meet the strict gate; all twelve recover. [Native exchange report](public/humanoid-pass/exchange.json) · [Editable Excalidraw](public/media/diagrams/humanoid-exchange.excalidraw). Not a legal match or learned rally.

![Active two-touch practice exchange](public/media/diagrams/humanoid-exchange.svg)

**Articulated teammate and receiver research:** [actual two free G1 teammate receive/set](docs/articulated-teammate-volley.md) uses independent source actors and measured physical contacts. Native adaptive 8/16 vs static active 3/16, fixed B 0/16; opposite-facing wider strict 1/16, fixed 0/16, experimental uncalibrated palm material, no regulation learned rally. [Facing-negative experiments](docs/volleyball-facing-research.md) and [isolated actual A-release→B receiver](docs/volleyball-receiver-curriculum.md) retain all 50 healthy source releases, isolated strong active6/24 vs static6/24 vs fixed0/24, observed-intercept preposition2/24 vs baseline6/24, later feedback strong7/24 vs4 but weaker weak-gate/body-contact outcomes. Real contacts and failed control cases, not shipped gameplay.

**Learned sports foundation (research):** the [licensed G1 frozen-teacher compatible court](docs/volleyball-learned-base.md) preserves the qualified 98→29 actor and original 5 ms model. Actual native/WASM zero-residual tests retain all six commands, plus passive volleyball hand/net contact. A bounded CUDA-only ball-aware residual curriculum is prepared; no trained sports result or live learned match is claimed. The separate [scaled standing-volley research](docs/standing-volley.md) preserves 0/200 initial directional trials and active 3/12 versus fixed 5/12, and later 9/24 vs fixed 8/24 selector outcomes; no reliable improvement. The [source-derived articulated hand model](docs/articulated-volley.md) isolates 29 learned actor channels from 14 independent finger motors, preserves six native/WASM locomotion commands, and measures real active finger motion and contacts (12/12 active and 12/12 fixed low-hand contacts), but no qualified upward two-release set. [Exploratory uncalibrated hand material](docs/volleyball-upward-tap.md) gives 16/16 low upward releases versus fixed 15/16 (median apex gain .052/.021 m), all 48 second-contact attempts fail before floor and 60 further schedules fail recovery. A [stricter subsequent low two-tap experiment](docs/volleyball-two-taps.md) improves first-tap gate to 15/16 versus 0/16 fixed (median apex .110/.024 m), but audited two contacts plus recovery qualify only 5/16 active versus 2/16 control. An [adaptive measured-ball feedback follow-on](docs/volleyball-adaptive-intercept.md) records strict5/16 versus static3/16 and no-second0/16; horizontal release worsened, so no advancement. No production material, third hit, sustained volley or learned sport claim.

## Stationary sports-physics practice benchmarks (not humanoid games)

[Open the basketball shot benchmark](https://robots.advay.ca/arena/basketball) to shoot with manual power or a bundled learned one-action policy, change hoop distance, compare actual makes and misses, and review the shot trajectory. The same free ball, motor-driven paddle, collision geometry and exact scoring rule are used by browser MuJoCo and native sports training. This is a narrow simulation shooting skill, not humanoid basketball or multi-agent competition. These stationary drills are separate calibration and policy benchmarks, not the new articulated G1 Arena. General humanoid walking, sports understanding and team gameplay require additional physical training and verification.

![Arena shot and scoring state machine](public/media/diagrams/arena-shot.svg)

[Editable Excalidraw diagram](public/media/diagrams/arena-shot.excalidraw) · [Arena architecture and supported skills](docs/arena.md)

The shipped CPU-trained shot policy passed 60/60 independent holdouts (fixed 48/60, random 8/60). A real Colab Tesla T4 CUDA evaluation of those same coefficients passed 12/12. A separate bounded two-iteration CUDA CEM training pilot produced 9/12 on both CUDA and CPU holdouts, below the fixed baseline's 10/12; it verifies the GPU training path, not a better policy. The stronger CPU-trained policy remains bundled. See the [exact reports and reproducible training guide](training/sports/README.md#verified-tesla-t4-colab-integration-not-a-replacement-policy).

### Articulated badminton research

[Open the experimental G1 wrist-racket lab](https://robots.advay.ca/arena/humanoid-badminton). A real wrist-mounted racket contacts a free shuttle with modeled aerodynamic drag, actual free-base whole-body dynamics, net-crossing and landing gates. Three deliberately selected native serves score, but just **2/24 independent randomized serves meet the complete gate** (2/12 narrow, 0/12 broad; 17/24 active contacts and 24/24 recover). Native and WASM match all 28 evaluated score, active-contact and recovery decisions (net-contact classification 26/28, retain continuous landing differences up to 0.4363 m). These selected physical returns are genuine but not reliably generalizable, not a trained controller or a complete game. Four-stage whole-body PPO research infrastructure is not a trained result.

![G1 research racket contact and verification](public/media/diagrams/g1-badminton-return.svg)

[Editable Excalidraw](public/media/diagrams/g1-badminton-return.excalidraw) · [Exact native/WASM report and research limitations](docs/g1-badminton-research.md).

Further [native readiness research](docs/g1-badminton-learning.md) retains small 10%/20% post-settle residuals that satisfy strict functional tracking 12/12 each, but only at very low racket heights; 30%, both larger readiness PPO pilots and learned ranker fail the intended advancement gates. No new CUDA execution or failed actor weight is shipped. A separate [articulated free-racket grip](docs/g1-free-racket-grip.md) uses actual 14 source finger servos and a physically free 88 g racket, not a fixed joint: independent moving grip 10/12 narrow and 2/8 broad versus fixed 0/20, exact native/WASM 40/40 outcome agreement and 1.514 mm max endpoint difference. This is real moving grip with an initial seated racket; not autonomous pickup, trained strike, or browser gameplay.

![Measured free racket physical grip](public/media/diagrams/g1-free-racket-grip.svg)

[Editable Excalidraw](public/media/diagrams/g1-free-racket-grip.excalidraw) · [Curated actual research summary](reports/sports/badminton-learning/learning-summary.json).

### Side-on free-racket humanoid return

The original side-on qualification used the earlier stroke. A measured physical side-on whole-body approach with seated free racket precedes an explicitly separate cold incoming feed. The unchanged official G1 velocity actor and bounded scripted strike use 14 articulated fingers, original force-limited joints, a genuinely free 88 g racket, actual cork/stringbed contacts and 5 g shuttle drag. At 0.5 ms solver resolution, independent native and actual WASM both achieved **9/12 legal active returns vs 0/12 matched passive**; 24/24 classifications agree, all retained grip and recovered, and max matching legal clearance discrepancy was 0.851 mm. Three heldout misses remain. Actual production Chromium passed the legal feed, no-score passive control, heldout miss, frozen-time pause/resume, mobile and accessibility gates. The live rendered headless run measured **0.31×**, not real-time; the worker preserves every 2,000 Hz tick and uses measured physical time. This is a narrow calibrated staged practice, not autonomous pickup, continuous rally, learned stroke or full game.

![Side-on physical free-racket return and independent qualification](public/media/diagrams/g1-badminton-side-on-return.svg)

[Editable Excalidraw](public/media/diagrams/g1-badminton-side-on-return.excalidraw) · [Exact physical, material and browser proof](docs/g1-badminton-side-on.md).

### Badminton return practice

[Open the badminton return benchmark](https://robots.advay.ca/arena/badminton). Adjust an incoming planar serve's speed and height, then choose a manual racket height and stroke delay or use the bundled learned two-action policy. The browser uses the same MuJoCo contact, quadratic shuttle drag and active-strike/net-clearance/landing gates as the native training task. This is a stationary racket return skill, not whole-body badminton or full rallies. The bundled CPU-trained policy scored 51/60 independently randomized legal returns (85%) versus 40/60 fixed actions and 12/60 random actions. CPU and Node MuJoCo WASM agreed on all 180 held-out decisions across these three policies; nine learned attempts still failed. Badminton CUDA training is not implemented; basketball and locomotion have separate real T4 evidence.

![Badminton return and learning diagram](public/media/diagrams/badminton-return.svg)

[Editable Excalidraw diagram](public/media/diagrams/badminton-return.excalidraw) · [Native training and evaluation](training/sports/BADMINTON.md)

</details>

## How learned movement works

![Control loop showing the VLA and planner choosing a fitted-gait or opt-in ONNX PPO controller, with MuJoCo and feedback closing the loop](public/media/diagrams/control-loop.svg)

[Editable Excalidraw diagram](public/media/diagrams/control-loop.excalidraw) · [Browser controller guide](docs/continuous-browser.md) · [Natural-language planner guide](docs/phase2-control.md)

The VLA and planner still choose a skill and target. The optional PPO model reads live simulated joint and base state at its control interval and produces continuous bounded actuator positions. MuJoCo advances the robot under gravity and contacts; feedback informs the next control. Matching robot/ONNX checks and per-skill qualifications gate use, and the legacy controller remains the default.

![Training pipeline showing Colab CUDA and optional Warp worlds, checkpoints and ONNX export, held-out qualification, then local browser WebGPU or WASM and MuJoCo WASM](public/media/diagrams/training-pipeline.svg)

[Editable Excalidraw diagram](public/media/diagrams/training-pipeline.excalidraw) · [Detailed training instructions](docs/locomotion.md) · [Colab notebook](notebooks/Learned_locomotion.ipynb) · [Open in Colab](https://colab.research.google.com/github/advayc/vla-sim/blob/main/notebooks/Learned_locomotion.ipynb)

| Layer | What it does |
| --- | --- |
| **NVIDIA CUDA / PyTorch** | Explicitly selected training device for PPO model and optimizer. |
| **MuJoCo Warp** | Optional CUDA-batched physics backend. CPU MuJoCo remains available for reproducible diagnostics. |
| **ONNX Runtime Web** | Local browser inference via WebGPU when available, with WASM fallback. Browser MuJoCo itself stays WASM. |

To create a Colab kit, run `python scripts/package_locomotion.py`. Open the notebook, select a GPU runtime, upload `artifacts/Robot-locomotion-training.zip` (or fetch an exact public revision in the notebook), start with the bounded budget, and download the matching ONNX/JSON, checkpoints and evaluation before disconnecting. A real Colab Tesla T4 run compiled Warp CUDA kernels, processed 256 policy transitions across four worlds, completed one PPO update, and produced an exact export that passed 16/16 separate native CPU MuJoCo holdout trials. [Run evidence and checksums](docs/locomotion.md#verified-colab-t4-integration-run). This is a bounded GPU training-path proof, not a speed or train-from-scratch benchmark. Browser WebGPU and the earlier CPU policy artifacts are separate evidence.

The [phase 1–2 evidence report](docs/phase1-2-preview.md) describes the tested capabilities and what remains out of scope. On the site, see [Learned control and GPU training](https://robots.advay.ca/learn#learned-control).

Both diagrams are editable vector Excalidraw scenes. Their SVG previews are generated from the same scene geometry; run `python scripts/learning_diagrams.py` to reproduce them.

## Make it yours

**Try an already fine-tuned model.** Open **Teach → Import file**, select [examples/tuned.onnx](examples/tuned.onnx) from the checkout or local ZIP and return to **Instructions**. Try *Take the oath* with the biped or *Conduct the orchestra* with the arms. **Restore original** switches back. [See the training run and test commands](reports/adaptation.json).

In **Teach**, name a cue such as *Greet the room*. Enter *Walk forward 10 cm, then wave both hands* as a custom routine and choose **Train locally**. Click the saved cue to run it. To create a new movement, select **A new joint movement**, set one or more joint targets, add poses and preview the result. **Export all** saves the examples as JSONL. **Inspect joints → Save demonstration** records the last completed run with camera observations and joint samples.

The browser fits a small personal classifier and motion trajectories. For neural fine-tuning, the [Python guide](docs/training.md) and [notebook](notebooks/Fine_tune.ipynb) start from the [checkpoint](checkpoints/policy.safetensors) and export a replacement ONNX file for **Teach → Import file**. The optional Colab path runs in Google’s cloud and requires uploading the training ZIP there.

Run `npm run bundle` to create `artifacts/Robot-local.zip` and `artifacts/Robot-training.zip`. The simulator archive contains the built site and a loopback launcher. The training archive contains the notebook, weights, replay data and sample lessons. Neither package includes your saved browser examples or personal demonstration files.

## Scope and evidence

[Development milestones and qualification gates](docs/development-gates.md) distinguish real physical practice and measured research from unfinished continuous humanoid sports, learned motion, and learned physics. [Phase evidence and remaining work](docs/phase-evidence-map.md) tracks verified scopes, failed attempts and next candidate integration separately.

The task-specific policy learns from [HuRIC commands](https://github.com/crux82/huric), [simulated Panda demonstrations](https://huggingface.co/datasets/av120/panda-pick-place-lerobot-14-24-53_01-06-2026), generated instructions and synthetic observations. It combines learned perception, task choice, steering and gripper profiles with explicit sequencing, target checks, fitted gaits and inverse kinematics. It works with a limited vocabulary of objects, skills and spatial relationships.

The raw network got all labels right for 94 of 100 author-written test phrases. The complete simulator passed 300 seeded trials using its rendered camera. These trials repeat known prompts across changed scenes. See [validation](docs/validation.md) for tolerances, failures and reproduction commands.

The two Arduino builds approximate the original sketches. Their dimensions, masses and motor responses are estimates. Spot and the arms use adapted MuJoCo Menagerie assets. Everything runs in simulation on a flat floor. No code sends commands to physical robots.

[Source notes and licenses](public/licenses/index.txt) · [Data preparation](training/replay/README.md) · [Video production](film/README.md)

### Interactive training and benchmark lab (Phase 4)

Open [Training lab](https://robots.advay.ca/training) in the main site's navigation.
Choose a locomotion body, command modes, explicit CPU / CUDA backend,
bounded rollout budget and reward weights. Download the generated notebook or
the exact validated config, run it on your own Colab or local runtime, then
import the trainer's evaluation report. Inspect **recorded** PPO rewards,
checkpoint selection and independent held-out skill trials; no fabricated live
learning curves or CUDA claims in the browser.

![Training lab: configuration, CUDA or CPU training, checkpoint export, validation and browser inference](public/media/diagrams/training-lab.svg)

The research ladder uses version-locked actual reports, SHA-256 checks, matched independent physical evidence and explicit failed outcomes. It separates native CPU, WASM, actual CUDA and browser verification without automatically promoting experimental policies. [Research ladder details and reproducibility](docs/training-lab.md#version-locked-research-ladder).

![Research evidence ladder](public/media/diagrams/research-ladder.svg)

[Cross-embodiment stationary recovery benchmark](docs/embodiment-recovery-benchmark.md): four exact source controllers, thirteen matched physical reset scenarios each, actual native and WASM decisions and trajectory parity, separate recorded wall timing and explicit failed cases. No cross-body leaderboard.

![Physical recovery benchmark](public/media/diagrams/embodiment-recovery-benchmark.svg)

[Editable Excalidraw diagram](public/media/diagrams/training-lab.excalidraw) ·
[Reproduce the experiment and interpret evidence](docs/training-lab.md)

### Deformable physics baseline

Open **Deformables** from the training lab (or `/flex`). The interactive
elastic mesh and rigid ball use actual MuJoCo 4.2 finite-element and contact
dynamics, with measured stiffness comparison, reset, pause and report export.
This is a conventional baseline, **not** NeDO or learned physics. [Pinned NeDO research prerequisites and actual portable conventional trajectory](docs/nedo-qualification-plan.md) retain independent native/WASM mesh and ball measurements and an unexecuted asset-free proposed CUDA smoke. No checkpoint or learned solver is bundled. The exact medium-material trial has 61 full 81-vertex frames and 1,501 free-ball poses, with all stored coordinates matching independently between native CPU and WASM CPU to nine decimals; 1,246 contact ticks agree, peak sag 18.81478 cm, zero anchor drift. These measurements are conventional MuJoCo, not NeDO. Official NeDO source audit confirms CUDA-only branch and a proposed 300-step procedural smoke, untouched and unexecuted until rights and environment are verified.

![Conventional flex trajectory parity and separate unexecuted NeDO gates](public/media/diagrams/flex-qualification.svg)

[Editable Excalidraw](public/media/diagrams/flex-qualification.excalidraw) · [Source audit and actual raw comparison](docs/nedo-qualification-plan.md).

![Elastic net conventional solver architecture](public/media/diagrams/flex-baseline.svg)

[Editable Excalidraw source](public/media/diagrams/flex-baseline.excalidraw) ·
[Reference report, task limitations and NeDO verification path](docs/deformables.md)

### Separate free-held racket research

[Free racket active contact](docs/g1-free-racket-strike.md): 12/12 independent physical contact after moving grip vs 0/12 passive, but 0/12 legal returns; actual separately qualified stringbed contact material. [Table-tennis research](docs/g1-table-tennis-research.md): earlier apparently valid bounce was non-passive in stress tests and is rejected. New 0.25 ms passive material independently passes checks, actual staged native legal return 11/12 vs passive0/12, one real miss; actual same-live-ONNX independent native/WASM 24/24 legal classifications (each 11/12 active, 0/12 passive), all actual energy/grip/recovery, max clearance delta 2.592 mm versus fixed 20 mm gate, landing delta 6.234 mm. Prior manually reconstructed actor 2.37 cm nominal mismatch retained. Narrow staged free-paddle incoming-feed return, not a trained racket policy. The separate [actual table-tennis practice route](https://robots.advay.ca/arena/table-tennis) uses the same pinned 4,000 Hz actual MuJoCo WASM solver, live exact ONNX actor and real articulated fingers/paddle bodies; actual Chromium legal/passive/held-out miss, energy/grip/recovery and mobile accessibility passed. The interface shows measured .30–.37× on shared software CPU and never pretends real-time motion. [UI source and exact timing evidence](docs/g1-table-tennis-ui.md). No opponent, service, continuous rally or full match.
