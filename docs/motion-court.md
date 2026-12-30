# Basketball and badminton movement study

These are movement references for the two match controllers. Published measurements come from human participants. The basketball game uses an enlarged G1 with a free ball and a posed skeleton. The singles game uses MuJoCo with a supported pelvis and fixed grip. Each robot has different reach, mass distribution and actuator limits. The targets below concern the sequence of events and the direction of motion. They cannot establish an exact human match.

## Half court

- **Move and defend.** The [FIBA Level 1 defensive footwork sequence, pp. 135–136](https://www.bsbc.ee/bw_client_files/basket/public/img/File/Level_1_Dec_2016.pdf#page=135) starts a slide with the foot on the travel side. The other foot follows while the defender stays low and faces the attacker. Keep a wide base when braking. When a player redirects, the trunk should bank into the new acceleration and return toward neutral once velocity stabilizes. Facing and velocity can diverge on a closeout.
- **Dribble.** In [a study of three static dribble tempos](https://www.mdpi.com/1660-4601/20/10/5788), the eight experts coordinated the elbow, wrist and fingers more closely in phase than the eight beginners. [A separate ball-bouncing experiment](https://www.jstage.jst.go.jp/article/jjpehss/advpub/0/advpub_10042/_article/-char/en) found that experienced players could maintain longer contact as tempo increased. Let the wrist yield while the ball rises, flex through the push, and recover while the ball travels freely. Assess running dribbles separately because the cited tasks were stationary.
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

The first pass added torso lean from ground acceleration and scaled landing compression by touchdown speed. The second coupled the wrist and shoulder to the dribble. A follow-up allowed either hand to receive a crossing bounce, widened the help defender’s reach around the rim and delayed a low catch when the descending ball would travel below reach before the hands could stop it.

The [rig tests](../tests/half-court.test.ts) use complete games on seeds 711 and 1945. At 60 Hz, sampling 37% of the way between adjacent physics ticks, the dribble measurement includes only full reaches where the simulated grip is within 10 mm of the ball. It compares the ball center with the center implied by the receiving palm. The original dribble used only the right hand. The final pass uses the closer palm.

| Direct rig measurement | Original | Banking and landing | Wrist and shoulder | With hand changes and pickups |
| --- | ---: | ---: | ---: | ---: |
| Qualifying samples | 1,711 | 1,711 | 1,711 | 1,833 |
| Mean error | 12.82 mm | 12.25 mm | 3.12 mm | 0.65 mm |
| 95th percentile | 114.33 mm | 110.12 mm | 1.26 mm | 1.26 mm |
| Largest error | 265 mm | 298 mm | 306 mm | 145 mm |

The pickup rule changes later possessions. In the opening game the low ball that used to enter the grip at 12.858 s now bounces and is caught on the rise at 12.942 s. The test checks both palms at pickup. These measurements describe joint geometry, with occasional large errors still present. The [100-game evaluation](defense.md#full-games) measures actual outcomes against defense.

### Badminton

The first pass shortened an overextended first step after overheads and added knee travel on slower lunges. The second gave late receivers a last reach and a return to guard. A saving contact requires an actual collision with the freely moving shuttle. In the opening point the final drop gets past Blue even as the racket reaches across the body and below 1.02 m.

[Footwork evaluation](../scripts/validate_footwork.mjs) on the same 12 opening seeds sampled both players at 120 Hz. Recovery distance measures progress toward base between opposite impacts, starting more than 0.3 m away. Changed contacts can alter the length of a rally.

| Measurement | Original | First pass | Second pass |
| --- | ---: | ---: | ---: |
| Cork-to-string hits among contacts | 102/102 | 100/100 | 103/106 |
| Recoveries toward base | 69/79 | 67/77 | 72/82 |
| Mean recovery | 41.4 cm | 40.4 cm | 42.8 cm |
| Largest sole penetration | 6.36 mm | 4.83 mm | 4.83 mm |
| Mean of each player’s peak ground force per point | 1,548 N | 1,505 N | 1,506 N |
| Largest sampled ground force | 2,253 N | 2,420 N | 2,420 N |
| Mean loaded slip speed | 18.48 mm/s | 19.06 mm/s | 18.74 mm/s |

A 120 Hz sample can miss a short load spike. The [recovery test](../tests/badminton-rally.test.ts) measures vertical support at every 2,000 Hz solver tick. On the overhead recovery in seed 2035119901 the peak fell from 4.33 kN to 2.96 kN. Other paths can still produce greater forces. The [full game](badminton-improvements.md#results) also measures every tick.
