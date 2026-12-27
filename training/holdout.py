"""Fixed, author-written paraphrases for evaluating the released language heads.

These rows are never supplied to an optimizer. The evaluator rejects an exact
training match even if it was seen on a different robot or punctuation changed.
"""

import argparse
import json
import re
from collections import Counter
from pathlib import Path

import torch
from phrases import ORDERS, REFS, SKILLS, Example, make, refs
from train import CHECKPOINT, restore, text_batch

# The prompt annotations are intentionally separate from the training generator.
PROMPTS = {
    "biped": [
        ("go", "cross the floor to reach the yellow dot"),
        ("go", "could you please approach that blue disc for me"),
        ("go", "bring yourself right up to the closest marker"),
        ("go", "walk over to the marker nearest to green"),
        ("face", "turn your whole body toward the red circle"),
        ("face", "look directly toward the leftmost dot"),
        ("between", "position yourself midway between the blue and yellow discs"),
        ("patrol", "visit the red marker and the blue marker"),
        ("route", "step onto every marker on the floor"),
        ("home", "head on back to the starting point"),
        ("wave", "say hello to the people watching"),
        ("salute", "show us a formal salute"),
        ("forward", "advance straight ahead by 24 cm"),
        ("back", "put it in reverse for a couple steps"),
        ("slideLeft", "take a small side step to your left"),
        ("right", "quarter turn to the right please"),
        ("march", "stay in place while you march"),
        ("tiptoe", "rise up on the tips of your toes"),
        ("tap", "tap that right foot for me"),
        ("dance", "show us how you dance"),
        ("locate", "which is closer to us blue or yellow", "nearer"),
        ("describe", "what colors can you make out from there"),
        ("unknown", "could you go get me a drink"),
        ("unknown", "pop a wheelie for me"),
        ("unknown", "kick the red marker across the floor"),
    ],
    "quad": [
        ("go", "get yourself to the green circle please"),
        ("go", "make your way over to that rightmost marker"),
        ("go", "approach the nearer of blue and green", "nearer"),
        ("face", "aim the front of the robot at yellow"),
        ("patrol", "shuttle from blue to red and back"),
        ("between", "could you go halfway between yellow and red"),
        ("orbit", "walk a full lap around the green disc"),
        ("route", "can you visit every single spot"),
        ("forward", "walk straight ahead for about 16 cm"),
        ("back", "move in reverse for 20 centimeters"),
        ("left", "change your heading by 40 degrees to the left"),
        ("slideRight", "shuffle sideways toward your right"),
        ("spin", "rotate all the way around on the spot"),
        ("look", "take a quick look around you"),
        ("stand", "get back onto all four feet"),
        ("bow", "lean forward in a little bow"),
        ("sit", "sit all the way down"),
        ("stop", "freeze right where you are"),
        ("wait", "remain here and wait 3 seconds"),
        ("home", "head back to the original starting point"),
        ("locate", "how far is that blue marker from your location"),
        ("describe", "which targets can you currently see"),
        ("unknown", "could you put the groceries in the car"),
        ("unknown", "make a loud barking sound"),
        ("unknown", "try climbing on top of my couch"),
    ],
    "spot": [
        ("go", "walk all the way over to the farthest dot"),
        ("go", "go stand near whichever is farther yellow or blue", "farther"),
        ("go", "trot directly to the red point"),
        ("face", "turn around until you face green"),
        ("between", "stand at the point midway between red and green"),
        ("route", "please stop by each of the four markers"),
        ("orbit", "trot a full circle around that yellow target"),
        ("forward", "walk one meter straight ahead for me"),
        ("back", "trot backwards a few steps"),
        ("left", "rotate in a counterclockwise direction"),
        ("right", "turn clockwise through 60 degrees"),
        ("slideLeft", "move a bit sideways to your left"),
        ("shake", "let me shake your front right paw"),
        ("sit", "lower yourself into a sitting position"),
        ("stand", "get yourself back up into a standing position"),
        ("pushup", "show me a set of push ups"),
        ("bow", "give us a nice play bow"),
        ("dance", "do your best celebration dance"),
        ("stop", "stop what you're doing now"),
        ("locate", "tell me which marker is farthest away from you"),
        ("locate", "which dot is further away red or green", "farther"),
        ("describe", "describe the objects you can spot"),
        ("unknown", "jump onto the table"),
        ("unknown", "find my missing headphones"),
        ("unknown", "could you run up that staircase"),
    ],
    "arms": [
        ("pick", "lift the red block clear of the work surface"),
        ("pick", "get a grip on that green cube"),
        ("pick", "grab the block closest to you"),
        ("pick", "use your right gripper to lift the blue box"),
        ("place", "lower it onto the orange circle"),
        ("place", "can you gently set the block down"),
        ("transfer", "put the green cube over on the yellow spot"),
        ("transfer", "carry the rightmost block onto the leftmost pad"),
        ("transfer", "move that blue cube to the farthest pad"),
        ("transfer", "please take the red one to the purple target"),
        ("stack", "create a stack with red on top of blue"),
        ("stack", "set the green cube on top of red"),
        ("tower", "please make a tall tower of all the blocks"),
        ("tower", "stack the three cubes one above the other"),
        ("sort", "could you organize these cubes onto their respective pads"),
        ("sort", "sort all the boxes with both robotic arms"),
        ("open", "spread the fingers of the right gripper"),
        ("close", "close your two claws together"),
        ("wave", "wave at us with both robot hands"),
        ("home", "move both arms back into the parked position"),
        ("locate", "where is that purple target sitting"),
        ("describe", "how many different cubes can you see"),
        ("unknown", "drill a hole in the table"),
        ("unknown", "cut the cube in half"),
        ("unknown", "pour some water into the blue cup"),
    ],
}


