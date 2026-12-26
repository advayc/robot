# Grounded language for official learned G1 locomotion

This follow-on bridges language and actual scene sensing to the **unchanged, attributed official Unitree G1 98→29 ONNX locomotion policy**. The existing compact-robot multimodal classifier has a different embodiment/action contract and is not silently reused or relabeled as G1. Here language parsing, pixel segmentation, conditional selection and bounded goal control are symbolic; physical locomotion is the upstream learned policy. No new multimodal G1 weights, real hardware deployment, sport policy or collision avoidance are claimed.

## Bounded contract

- The entire instruction is parsed before any side effect. At most three complete actions separated by `then`, at most 15 simulated seconds including recovery. Timed movement: 0.5–6 seconds. Distance commands: 0.2–1.2 m, using original qualified forward, reverse and strafe-left vectors. The six known velocity vectors are stand, forward, faster, strafe-left, curved-left-walk, reverse. Rightward/pure turns, other skills, conflicting directions, negation, unbounded requests, unknown suffixes, mixed unsupported clauses and unsafe actions are rejected.
- A read-only scene question does not start, reset or advance physics. One explicit condition can select between separately prevalidated branches; missing/ambiguous comparison markers or nearly tied ranges do not silently select an action.
- An approach must begin with a unique visible named marker **straight ahead** within the tested range and lateral alignment. The known forward velocity vector is issued; the controller reobserves every five committed policy ticks (100 ms simulation), stops at a 0.58 m forward/0.66 m range threshold, then measures after standing recovery. If the marker disappears, becomes clipped/ambiguous, leaves the approach envelope or times out, it commands stand and reports failure rather than inventing steering.
- Distances are estimated from actual free-base displacement projected on the starting measured heading, not nominal speed. The controller stops near the threshold and checks measured arrival after recovery (tolerance max of 0.20 m or 18%). Cross-track deviations and bounded timeouts stop the plan.
- Only a genuinely committed 50 Hz policy step counts. Pause, cancelled inference and UI lag consume no policy ticks. The 21-second original session remains; language admission reserves bounded recovery before its 18-second command cutoff. Manual motion selection is exclusive during a plan. `stop` cancels current movement and requests the original learned stand controller. No root/joint/actuator state injection, no changed model or official checkpoint.

## Actual rendered planar camera

The learned G1 page shows three non-colliding colored paint patches rendered in the existing grid scene. A robot-centered downward orthographic camera follows measured pelvis position and heading; its 128 × 128 RGBA readback covers 4.2 m square. It sees only the isolated marker exposure layer, not a physical G1 head camera, general objects or collision obstacles. Pixel classification finds connected components, rejects small specks, implausible/elongated/partially clipped components, and rejects duplicated colors. Calibrated pixel centers map to robot-relative forward/left and range. The controller consumes pixels only, never the renderer's layout coordinates. A neutral cover over the red paint patch uses actual depth-tested render occlusion (visually and in the marker RGB camera); it is a flat visual demonstration only, not an added collision object. The user can cover red during a plan to demonstrate actual lost-target recovery.

Examples:
- `walk forward for 2 seconds then strafe left`
- `walk forward 0.5 meters`
- `walk toward red marker`
- `where is blue?`
- `which marker is closest?`
- `if red is visible, walk toward red, otherwise stand`
- `stop`

## Validation

`tests/g1-grounded-language.test.ts` covers whole-clause rejection, finite budgets, read-only questions, branches and ambiguity, duplicate/clipped/tied color components, sensor calibration, commit/cancel, lost marker and recovery logic. It also closes the loop with the *actual* verified official ONNX Runtime WASM actor and MuJoCo WASM model using a **test-only synthetic raster fixture derived from real physical pose**. These are real physical trajectory tests, not evidence of real browser pixel readback:

- Request 0.50 m → 0.542 m measured forward displacement, standing after 4.20 simulated seconds.
- Red approach → 0.910 m actual displacement, measured 0.47 m standoff, 5.0 s including standing recovery.
- Visible conditional → same physical measured arrival.
- Red disappears at 0.6 s → no claimed arrival, actual displacement 0.254 m, learned standing stop by 2.10 s.
- Forward 1 s then left strafe 1 s → 0.52 m actual displacement, 3.50 s total, preserved actor state and real physical foot swings.

The production browser test separately verifies **actual rendered RGB pixels**, occlusion, read-only questions, rejected adversarial clauses, measured target approach and no reset between bounded requests. Do not claim browser validation before that test passes. No browser or heavy site build was started during the concurrent PR6 integration memory hold.

Editable source: [Excalidraw](../public/media/diagrams/g1-grounded-language.excalidraw) and [SVG](../public/media/diagrams/g1-grounded-language.svg).

### Actual final production browser qualification

The static Next production route was tested in real Chromium with the full detailed G1 visual, actual official ONNX Runtime WASM and MuJoCo WASM physics:

- Real planar RGB readback contained 54 red, 59 green, 57 blue classified pixels. The actual neutral render cover reduced red pixels to zero. Five invalid/adversarial requests, read-only location questions, the measured near-tied red/blue comparison and the covered-target preflight all left simulated time at zero.
- Conditional red approach completed at 5.00 simulated seconds with 0.91m measured free-base displacement and 0.47m marker standoff, confirmed from the fresh actual rendered RGB frame.
- A second measured 0.50m request continued from the same solver/policy state without reset, reporting 0.51m measured forward travel and total session time 9.26s. Fresh sensor preview timestamp now matches completed motion; no unlabeled stale frame.
- Actual visual occlusion of red was triggered using the visible cover control when the displayed simulated time was 0.40s, measured displacement 0.08m. Fresh RGB readback lost red; the bounded controller selected learned stand, stopped at 2.10s and actual 0.26m displacement rather than the unobstructed 0.91m arrival, with an explicit failed-goal message.
- Mobile 390/320px layout, Axe zero accessibility violations, no console, page or network errors.

Exact browser result: `reports/g1-grounded-language-browser.json`. The closed-loop physical result is a symbolic language/vision bridge to the original learned locomotion actor, not newly trained multimodal weights or physical obstacle navigation.
