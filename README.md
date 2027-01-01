# Robot

Give four simulated robots instructions in English. Move a marker while a robot walks toward it, swap two cubes, or teach a new phrase. The same browser also runs seven sports with a mix of learned and programmed controllers.

[Open the simulator](https://robots.advay.ca/) · [3v3 basketball](https://robots.advay.ca/arena) · [Badminton singles](https://robots.advay.ca/arena/badminton-return) · [Training and experiments](https://robots.advay.ca/research) · [Watch the 46-second tour in 1080p60](https://robots.advay.ca/about#robots)

![A biped and its three targets beside the command panel in Robot](public/media/site/simulator-light.webp)

## Try a command

Select a robot and type an instruction, or use **Browse all** to search its commands. Select an example to run it immediately. On supported browsers, tap the microphone and say one command in English. A final transcript runs immediately. Tap again to cancel.

| Robot | Example |
| --- | --- |
| [Biped](https://robots.advay.ca/?robot=biped) | Walk forward three steps while waving with your left hand, then give me a high five. |
| [Quadruped](https://robots.advay.ca/?robot=quad) | Follow blue from 15 cm away for 10 seconds, then bow. |
| [Spot](https://robots.advay.ca/?robot=spot) | Inspect the nearest marker, then offer your right paw. |
| [Twin arms](https://robots.advay.ca/?robot=arms) | Line up green, blue and red, then make a triangle with the cubes. |

Ask **Which is closer, red or blue?** Then try **go there**, **face the other one** or **do that again**. Drag a marker in the scene or on the overhead map while the robot follows it. Use **Redirect** to change an ordinary command at the next movement boundary. **Space** pauses, **Esc** stops and **R** resets the simulation.

Typed instructions, camera observations, model inference and physics stay on your device. The optional microphone requires a secure context and permission. Your [browser may send speech to a recognition service](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). Keyboard input works independently.

## How it works

Robot uses a **vision–language–action model** (VLA). A frozen MiniLM encoder turns English into numerical features. A second neural network reads those features, a 96 × 96 overhead image and the robot’s pose. It recognizes a skill, finds targets and chooses steering actions. The model runs locally in ONNX Runtime Web.

For “follow blue from 15 cm away, then bow”, a planner saves the distance and order. A controller uses the model’s blue detection to turn, advance or back up. It checks new images as the marker moves, then shifts the robot’s weight for the bow. MuJoCo simulates gravity and contacts. Three.js draws the result.

The shared network has **149,450 trainable parameters**. Supervised training uses 18,554 labeled instructions, simulated color images, steering examples from a geometric controller, and 3,280 frames from eight simulated pick-and-place demonstrations. The four robots share the network and use different controllers. [How training works](docs/research.md#what-was-actually-trained) covers the datasets, the parts that stay fixed and the separate gait optimization.

![Training the shared policy with language, labeled scenes and arm demonstrations](public/media/diagrams/train-walkers.svg)

In the browser, the retrained network matched the skill, ordered targets and comparison on **112 of 120** conversational phrases, up from 99 for the previous weights. The quadruped improved from 21 to 28 of 30. Both models misclassified six unsupported requests. The simulator also passed 300 seeded WebGL camera trials on known tasks in shuffled layouts. See [validation](docs/validation.md) for the exact prompts, the separate PyTorch scores and the single-image miss.

The [biped](https://github.com/advayc/humanoid-robot) and [quadruped](https://github.com/advayc/Quadruped) approximate the original Arduino builds. Spot and the two Franka Panda arms use adapted MuJoCo Menagerie assets. The vocabulary and available motions are bounded. Everything runs in simulation.

[Interactive explanation](https://robots.advay.ca/learn) · [Model and training data](docs/research.md) · [Language and movement](docs/phase2-control.md) · [Source credits](public/licenses/index.txt)

## Sports

[![The same badminton drill with a standing swing, first jump and higher jump](public/media/site/robot-training.webp)](https://www.advay.ca/projects/robot#demo)

[Watch all seven recordings](https://www.advay.ca/projects/robot#demo) or select **Full demo** for the 46-second tour. The earlier **Training film** compares the first swings and missed shots with later attempts. The [movement notes](docs/arena.md#motion-and-playback) link each sport to its biomechanics references and simulation tests.

| [Basketball](https://robots.advay.ca/arena) | [Badminton](https://robots.advay.ca/arena/badminton-return) |
| --- | --- |
| ![A blue G1 finishing a dunk above a defender](public/media/site/arena-basketball.webp) | ![A G1 jumping to smash the shuttle](public/media/site/arena-badminton.webp) |
| Call **Drive & kick** to set up a three with two passes. Play to 11 with jumpers, layups and dunks, or take turns timing releases on one screen. A 120 Hz simulation combines trained shot and rebound forces with simplified bodies, assisted grips and joint posing. | Play to 21, watch a [full rally](https://robots.advay.ca/arena/badminton-return?drill=rally) or practice eight strokes including the [jump smash](https://robots.advay.ca/arena/badminton-return?drill=smash). A low backhand serve starts the point. Both G1s chase wide returns, lunge at the net and recover for the next shot. MuJoCo simulates one shuttle at 2,000 Hz with fixed racket grips and assisted footwork. |

| [Table tennis](https://robots.advay.ca/arena/table-tennis) | [Volleyball](https://robots.advay.ca/arena/volleyball) |
| --- | --- |
| ![Two G1 robots playing singles on a blue table](public/media/site/arena-table-tennis.webp) | ![Two teams of three in a volleyball rally](public/media/site/arena-volleyball.webp) |
| Follow the ball through the serve and returns. Play one point, a game to 11 or a best-of-three or best-of-five match with deuce and changes of ends. | Watch the receiver dig, the setter move under the ball and the hitter jump against a block. Teams rotate on a change of serve and play to 15, win by two. |
| [**Dodgeball**](https://robots.advay.ca/arena/dodgeball) | [**Penalty shootout**](https://robots.advay.ca/arena/penalties) |
| ![Coral releasing an overhand throw](public/media/site/arena-dodgeball.webp) | ![A keeper diving to parry a penalty](public/media/site/arena-penalties.webp) |
| Three robots a side wind up for overhand throws, jump, duck, sidestep and catch. A hit eliminates the target, a catch eliminates the thrower. Win three rounds to take the match. | Watch the run-up, kick and diving save from behind the striker. Each side has five attempts, with early finishes and sudden death. |

### [Baseball practice](https://robots.advay.ca/arena/baseball)

[![Coral at bat against a Blue pitcher](public/media/site/arena-baseball.webp)](https://robots.advay.ca/arena/baseball)

Choose a fastball or a changeup. Set the swing early, on time or late, or take the pitch. The bat has to meet the ball in flight. Compare pitch speed, exit speed and launch angle from the **Pitcher** and **Hitter** views. Coral scores a fair hit and Blue scores a miss, a take or a foul. First to three wins.

### Watching a game

Drag to orbit and scroll to zoom. Choose **Follow** to track the action. Baseball has a **Wide** view and the other courts offer **Overhead** for spacing. Use **½× replay** to review a play without changing the score.

The first six sports each have at least 20 local CPU training rounds. Baseball uses a programmed delivery and swing. Dodgeball runs 24 rounds, and penalty kicks have separate fits for movement and placement. Open **Experiments → Match training** to compare rounds and see which settings shipped. The older labs remain under **Experiments**. The [sports guide](docs/arena.md) explains the physics, training runs and their limits. The [evidence map](docs/phase-evidence-map.md) covers previous experiments and unresolved failures.

## Teach a routine

Choose **Teach a routine** to save a cue, fit a sequence of joint poses or import [the sample tuned model](examples/tuned.onnx). Save a run to capture camera frames, actions and joint samples. Export your examples before changing browsers or ports.

- [Fine-tune the shared model](docs/training.md) in Python or use the [notebook](notebooks/Fine_tune.ipynb).
- [Enable a compatible walking controller](docs/continuous-browser.md) or [train one](docs/locomotion.md). The standard gaits remain active until you enable a matching policy.
- [Configure a training run](docs/training-lab.md) and inspect its exported evaluation. The [training lab](https://robots.advay.ca/training) runs separately from the command panel.

## Static hosting on Cloudflare Pages

The simulator is a static Next.js export; the worker, models and physics do not require server functions. For a Pages **Direct Upload** deployment, use Node.js 24 and FFmpeg/FFprobe on the build machine:

```sh
npm ci
npm run build:cloudflare
npm run test:cloudflare
# With Chromium installed locally:
npm run test:cloudflare:browser
# Mobile viewport with the WebGPU adapter disabled:
CLOUDFLARE_MOBILE_SMOKE=1 npm run test:cloudflare:browser
```

Upload the contents of `dist/` to a new Pages project. The build keeps the original silent 46-second, 1080p60 tour in the repository, but makes a smaller copy for Pages. It also packages the larger WebGPU WASM binary losslessly; the browser restores the same bytes and retains its WASM fallback. The preflight rejects assets over 25 MiB and more than 20,000 files (dashboard ZIP uploads allow up to 1,000; use Wrangler for bigger exports). Pages serves the same clean URLs and same-origin assets without server functions. The generated headers enable cross-origin isolation and cache only fingerprinted assets for a year.

Keep the existing host and DNS intact while testing the temporary `pages.dev` URL. Verify the workbench, every sport, and video playback before associating `robots.advay.ca` with the Pages project and changing only that subdomain's CNAME to the Pages target. Do not change the apex nameservers. See [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and [custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/). The regular `npm run build` remains available for Vercel and the portable launcher; it does not require FFmpeg.

## Run locally

Use Node 24, npm, Python 3.9+ and a browser with WebGL 2 and WebAssembly SIMD.

```sh
npm ci
npm run build
npm start
```

The launcher opens [localhost](http://127.0.0.1:5193/) or prints a free port. Keep the terminal open while you use the site. On macOS, double-click `Robot.command` to launch it. For development, `npm run dev` runs Next.js and watches the browser bundles.

The build bundles browser modules and workers, then exports static Next.js routes to `dist/`. Vercel and the Python launcher serve the same export. Use `npm run bundle` to build `artifacts/Robot-local.zip` and `artifacts/Robot-training.zip`. The extracted local edition includes the models, geometry and fonts and only needs Python and a browser.

## Verify a change

Run `npm test` for the simulation and model checks and `npm run test:catalog` for the command examples. After building, run the browser checks with Chromium installed. Set `CHROMIUM_PATH` to a local Chrome executable if needed.

```sh
npm run test:site
npm run test:workspace
npm run test:commands
npm run test:language
npm run test:showcase
npm run test:sports
npm run test:humanoid-arena
npm run test:side-on-badminton
```

[Training data preparation](training/replay/README.md) · [Recording tools](film/README.md) · [Earlier controllers and qualification results](docs/experiment-history.md)
