# Robot

[Open the simulator](https://robots.advay.ca/) · [Play a sport](https://robots.advay.ca/arena) · [See how it works](https://robots.advay.ca/learn) · [Watch the tour](https://robots.advay.ca/about#robots)

Tell a biped to follow a moving target, take Spot around a figure eight, or use both arms to lift two cubes. Select **Unitree G1** to call plays in seven sports. Everything runs in a browser simulation.

![The biped, floor markers, overhead camera and instruction panel](public/media/site/simulator-light.webp)

## Move a robot

Choose a robot, type an instruction and press **Enter** or **Run**. **Browse all** searches its repertoire. Clicking an example runs it immediately.

| Robot | Try this |
| --- | --- |
| [Biped](https://robots.advay.ca/?robot=biped) | Walk diagonally left 15 cm, then shadowbox starting with your left hand. |
| [Quadruped](https://robots.advay.ca/?robot=quad) | Balance on three legs with your rear right paw raised. |
| [Spot](https://robots.advay.ca/?robot=spot) | Trot a circle clockwise with a 50 cm radius. |
| [Twin arms](https://robots.advay.ca/?robot=arms) | Move green forward 12 cm, then shift it 10 cm to the right. |

For one move at a time, open **Move**. Tap a button or use its key while the text box is unfocused.

| Keys | Walking robots | Twin arms |
| --- | --- | --- |
| **Q W E** | Turn left, walk forward, turn right | Pick up red, green or blue |
| **A S D** | Step left, back up, step right | Place the held cube on yellow, purple or orange |

Stop during a carry and you can still place the cube. If both grippers are full or a grip stopped partway, select **Open both grippers** to put the cubes down.

Drag a marker while the robot follows it. Ask “Which is closer, red or blue?” and then say “go there”. Use **Redirect** to change course at the next movement boundary. **Space** pauses or resumes, **Esc** stops and **R** resets.

## Play as Unitree G1

Choose a sport from the **Unitree G1** menu and give one instruction. A call can set up the next shot, serve or possession. The simulation decides the outcome. A goalkeeper can still save a well-aimed kick.

| Sport | Try this |
| --- | --- |
| [Basketball](https://robots.advay.ca/arena) | Drive and kick for a three. |
| [Badminton](https://robots.advay.ca/arena/badminton-return) | Hit a jump smash. |
| [Table tennis](https://robots.advay.ca/arena/table-tennis) | Return it cross court. |
| [Volleyball](https://robots.advay.ca/arena/volleyball) | Serve deep to the left. |
| [Dodgeball](https://robots.advay.ca/arena/dodgeball) | Throw a low skimmer. |
| [Penalties](https://robots.advay.ca/arena/penalties) | Aim for the top left corner. |
| [Baseball](https://robots.advay.ca/arena/baseball) | Pitch a changeup and swing late. |

Try “pause”, “resume” or “replay” once play has started. Each court understands a limited set of English requests. The [sports guide](docs/arena.md) describes each game's physics, trained components and programmed assists. The [small Python controllers](tiny/README.md) show how individual plays work.

Typed commands and inference stay on the device. The optional microphone on supported browsers needs permission. Your browser may send speech to an online recognition service. A final transcript runs immediately. Tap again to cancel listening.

## Teach a routine

Open **Teach a routine** to give a sequence a name or record up to ten joint poses. Preview it, then select **Train locally**. The simulator keeps up to 96 lessons in this browser. Use **Export all** to back them up as JSONL before changing browser, host or port.

To try a different policy, use **Import file** with [the sample ONNX model](examples/tuned.onnx). Ask the biped to “take the oath”. **Restore original** returns to the built-in policy. For training your own model, see the [fine-tuning guide](docs/training.md), [notebook](notebooks/Fine_tune.ipynb) and [training lab](docs/training-lab.md).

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

Use Node.js 24, npm, Python 3.9+ and a browser with WebGL 2 and WebAssembly SIMD.

```sh
npm ci
npm run build
npm start
```

The launcher opens [127.0.0.1:5193](http://127.0.0.1:5193/) or prints another free port. Keep the terminal open. For development, `npm run dev` watches the browser bundles and runs Next.js.

`npm run bundle` creates `artifacts/Robot-local.zip` and `artifacts/Robot-training.zip`. Extract the local edition and run `python3 scripts/serve.py` or double-click `Robot.command` on macOS. It includes the models, meshes and fonts for offline use.

## Work on the simulator

The four main robots share a vision–language–action policy. A frozen MiniLM encoder processes the instruction. The policy combines those features with a 96 × 96 overhead image and the robot’s pose. A planner handles ordering, distances and references. Body-specific controllers drive MuJoCo, and Three.js draws the scene. G1 sports use separate controllers.

- [Language and perception](src/model) · [Motion and physics](src/sim) · [Rendering](src/scene) · [Sports](src/arena)
- [Training data and architecture](docs/research.md) · [Control limits](docs/phase2-control.md) · [Validation](docs/validation.md) · [Licenses](public/licenses/index.txt)

Run `npm test` for model and simulation checks and `npm run test:catalog` to exercise the command examples. Browser tests use the static export from `npm run build`. Install Chromium with `npx playwright install chromium` or set `CHROMIUM_PATH` to a local Chrome executable.

```sh
npm run test:site
npm run test:startup
npm run test:commands
npm run test:workspace
npm run test:sports
```

Run `npm run benchmark:lessons` to time replacing one ten-pose movement in a full 96-lesson library. Append `-- --slow-cpu` to repeat with 4× CPU throttling in Chromium. The benchmark uses an isolated browser profile and checks the saved lessons offline.
