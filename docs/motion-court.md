# Basketball and badminton movement study

These are movement references for the two match controllers. Published measurements come from human participants. The basketball game uses an enlarged G1 with a free ball and a posed skeleton. The singles game uses MuJoCo with a supported pelvis and fixed grip. Each robot has different reach, mass distribution and actuator limits. The targets below concern the sequence of events and the direction of motion. They cannot establish an exact human match.

## Half court

- **Move and defend.** The [FIBA Level 1 defensive footwork sequence, pp. 135–136](https://www.bsbc.ee/bw_client_files/basket/public/img/File/Level_1_Dec_2016.pdf#page=135) starts a slide with the foot on the travel side. The other foot follows while the defender faces the attacker. A [video study of college practices](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1324650/full) distinguished upright, low-intensity shuffles from urgent slides in a lower stance. A help defender can stand taller between plays, then widen the base and bend as the ball approaches.
- **Brake and redirect.** In a [study of female basketball players, Table 2](https://www.mdpi.com/1424-8220/24/14/4759), mean knee flexion at the first peak in lateral ground force during a shuffle was about 33° for a planned change and 39–40° for an unexpected one. Those angles describe a particular instant under load. In play, let the knees take up braking and the trunk lean into the new direction, then ease out of the lean as speed settles.
- **Dribble.** In [a study of three static dribble tempos](https://www.mdpi.com/1660-4601/20/10/5788), the eight experts coordinated the elbow, wrist and fingers more closely in phase than the eight beginners. [A separate ball-bouncing experiment](https://www.jstage.jst.go.jp/article/jjpehss/advpub/0/advpub_10042/_article/-char/en) found that experienced players could maintain longer contact as tempo increased. Let the wrist yield while the ball rises, flex through the push, and recover while the ball travels freely. In [running trials](https://pubmed.ncbi.nlm.nih.gov/20681348/), seven competitive players rotated their shoulders more when dribbling than when running without the ball. Let the shoulders follow a crossing bounce while the legs keep their stride.
- **Receive and pass.** The [FIBA coaching workbook, p. 89](https://assets.fiba.basketball/image/upload/documents-corporate-wabc-start-coaching-eng-coach-workbook.pdf#page=89) shows a two-hand grip at chest height with thumbs behind the ball. The receiver should reach early and bend the elbows as the ball arrives. The passer extends both arms in the direction of the pass, continuing past release.
- **Jumpers.** [Force-plate and camera measurements of 1,740 shots](https://pubmed.ncbi.nlm.nih.gov/35050967/) link preparation and release to shot distance. [Three-point motion capture](https://www.jstage.jst.go.jp/article/jjpehss/62/2/62_16058/_article/) shows rapid elbow extension and a contribution from the fingers. Keep the elbow under the ball during the lift, peel the guide hand away before release and continue the wrist through the shot. Rigid G1 hands approximate the fingertip roll.
- **Attack the rim and rebound.** [Layup force-plate measurements](https://www.jstage.jst.go.jp/article/jjbse/23/4/23_23_2019_004/_article/-char/en) distinguish the impulse between the low point and toe-off on the plant leg. Preserve the running knee drive on a layup, the higher reach and downward finish on a dunk, and a two-arm high catch on a rebound. The [jump-shot study](https://pmc.ncbi.nlm.nih.gov/articles/PMC4234772/) separates push-off and landing loads. Scale the absorption by the incoming vertical speed. A short contest and a high rebound should settle differently.

## Singles

- **Serve and anticipate.** Use the [BWF low backhand sequence, p. 115](https://www.badminton-israel.co.il/newsNdata/General/CoachEducationBWF/BWF_Coach_Manual_Level_1.pdf#page=115) with a short release from the guide hand and grounded feet. [World Championship match analysis](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0316632) measured a mean 0.25 s response from split stance to first step and stance width around half the players’ height on forehand retreats in four leading men. Widen and load before departing from base. These measurements cover one direction and cannot prescribe every receive.
- **Reach, brake and recover.** [Forward lunge measurements in 15 players](https://pubmed.ncbi.nlm.nih.gov/32476628/) distinguish forehand and backhand braking. [A review of badminton biomechanics](https://pmc.ncbi.nlm.nih.gov/articles/PMC7205924/) describes high loads early in a lunge and opposite-side landing in many jump smashes. On a straight forecourt chase, advance the racket foot, let knee flexion take up forward momentum, then push back out. Reserve a narrower, shorter step and compact racket path for a fast block.
- **Grounded strokes.** [Three-dimensional analysis of clears, drops and smashes](https://www.jstage.jst.go.jp/article/jcoaching/30/2/30_193/_article/-char/en) found a slower increase in elbow angle during the drop and a lower hand. A common overhead start can lead to different late extensions. Keep the softer reply compact. A drive needs a flatter follow-through, a lift needs upward travel, a backhand crosses the body, and a net reply must leave time to return to guard.
- **Jump smash.** In [18 experienced players](https://www.mdpi.com/2076-3417/10/4/1248), a maximal smash averaged 31.6 cm jump height, 509 ms backswing and 38.1 ms forward acceleration measured along the string-bed normal. The authors found relationships between exit speed, shoulder rotation, pelvis–thorax separation and wrist speed. [Trunk rotation research](https://pmc.ncbi.nlm.nih.gov/articles/PMC5260572/) also describes loading the racket side and reaching high and in front. Coil early, let the upper arm lead the forearm, accelerate late and carry the racket across the body. Preserve the simulated string contact and measure landing force and recovery through the next shot. The 89.6 m/s mean human exit speed in the first study is far beyond this robot’s current range.

## What changed in play

### Basketball

#### Stance and weight transfer

Help defenders used to crouch even when the ball was far away. The [footwork controller](../src/arena/half-court/footwork.ts) now adjusts the stance to the ball’s distance and height and to the urgency of a closeout. It releases the trailing foot earlier so a long step is less likely to pull the hips down. The [rig](../src/arena/half-court/rig.ts) takes the largest bend required by guarding, striding or dribbling. A low pickup, jump preparation or landing can still add a deeper bend. On a crossover the shoulder follows the ball across the body.

We compared [the earlier rig](https://github.com/advayc/vla-sim/tree/fa9d82cb8c2f422bd56b3f4ed081635dc6f25a52/src/arena/half-court) with the revised rig over two complete games, seeds 711 and 1945. We sampled all six players from [CourtMotion](../src/arena/half-court/playback.ts) at 120 Hz, before display interpolation. Each sample represents one player at one tick. Knee flexion is the angle between the hip-to-knee and knee-to-ankle vectors, with 0° straight. Taking the straighter knee avoids counting a raised swing leg as a squat.

| Situation | Samples | Median flexion before | Median flexion now | Both knees above 60° before | Both knees above 60° now |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary movement across both teams | 105,408 | 57.2° | 30.0° | 38.3% | 0.1% |
| Help defender below 0.8 m/s | 21,640 | 59.8° | 30.9° | 45.2% | 0.0% |
| Help defender at 2.5 m/s or faster | 13,459 | 71.8° | 33.5° | 84.8% | 0.1% |
| Marking or closing out at 2.5 m/s or faster | 8,958 | 72.0° | 35.2° | 83.8% | 0.1% |
| Dribbling | 10,021 | 74.4° | 52.6° | 82.5% | 24.1% |
| Loading for a jump or drive | 1,851 | 74.3° | 68.3° | 74.8% | 67.4% |

Ordinary movement excludes jumps, landings, loads, dribbles, rebounds, passes, reaches and contests. The three defensive rows are subsets of ordinary movement. We counted a player as helping when the guard weight exceeded 0.5, the ball was at least 2.4 m away horizontally and the closeout weight was at most 0.1. We chose 60° to track deep crouches in this rig.

During ordinary movement the longest spell with both knees above 60° fell from 1.80 s to 0.083 s. Across all 127,851 samples without a jump, the largest change in pelvis height in one tick fell from 136.4 to 35.0 mm after subtracting jump height. The 95th percentile rose from 7.5 to 9.6 mm, so smaller vertical movements became more pronounced even as the largest jolts shrank.

We counted a foot as planted when the heel or toe stayed within 5 mm of the floor for two consecutive ticks outside a jump. To allow pivots, we measured whichever point moved less. The share moving faster than 0.15 m/s fell from 5.3% (8,240 of 155,901 pairs) to 2.1% (3,351 of 159,284).

On 3,815 dribble samples with full reach and the simulated grip within 10 mm of the ball, we compared the ball center with the nearer of the two centers implied by the palms. The 95th percentile error stayed at 2.00 mm after rounding. The largest miss fell from 150.9 to 76.4 mm.

These measurements describe posed joints and assisted grip over two games. They cannot establish human balance or contact forces. The separate [100-game evaluation](defense.md#full-games) produced a byte-identical report after the stance change.

#### Earlier dribble and pickup changes

The first pass added torso lean from ground acceleration and scaled landing compression by touchdown speed. The second coupled the wrist and shoulder to the dribble. A follow-up allowed either hand to receive a crossing bounce, widened the help defender’s reach around the rim and delayed a low catch when the descending ball would travel below reach before the hands could stop it.

The earlier comparison used the [direct rig tests](../tests/half-court.test.ts) on the same two games. These tests solve the pose at 60 Hz, sampling 37% of the way between adjacent physics ticks. They use the same reach and 10 mm grip conditions as above. The original dribble used only the right hand. The last column uses the closer palm. The different sampling and pose history make these values specific to the 60 Hz test.

| Direct rig measurement | Original | Banking and landing | Wrist and shoulder | With hand changes and pickups |
| --- | ---: | ---: | ---: | ---: |
| Qualifying samples | 1,711 | 1,711 | 1,711 | 1,833 |
| Mean error | 12.82 mm | 12.25 mm | 3.12 mm | 0.65 mm |
| 95th percentile | 114.33 mm | 110.12 mm | 1.26 mm | 1.26 mm |
| Largest error | 265 mm | 298 mm | 306 mm | 145 mm |

The pickup rule changes later possessions. In the opening game the low ball that used to enter the grip at 12.858 s now bounces and is caught on the rise at 12.942 s. The test checks both palms at pickup. These measurements describe joint geometry, with occasional large errors still present. The [100-game evaluation](defense.md#full-games) measures actual outcomes against defense.

### Badminton

Two slow-motion replays informed the movement order. In the [full-body view](https://www.youtube.com/watch?v=Yx60C_jdNSU&t=12s), the guide arm rises on takeoff around 14 s, the heels fold back unevenly around 16 s and the legs separate before impact around 19 s. One foot takes the landing first. In the [Olympic replay](https://www.youtube.com/watch?v=r5x_3Z_PViA&t=26s), the guide arm draws in while the elbow rises and the racket trails behind the head. The arm extends late around 31 s and crosses the body through 33 s. These times locate frames in slowed footage. The simulation uses the measured flight and strike times below.

The G1 pushes through a longer leg extension, raises the free hand first and keeps the racket closer to the body until the elbow rises. The legs change places before the hit. A shorter push can leave the pelvis below its predicted height. The controller uses that shortfall to start bending the knees up to 15 ms earlier. On seed 351791 the peak landing force dropped from 6.54 kN in the first higher-jump version to 2.13 kN after this correction. The [regression tests](../tests/badminton-motion.test.ts) include this case. The vertical lift command stays at zero during flight. Lateral balance assistance remains active, and the ankle can travel about 5.6° past its soft limit under load.

#### Jump comparison

The matched check against `fa9d82c` uses eight [solo feeds](../scripts/measure_smash.mjs) and the opening eight points of the seed 1 game. The nine rally smashes were all blocked and returned in both versions. Flight starts when both shoes clear 3 mm and ends on first contact with that threshold. Rise measures the change in whole-body centre of mass from takeoff to apex. The values are means at 2,000 Hz.

| Measurement | Solo before | Solo revised | Rally before | Rally revised |
| --- | ---: | ---: | ---: | ---: |
| Rise | 27.1 cm | 32.8 cm | 27.1 cm | 32.7 cm |
| Peak clearance of lower shoe | 33.1 cm | 39.0 cm | 33.0 cm | 38.8 cm |
| Time airborne | 499 ms | 545 ms | 499 ms | 544 ms |
| Contact height | 1.986 m | 2.047 m | 1.984 m | 2.039 m |
| Racket speed normal to strings | 9.24 m/s | 10.30 m/s | 9.23 m/s | 9.92 m/s |
| Shuttle exit speed | 13.47 m/s | 14.76 m/s | 13.32 m/s | 13.78 m/s |
| Downward exit component | 3.02 m/s | 3.84 m/s | 2.28 m/s | 2.65 m/s |
| Peak landing load | 2.15 kN | 2.21 kN | 2.10 kN | 2.22 kN |

The stronger push also increased mean peak takeoff load from 2.02 to 2.42 kN in the rally sample. Peak racket speed came 1.5 to 3.5 ms before impact in those rallies. Hardware limits, a fixed grip and the supported pelvis constrain the comparison with human players.

#### Footwork through the point

An earlier pass shortened an overextended first step after overheads and added knee travel on slower lunges. The next gave late receivers a last reach and a return to guard. A saving contact requires an actual collision with the freely moving shuttle. In the opening point the final drop gets past Blue even as the racket reaches across the body and below 1.02 m.

[Footwork evaluation](../scripts/validate_footwork.mjs) on the same 12 opening seeds sampled both players at 120 Hz. Recovery distance measures progress toward base between opposite impacts, starting more than 0.3 m away. Changed contacts can alter the length of a rally.

| Measurement | Original | First pass | Second pass | Revised jump |
| --- | ---: | ---: | ---: | ---: |
| Cork-to-string hits among contacts | 102/102 | 100/100 | 103/106 | 108/111 |
| Recoveries toward base | 69/79 | 67/77 | 72/82 | 77/87 |
| Mean recovery | 41.4 cm | 40.4 cm | 42.8 cm | 44.0 cm |
| Largest sole penetration | 6.36 mm | 4.83 mm | 4.83 mm | 4.83 mm |
| Mean of each player’s peak ground force per point | 1,548 N | 1,505 N | 1,506 N | 1,590 N |
| Largest sampled ground force | 2,253 N | 2,420 N | 2,420 N | 2,485 N |
| Mean loaded slip speed | 18.48 mm/s | 19.06 mm/s | 18.74 mm/s | 18.40 mm/s |

A 120 Hz sample can miss a short load spike. The [recovery test](../tests/badminton-rally.test.ts) measures vertical support at every 2,000 Hz solver tick. On the overhead recovery in seed 2035119901 the peak fell from 4.33 kN to 2.96 kN. Other paths can still produce greater forces. The [full game](badminton-improvements.md#results) also measures every tick.
