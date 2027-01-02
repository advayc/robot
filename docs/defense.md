# Half-court defense

Call **Drive & kick** in [3v3 basketball](https://robots.advay.ca/arena) and watch the three defenders in overhead view at half speed. The wing defender starts closing while the first pass is airborne. As the dribbler turns the corner, the defender on the far side leaves the shooter to protect the basket. If the third defender has a shorter path to the shooter by at least 40 cm, the two defenders trade assignments on the kick-out. The high defender sprints to the wing while the helper recovers toward the vacated player.

The rotations draw on the [NBA film study of Toronto's baseline help and recovery](https://www.nba.com/news/schuhmann-film-study-raptors-defense). The [Nuggets film study](https://www.nba.com/news/finals-film-study-nuggets-defense-puts-them-one-win-away-from-a-championship) illustrates how a grounded closeout preserves a second defensive effort. Off the ball, defenders turn their shoulders to see both the ball and their assignment, following the [Jr. NBA defensive cues](https://jr.nba.com/faq/defense/).

Away from the ball a helper stands taller with the feet closer together. The defender [widens and lowers the stance](motion-court.md#stance-and-weight-transfer) as a low ball approaches or a closeout begins. A high pass overhead has less effect. On a cut, players lean into the new direction and bend their knees under braking. On a closeout the guard shortens the last steps, raises one hand and spreads the other arm across the passing lane.

The guard can contest from the floor if still sprinting or too close to jump safely. A rotating defender at the rim raises both hands, spreading them and bending the elbows when a palm would enter the net. The wrist solver and the ball collision test use the same palm targets. To approximate [NBA Rule 11](https://official.nba.com/rule-no-11-basket-interference-goaltending/), the hand collision test excludes banked shots, balls above the cylinder and descending balls above the rim. There is no whistle or automatic award of points.

## Training

The [trainer](../scripts/train-half-court-defense.ts) fits [11 control parameters](../src/arena/half-court/defense.json) for spacing, anticipation, speed, braking, rotations, positioning at the rim and commitment to a jump. The 120 Hz game supplies the data. The reference footage informed the design only. The passing and assignment rules, acceleration limit and earlier shot and rebound networks stay fixed during the fit.

Each of 20 rounds tests 20 candidates against the same 25 openings, five per call. The next round samples around the five lowest-loss candidates. The score combines points allowed through the start of the rebound with penalties for poor catch spacing, jumping too close, too far away or too fast, and failing to reach the requested shot. A separate set of 100 fixed openings selects the policy. The [training log](../training/half_court/defense-report.json) records the starting midpoint and all 20 rounds. Round 8 reduced selection loss from 2.186 to 1.580. It allowed 137 points on 99 shots across those 100 openings, down from 185 on 97. Training ran locally on CPU.

## Full games

The [evaluator](../scripts/evaluate-half-court.ts) uses a third seed range, runs both teams through rebounds and second chances and counts a basket only when the ball crosses the rim. The comparison includes the changes to defense, the faster kick-out pass and the revised [timing of loose-ball pickups](motion-court.md#earlier-dribble-and-pickup-changes). Each version completed all 100 games and showed every finish in each game. The two versions start at identical seeds but their possessions diverge after altered plays. The subsequent stance and weight transfer changes affect the rendered poses. Rerunning the same 100 seeds produced a byte-for-byte match with the new game report below.

| Measure | [Previous game](https://github.com/advayc/vla-sim/blob/b0d57d3/training/half_court/games.json) | [New game](../training/half_court/games.json) |
| --- | ---: | ---: |
| Mean distance to nearest defender on a wing catch | 2.127 m | 1.247 m |
| Mean distance to nearest defender on a kick-out catch | 3.961 m | 1.944 m |
| Made layups | 273/288 | 247/371 |
| Made dunks | 208/233 | 203/243 |
| Made kick-out threes | 91/225 | 70/242 |
| Deflected threes | 95/577 | 42/617 |
| Loose balls before a shot | 23 | 26 |

The previous distances come from running the new evaluator on the old game. They measure horizontal body-center separation at the catch. A deflected shot can still score. Midrange jumpers remain easy at 162 makes in 204 attempts. Nearly every shot has a raised hand within 1.5 m. These assisted three-on-three games omit screens, fouls and independent joint balance, so the percentages should not be read as NBA estimates.

## Reproduce

Run from the repository root after installing the Node dependencies. The first two commands regenerate the weights, training log and full-game report. The final commands evaluate the previous game in a temporary directory using the same evaluator.

```sh
node --import tsx scripts/train-half-court-defense.ts
node --import tsx scripts/evaluate-half-court.ts
node --import tsx --test tests/half-court.test.ts tests/basketball-rebound.test.ts tests/team.test.ts tests/arena-playback.test.ts

mkdir -p artifacts
court=$(mktemp -d artifacts/defense.XXXXXX)
git archive b0d57d3 package.json tsconfig.json src/arena/half-court | tar -xf - -C "$court"
mkdir "$court/scripts"
cp scripts/evaluate-half-court.ts "$court/scripts/"
node --import tsx "$court/scripts/evaluate-half-court.ts" "$court/baseline.json"
```
