# Table tennis singles

[Start a match](https://robots.advay.ca/arena/table-tennis) or [watch a seeded rally](https://robots.advay.ca/arena/table-tennis?drill=rally&seed=5). Choose one point, a game to 11, or a best-of-three or best-of-five match. Press Space to play or pause. **Follow** tracks the ball, **Overhead** shows placement, and dragging the court switches to **Orbit**. **½× replay** repeats the last completed point from its starting state and keeps the live score frozen.

## Scoring

The [umpire and scoreboard](../src/arena/table-tennis/score.ts) implement singles scoring from the [2026 ITTF Laws of Table Tennis, chapter 2](https://db.ittf.com/sites/default/files/public/2026-02/2026_Statutes_v1_consolidated_clean.pdf#page=39).

- The opener is drawn from the match seed. Serve changes every two points and every point from 10–10. A two-point lead is required to win, with no score cap.
- The opening server and ends alternate after each game. Players change ends again when one first reaches five in the last possible game. The one-game format also changes ends at five.
- The server tosses vertically from the free hand. The umpire checks at least 16 cm of rise and a descending contact above the tabletop behind the end line. The serve must bounce on the server's side and then the receiver's side. An otherwise legal serve that touches the net is a let.
- A return must land on the other side. A clip that goes over and lands correctly stays live. A second bounce scores for the last hitter. The upper boundary lines count as in.
- The simulated game clock excludes pauses, replays and point breaks. After ten minutes with fewer than 18 points, the game interrupts play for the expedite system, retains the server and switches to one serve each. The receiver then wins on their thirteenth correct return. Expedite persists through the match.

This is a simulation of those rules. It does not model every possible infraction, including visibility judgments, free-hand table contact, player conduct or a request to start expedite early.

## Motion and contact

The [controller](../src/arena/table-tennis/rally.ts) predicts where the live ball will go using the current velocity and spin. The player shifts toward an intercept, prepares a forehand or backhand and swings through. A moving disk has to reach the ball before the paddle can apply an impulse. The [flight model](../src/arena/table-tennis/flight.ts) advances the 40 mm ball at 480 Hz. The trace includes each impact between its regular 120 Hz samples.

The blade's measured velocity determines both normal rebound and tangential friction. The model treats the ball as a hollow shell. An upward brush creates topspin, which bends the flight downward through the Magnus effect. Sidespin curves it laterally. Friction at the table opposes the sliding contact patch, transferring rotation into speed or speed into rotation until the ball rolls or the impulse reaches the friction limit. The receiver forecasts those same bounces. The paddle angle and brush are planned, so a missed intercept or a late reach can still spoil the return.

The [footwork controller](../src/arena/table-tennis/footwork.ts) estimates braking distance before placing the outside foot. The trailing foot closes the gap. A planted foot keeps its position and heading as the hips start to turn ahead of the shoulders. Knee bend varies with the incoming height. A forehand has a wider windup and a higher finish than a backhand. The free arm leads the backswing and folds toward the chest during the finish. The [movement references](motion-net.md#table-tennis) explain why the controller treats these strokes differently.

After a point, the players complete their strokes and return toward the ready position during the break. The loose ball continues to bounce, but the point decision and game clock stay fixed. The follow camera stays with the court. The next serve starts from a fresh setup.

The G1s have assisted balance, bounded lateral acceleration and reach, fixed paddle grips and inverse-kinematic limbs. The right hand uses a fixed pose from the articulated grip experiment. The model holds spin constant during free flight and omits finger dynamics, full-body collisions and flexible net deformation. Its friction and restitution parameters are simulation settings. It approximates the top edge by testing the ball centre over the playing surface at bounce height. The separate [free-paddle lab](https://robots.advay.ca/arena/table-tennis?mode=lab) still tests a single return with a free paddle and articulated fingers in MuJoCo.

## Training and evaluation

The [trainer](../scripts/train-table-tennis.ts) fitted a six-coefficient correction to the vertical launch speed given range, horizontal speed and contact height. Each of 20 sessions added 512 simulated examples to an online least-squares fit. On [2,048 held-out flights](../reports/sports/table-tennis/drive.json), mean absolute landing error fell from 34.45 cm with drag-free aiming to 0.17 cm with the correction. This test isolates the launch model. Live play adds paddle-angle variation, reach limits and opponents. The serve, tactical choices and stepping logic are hand-coded.

The [full-match evaluation](../reports/sports/table-tennis/matches.json) ran the same 32 best-of-three seeds with the trained drag correction disabled and enabled. Both players used the same controller in each match. Both conditions include a first-order adjustment for the expected Magnus drop.

| Measurement | No trained correction | Trained aim |
| --- | ---: | ---: |
| Completed matches | 32 | 32 |
| Rallies, including lets | 1,525 | 1,519 |
| Mean paddle contacts per rally, including serve | 10.51 | 13.65 |
| Median contacts | 7 | 10 |
| Rallies with at least ten contacts | 606 | 764 |
| Mean stance travel per player per rally | 3.10 m | 4.14 m |

The trained matches produced 20,734 contacts. Blue won 17 matches and Coral won 15. The umpire called 922 shots out, 228 net faults, 296 missed returns, 59 double bounces and 14 service lets. Lets replay the serve without awarding a point.

Run from the repository root after installing dependencies.

```sh
node --import tsx scripts/train-table-tennis.ts
node --import tsx scripts/evaluate-table-tennis.ts
node --import tsx --test tests/table-tennis-singles.test.ts tests/table-tennis-core.test.ts
npm run build
npm run test:table-tennis
```
