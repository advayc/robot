"""Reproducible diagnostics on disjoint commands, scenes, motor states and interventions."""

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from network import behaviour
from phrases import REFS, ROBOTS, SKILLS, Example, make, refs
from train import CHECKPOINT, render, restore, text_batch

# These probes are visible to developers. Exact duplicates in training are rejected.
PROBES = {
    "go": "walk over to the blue circle|bring yourself to the green goal|visit the nearest target please|approach the farthest marker|head for the red dot|make your way onto the yellow disc|trot up to the green zone",
    "face": "turn until you face the blue target|look directly at the yellow marker|point yourself at the green one",
    "between": "stand halfway between blue and green|walk to the midpoint of the red and blue markers|stop between the green and red spots",
    "orbit": "run one lap around blue|circle the green dot once|make a loop around the yellow ring",
    "patrol": "patrol the area between red and blue|shuttle back and forth between green and yellow",
    "forward": "can you walk straight for me|advance by 15 centimeters|take five steps straight ahead|trot 1 meter forward",
    "back": "can you move in reverse|please back away a little|take a couple of steps back",
    "left": "please rotate 60 degrees left|pivot left by forty five degrees|make a left hand turn",
    "right": "turn to your right by 90 degrees|can you take a right turn|rotate 30 degrees clockwise",
    "slideLeft": "shuffle sideways to the left|move a bit to your left",
    "slideRight": "take a sidestep to your right|strafe toward the right",
    "spin": "do a full spin|make a 180 degree turn",
    "wave": "give me a friendly wave|say hi to everyone|wave with both hands",
    "dance": "show me your best moves|can you do a happy dance",
    "tiptoe": "go up on tiptoe|stand up on your tippy toes",
    "tap": "tap your left foot a few times|tap the ground with your foot",
    "march": "march without going anywhere|start marching in place",
    "bow": "take a little bow|bow for the audience",
    "sit": "could you sit for me|crouch down low",
    "stand": "please stand back up|return to standing",
    "look": "turn your head side to side|look around the room",
    "pushup": "give me two push ups|perform a push-up",
    "shake": "give me your left paw|can you shake hands with me",
    "pick": "could you lift the blue cube|grab hold of the red block|pick the green cube up off the table",
    "place": "drop it onto the purple pad|set it on the orange spot",
    "transfer": "bring the green cube to the orange marker|pick the blue block up and put it on yellow|take the red cube over to purple|please move the blue box onto the orange zone",
    "stack": "can you stack blue on red|place the green block on top of the blue one",
    "sort": "sort all three cubes|use both arms to organize the cubes",
    "open": "open up both hands|spread the gripper fingers apart",
    "close": "shut both grippers|close your left hand",
    "home": "go all the way back to the starting point|go back where you started|head home now",
    "stop": "please stop immediately|halt the simulation",
    "wait": "wait for two seconds|please pause for 3 seconds",
    "unknown": "can you fly to the moon|buy some groceries|open my email|prepare my breakfast|play a tune|print me a poem|read my messages|take a selfie|jump over the wall",
}


def probes():
    trained = {d.phrase for d in make()}
    data = []
    for label, group in PROBES.items():
        for j, prompt in enumerate(group.split("|")):
            if prompt in trained:
                continue
            if label in ["pick", "place", "transfer", "sort", "stack", "open", "close"]:
                kind = "arms"
            elif label in ["wave", "tap", "tiptoe"]:
                kind = "biped"
            elif label in ["sit", "stand", "bow", "shake", "pushup"]:
                kind = "spot"
            else:
                kind = ROBOTS[j % 3]
            data.append(Example(prompt, label, kind, *refs(prompt)))
    return data


@torch.no_grad()
def evaluate(policy):
    policy.eval()
    result = {}
    data = probes()
    t, m, b, _, _, _ = text_batch(data)
    logits, _, slots, _, _ = policy.language(t.float(), m, b)
    pred = logits.softmax(1)
    bad = []
    slots_bad = []
    for i, d in enumerate(data):
        key = int(pred[i].argmax())
        decision = SKILLS[key] if key < len(SKILLS) else "routine"
        if decision != d.skill:
            bad.append((d.phrase, d.skill, decision, round(float(pred[i].max()), 3)))
        bindings = [([""] + REFS)[int(x)] for x in slots[i].argmax(-1)]
        if bindings != [d.source, d.goal]:
            slots_bad.append((d.phrase, d.source, d.goal, bindings))
    result["phrases"] = {
        "n": len(data),
        "intent_correct": len(data) - len(bad),
        "slots_correct": len(data) - len(slots_bad),
        "intent_errors": bad,
        "slot_errors": slots_bad,
    }
    rng = np.random.default_rng(91617)
    errors = []
    none = []
    for _ in range(20):
        rgb, truth = render(16, rng, 0.028)
        centers, area, _ = policy.see(rgb)
        errors.extend((centers - truth).norm(dim=-1).flatten().tolist())
        none.extend((area < 5).flatten().tolist())
    result["objects"] = {
        "n": len(errors),
        "missing": sum(none),
        "median_error_pixels": float(np.median(errors) * 48),
        "p95_error_pixels": float(np.percentile(errors, 95) * 48),
        "within_1px": sum(e * 48 < 1 for e in errors),
    }
    generator = torch.Generator().manual_seed(44121)
    X, y = behaviour(20000, generator)
    result["steering"] = {
        "n": len(y),
        "teacher_agreement": float((policy.action(*X).argmax(-1) == y).float().mean()),
    }

    # Hold all state constant, swap the pixels of two goals and verify a change in action.
    rgb, truth = render(128, rng)
    pose = torch.zeros(128, 4)
    pose[:, 2] = 1
    i = next(i for i, d in enumerate(data) if d.skill == "go" and d.source == "blue")

    def run(images):
        out = policy(
            t[i : i + 1].float().expand(128, -1, -1),
            m[i : i + 1].expand(128, -1),
            images,
            b[i : i + 1].expand(128, -1),
            pose,
            torch.zeros(1, 1),
        )
        return out[5][:, 0], out[6].argmax(-1), out[3]

    xy, a, _ = run(rgb)
    mirror = rgb.flip(2)
    inv, other, _ = run(mirror)
    _, _, blank = run(torch.full_like(rgb, 0.75))
    result["intervention"] = {
        "command": data[i].phrase,
        "mirrored_frames": len(a),
        "reflected_xy_within_1px": int(
            ((xy - inv * torch.tensor([1.0, -1.0])).norm(dim=-1) < 1 / 48).sum()
        ),
        "changed_motor_action": int((a != other).sum()),
        "false_targets_on_blank": int((blank > 5).sum()),
    }
    return result


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--checkpoint", type=Path, default=CHECKPOINT)
    args.add_argument("--out", type=Path)
    a = args.parse_args()
    net = restore(a.checkpoint)
    report = json.dumps(evaluate(net), indent=2)
    print(report)
    if a.out:
        a.out.write_text(report + "\n")
