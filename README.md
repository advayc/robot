# Robot

Give four simulated robots instructions in English. Move a marker while a robot walks toward it, swap two cubes, or teach a new phrase. The same browser also runs two sports with their own trained controllers.

[Open the simulator](https://robots.advay.ca/) · [3v3 basketball](https://robots.advay.ca/arena) · [Badminton singles](https://robots.advay.ca/arena/badminton-return) · [Training and experiments](https://robots.advay.ca/research) · [Watch the 39-second tour in 1080p60](https://robots.advay.ca/about#robots)

![A biped and its three targets beside the command panel in Robot](public/media/site/simulator-light.webp)

## Try a command

Select a robot and click its first example, or type an instruction and press **Run**. On supported browsers, tap the microphone and say one command in English. A final transcript runs immediately. Tap again to cancel.

| Robot | Example |
| --- | --- |
| [Biped](https://robots.advay.ca/?robot=biped) | Walk forward three steps while waving with your left hand, then give me a high five. |
| [Quadruped](https://robots.advay.ca/?robot=quad) | Walk a square with 10 cm sides, then bow. |
| [Spot](https://robots.advay.ca/?robot=spot) | Inspect the nearest marker, then offer your right paw. |
| [Twin arms](https://robots.advay.ca/?robot=arms) | Swap the red and blue cubes, then park both arms. |

Try **Which marker is closest?**, drag a marker and ask again. Use **Redirect** to change an ordinary command at the next movement boundary. **Space** pauses, **Esc** stops and **R** resets the simulation.

Typed instructions, camera observations, model inference and physics stay on your device. The optional microphone requires a secure context and permission. Your [browser may send speech to a recognition service](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). Keyboard input works independently.

## How it works

One vision–language–action policy shares a frozen sentence encoder and a smaller trained network across four bodies. A planner combines known skills and checks targets in the scene. Each body has its own controller. In the simulator, MuJoCo computes motion and contacts, and Three.js draws the result. The model sees an overhead camera separate from the viewer.

![Training the shared policy with language, labeled scenes and arm demonstrations](public/media/diagrams/train-walkers.svg)

The base policy matched the skill and both references for **94 of 100** held-out phrases. A separate evaluation passed **300 seeded camera trials** across five configurations, including both quadruped layouts. Those trials repeated known commands in different scenes. The [validation report](docs/validation.md) records the tested revision, tolerances and failure cases.

The [biped](https://github.com/advayc/humanoid-robot) and [quadruped](https://github.com/advayc/Quadruped) approximate the original Arduino builds. Spot and the two Franka Panda arms use adapted MuJoCo Menagerie assets. The vocabulary and available motions are bounded. Everything runs in simulation.

[Interactive explanation](https://robots.advay.ca/learn) · [Model and training data](docs/research.md) · [Language and movement](docs/phase2-control.md) · [Source credits](public/licenses/index.txt)

## Sports

[![The same badminton drill with a standing swing, first jump and higher jump](public/media/site/robot-training.webp)](https://www.advay.ca/projects/robot#demo)

[Watch the 40-second film](https://www.advay.ca/projects/robot#demo) to compare early swings and missed shots with later attempts, then see a ten-shot singles point and a 3-on-3 possession. Choose **Badminton** under the player to replay the serve and both jump smashes in slow motion.

| [Basketball](https://robots.advay.ca/arena) | [Badminton](https://robots.advay.ca/arena/badminton-return) |
| --- | --- |
| ![A blue G1 finishing a dunk against two defenders](public/media/site/arena-basketball.webp) | ![Two G1 players tracking a shuttle across the net](public/media/site/arena-badminton.webp) |
| Call **Drive & kick** to set up a three with two passes. Play to 11 with jumpers, layups and dunks, or take turns timing releases on one screen. A 120 Hz simulation combines trained shot and rebound forces with simplified bodies, assisted grips and joint posing. | Play to 21, watch a [full rally](https://robots.advay.ca/arena/badminton-return?drill=rally) or practice eight strokes including the [jump smash](https://robots.advay.ca/arena/badminton-return?drill=smash). A low backhand serve starts the point. Both G1s chase wide returns, lunge at the net and recover for the next shot. MuJoCo simulates one shuttle at 2,000 Hz with fixed racket grips and assisted footwork. |

Use **Experiments** to compare each recorded round, see which controller shipped and find the older labs. The [sports guide](docs/arena.md) explains the physics, training runs and their limits. The [evidence map](docs/phase-evidence-map.md) covers previous experiments and unresolved failures.

## Teach a routine

Choose **Teach a routine** to save a cue, fit a sequence of joint poses or import [the sample tuned model](examples/tuned.onnx). Save a run to capture camera frames, actions and joint samples. Export your examples before changing browsers or ports.

- [Fine-tune the shared model](docs/training.md) in Python or use the [notebook](notebooks/Fine_tune.ipynb).
- [Enable a compatible walking controller](docs/continuous-browser.md) or [train one](docs/locomotion.md). The standard gaits remain active until you enable a matching policy.
- [Configure a training run](docs/training-lab.md) and inspect its exported evaluation. The [training lab](https://robots.advay.ca/training) runs separately from the command panel.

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
npm run test:showcase
npm run test:humanoid-arena
npm run test:side-on-badminton
```

[Training data preparation](training/replay/README.md) · [Recording tools](film/README.md) · [Earlier controllers and qualification results](docs/experiment-history.md)