def normalized(phrase):
    return " ".join(re.findall("[a-z0-9]+", phrase.lower()))


def conversation():
    """Share the same fixed labels with the single-request browser evaluation."""
    groups = {}
    for line in Path(__file__).with_name("conversation_holdout.jsonl").read_text().splitlines():
        row = json.loads(line)
        skill, source, goal, comparison = row["expected"]
        groups.setdefault(row["robot"], []).append((skill, row["phrase"], source, goal, comparison))
    return groups


@torch.no_grad()
def measure(path, prompts=PROMPTS):
    policy = restore(path).eval()
    seen = {normalized(d.phrase) for d in make()}
    rows = []
    expected = []
    for robot, items in prompts.items():
        for label, phrase, *annotation in items:
            if normalized(phrase) in seen:
                raise ValueError(f"Duplicate phrase {phrase}")
            seen.add(normalized(phrase))
            if len(annotation) == 3:
                source, goal, op = annotation
            else:
                # The original 100 prompts only annotated skill and comparison.
                source, goal = refs(phrase)
                op = annotation[0] if annotation else "none"
            rows.append(Example(phrase, label, robot, source, goal))
            expected.append(op)
    tokens, mask, body, _, _, _ = text_batch(rows)
    logits, _, slots, _, order = policy.language(tokens.float(), mask, body)
    probs = logits.softmax(1)
    counters = Counter()
    per = {kind: 0 for kind in prompts}
    errors = []
    for i, row in enumerate(rows):
        top = int(probs[i].argmax())
        action = SKILLS[top] if top < len(SKILLS) else "routine"
        confidence = float(probs[i].max())
        decision = action if confidence >= 0.5 else "unknown"
        objects = [([""] + REFS)[int(idx)] for idx in slots[i].argmax(-1)]
        op = ORDERS[int(order[i].argmax())]
        intent = decision == row.skill
        correct_slots = objects == [row.source, row.goal]
        exact = intent and correct_slots and op == expected[i]
        counters.update(
            {
                "intent": intent,
                "references": correct_slots,
                "comparison": op == expected[i],
                "exact": exact,
            }
        )
        per[row.robot] += int(exact)
        if not exact:
            errors.append(
                dict(
                    robot=row.robot,
                    phrase=row.phrase,
                    expected=[row.skill, row.source, row.goal, expected[i]],
                    predicted=[decision, *objects, op],
                    top_action=action,
                    confidence=round(confidence, 3),
                )
            )
    return dict(n=len(rows), correct=dict(counters), exact_by_robot=per, errors=errors)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", type=Path, default=CHECKPOINT)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--conversation", action="store_true", help="Use the separate conversational set")
    args = parser.parse_args()
    prompts = conversation() if args.conversation else PROMPTS
    report = json.dumps(measure(args.checkpoint, prompts), indent=2)
    if args.out:
        args.out.write_text(report + "\n")
    print(report)
