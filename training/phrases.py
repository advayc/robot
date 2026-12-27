"""Command supervision. Each example describes one action in a composable plan."""

from __future__ import annotations

import random
import re
from dataclasses import dataclass

from conversation import add_conversation
from sources import corpus

ROBOTS = ["biped", "quad", "spot", "arms"]
COLORS = ["red", "blue", "green", "yellow", "purple", "orange"]
REFS = COLORS + ["nearest", "farthest", "leftmost", "rightmost"]
ORDERS = ["none", "nearer", "farther"]
ALIASES = {
    "closest": "nearest",
    "furthest": "farthest",
    "crimson": "red",
    "scarlet": "red",
    "azure": "blue",
    "cobalt": "blue",
    "emerald": "green",
    "gold": "yellow",
    "golden": "yellow",
    "violet": "purple",
    "amber": "orange",
}
TEMPLATES = {
    "go": "go to @|head to @|head toward @|move near @|walk towards @|run to @|take me to @|take yourself to @|approach @|walk to @|navigate to @|trot over to @|reach @|visit @|make your way to @|go stand on @|get close to @|stop on @|move onto @|get to @|go over to @|walk forward until you get to @|to @|@|find @|follow @|walk up to @|stand at @|drive to @|can you get over to @|step onto @|go ahead to @|travel to @|walk over and stop at @|go for @|go stand near @|stop when you reach @",
    "face": "look at @|turn to face @|face @|point yourself toward @|rotate toward @|turn towards @|orient yourself to @|stare at @|look towards @|line up with @|turn to @|aim at @|face the direction of @|point at @|turn and look at @|keep your eyes on @",
    "orbit": "go around @|circle @|walk around @|loop around @|move in a circle around @|orbit @|do a lap of @|run around @|circle around @|trot in a loop around @|make a circle around @|go in a circle around @|walk a circle around @|circle @ clockwise|circle @ counterclockwise|go clockwise around @|go round @|do one full loop round @",
    "between": "stand between @ and #|go between @ and #|move halfway between @ and #|stop midway between @ and #|stand in the middle of @ and #|split the distance between @ and #|go to the midpoint of @ and #|walk to the center between @ and #|place yourself halfway from @ to #|center yourself between @ and #",
    "patrol": "patrol @ and #|go back and forth between @ and #|walk from @ to # and back|shuttle between @ and #|patrol between @ and #|visit @ and #|go to @ and #|walk to @ and #|check @ and #|go from @ to #|patrol from @ to #|travel between @ and # and back",
    "home": "return to base|go home|return home|back to the beginning|go back to the start|move back to the origin|go to the center|come back|reset your position|return to where you started|head back home|back to base|go back to center|return to your starting position|park the arms|return both arms to home|home position|back to home|home",
    "forward": "go|forward|walk|run|move forward|walk ahead|go forward|move straight|walk forward|go straight ahead|advance|step forward|run forward|take a step|take two steps forward|walk 3 steps|move 20 cm forward|walk straight ahead|walk straight|go ahead|move ahead|trot|trot forward|forwards|walk forwards|go straight|start walking|walk a bit|move forwards|take 4 steps|walk straight for 30 cm|step ahead|march forward|go a little further|walk 0.3 m|keep going|walk a meter|walk 10 inches|move 2 feet",
    "back": "walk back|walk backwards|back off|back up|go backwards|reverse|step back|go backward|move back|take two steps back|retreat|back away|back|walk backward|move in reverse|step backwards|go back|move backwards|take a step backwards|back up 15 cm|back up two steps|reverse direction|trot backwards",
    "left": "turn left|look to your left|left|turn to the left|rotate left|rotate counterclockwise|make a left|take a left turn|pivot to the left|turn 90 degrees left|turn left 30 degrees|turn anticlockwise|go left|face left|veer left|turn left a bit|rotate 45 degrees counter clockwise|pivot left|turn to your left|turn ninety degrees to the left",
    "right": "turn right|look to your right|right|turn to the right|rotate right|rotate clockwise|make a right|take a right turn|pivot to the right|turn 90 degrees right|turn right 30 degrees|turn clockwise|go right|face right|veer right|turn right a bit|rotate 45 degrees clockwise|pivot right|turn to your right|turn ninety degrees to the right",
    "spin": "spin|turn around|do a spin|turn 180 degrees|rotate 360 degrees|spin in place|spin around|twirl|do a 360|spin clockwise|spin to the left|spin right|make a full turn|turn all the way around|make a u turn|turn back around|turn in place|turn a full circle",
    "slideLeft": "slide left|sidestep left|strafe left|move sideways to your left|step left|move left|shuffle left|walk sideways to the left|take a step to the left|go sideways left",
    "slideRight": "slide right|sidestep right|strafe right|move sideways to your right|step right|move right|shuffle right|walk sideways to the right|take a step to the right|go sideways right",
    "wave": "wave|say hi|raise your arm|say hello|wave hello|wave your right arm|wave your left arm|wave your hands|wave at me|greet me|hello|wave both arms|wave goodbye|give me a wave|wave your hand|lift your hand|put your hands up|wave twice|hi|wave to the camera|wave your arms|give me a high five|greet the crowd|say bye|wave hi",
    "dance": "dance|do a dance|do a little dance|perform a dance|show me a dance move|wiggle|boogie|dance for me|dance around|bust a move|show off|do a trick|celebrate|do a victory dance|shake it|do the robot|do something fun|move to the beat|sway side to side|wiggle your hips|dance in place",
    "march": "march|march in place|walk in place|march on the spot|do a robot march|trot in place|step in place|marching|march like a soldier|lift your feet alternately|show me your marching gait|march here|do a little march",
    "tap": "tap your foot|foot tap|tap the right foot|tap your feet|tap the floor|stamp your foot|tap one foot|stomp|tap foot|tap your left foot|tap your right foot twice|tap a foot|lift your foot",
    "tiptoe": "tiptoe|stand on tiptoes|stand on your toes|go on your tippy toes|tip toe|tip toes|stretch up on your toes|rise onto your toes|stand on your tip toes|raise your heels",
    "bow": "bow|take a bow|bow down|bend forward|lean down|give me a bow|play bow|do a little bow|bow to me|bow your head|lean forward|bend down|lower your head|take a deep bow",
    "sit": "sit|sit down|crouch|lie down|lay down|take a seat|rest on the ground|sit like a dog|kneel|lower your body|sit on the ground|squat|lie flat|go down|settle down",
    "stand": "stand|stand up|get up|rise|rise up|stand tall|get back up|straighten up|stand still|normal stance|stand upright|stand on all four feet|neutral pose|reset pose|return to neutral",
    "shake": "shake|offer your paw|raise a paw|paw|give paw|shake my hand|lift your front paw|give me your paw|lift a leg|paw up|shake hands|right paw|give me a paw|shake a paw",
    "pushup": "do push ups|do a pushup|push up|do a push up|exercise|pushups|do three pushups|do some push-ups|do pushups|do a press up|work out",
    "look": "look around|shake your head|scan the room|move your head|look side to side|turn your head|look both ways|scan around|survey the area|check your surroundings|look about",
    "pick": "pick up @|grab @|lift @|hold @|pick @ up|grasp @|take @|pick @|get a hold of @|raise @|pick up @ with your left arm|use the right arm to grab @|take hold of @|pick up @ and hold it|pick up @ using both fingers|lift up @|grip @",
    "place": "put it down|drop it|let go|place it on @|put it on @|release the block|drop it on @|place it at @|place on @|place it in @|put it onto @|move it to @|drop on @|lower it|put it back|set it down|release it|put down the cube|put the cube on @|place the block on @",
    "transfer": "put @ on #|pick up @ and place it on #|move @ to #|place @ in #|pick @ and place it on #|carry @ to #|transfer @ onto #|pick and place @ on #|drop @ at #|put @ onto #|put @ in #|move @ into #|relocate @ to #|take @ to #|move @ onto #|place @ on #|grab @ and move it to #|use your left arm to transfer @ to #|lift @ onto #|move @ over to #|take @ and put it on #|pick up @ and drop it on #|move @ over #|@ to #|pick up @ and put it down on #|send @ to #|transfer @ to #|move @ from here to #|set @ on #",
    "stack": "stack @ on #|put @ on top of #|stack @ onto #|build a tower with @ on #|put @ atop #|place @ on top of #|stack @ on top of #|stack @ over #|put @ above #|stack @ and #|place @ atop #",
    "sort": "sort the blocks|sort everything|put all the cubes on the pads|sort all cubes|move all blocks|organize the blocks|sort by color|sort|clear the table|move the cubes to their targets|put everything away|use both arms to sort|arrange the three blocks",
    "open": "open gripper|open your hand|spread your fingers|open both grippers|open the left claw|open the jaws|open the right gripper|open the fingers|release the gripper|open claws",
    "close": "close gripper|close your hand|close both grippers|close the left claw|close the jaws|close the right gripper|close your fingers|close the grippers|make a fist|close claws",
    "stop": "stop|halt|stop now|freeze|cancel|abort|stop moving|stop walking|stop the robot|do nothing|never mind|do not move|stay|stay still|stop there|hold still|stay where you are",
    "wait": "wait|pause for 2 seconds|wait a second|wait three seconds|hold for 5 seconds|wait for a bit|pause for a moment|wait 2s|pause briefly|hold on",
    "unknown": "take a picture|fly|jump|jump over the box|write a poem|call my phone|play music|fetch my shoes|climb the wall|bake a cake|open the door|go to the kitchen|run a test|what is the weather|tell me a joke|what can you do|who are you|do a backflip|do a flip|change color|hello world|go to mars|charge my phone|move the chair|pick up a glass|drive a car|play soccer|destroy @|paint @|throw @|walk through walls|sing a song|lift a car|jump high|print hello|swim|attack|jump up|run away|delete all files|what is two plus two|roll over|how are you|put @ in the garbage|tell me a story|push @|open a box|build a house|catch a ball|find my keys",
}
# Questions share the vision backbone, but never receive a motor command.
QUESTIONS = {
    "locate": "where is @|where can I find @|locate @|what direction is @|where is @ relative to you|do you see @|can you see @|is @ visible|is there @|tell me where @ is|which way is @|how far away is @|how far are you from @|what is the distance to @|how close are we to @|give me the position of @|find the location of @|where are you in relation to @|what are the coordinates of @|point out the location of @|show me the coordinates for @|where’s @|is @ in the scene|what side is @ on",
    "describe": "what do you see|what can you see|tell me what you see|list all visible objects|look around and tell me what you see|describe the scene|what is in the scene|tell me the colors|which colors are visible|how many markers are there|how many cubes are there|what colors are the cubes|what objects are in front of you|describe your surroundings|how many blocks can you see|what is on the table|which pads are visible|how many objects can you see|what markers are there|what does your camera see|where are the markers|what is around me|tell me about your surroundings|what is around you|list the targets|what items are visible|report your view|what are the colors of the blocks",
}
TEMPLATES.update(QUESTIONS)
SKILLS = [*TEMPLATES, "route", "tower", "salute"]
TARGETS = ["go", "face", "orbit", "between", "patrol"]
MOBILE = SKILLS[: SKILLS.index("wave")]
MANIP = ["pick", "place", "transfer", "stack", "sort", "open", "close"]
MOTORS = [
    "hold",
    "walk",
    "creep",
    "turnL",
    "turnR",
    "adjustL",
    "adjustR",
    "trimL",
    "trimR",
    "curveL",
    "curveR",
]
# Normalized stride lengths in units of half the camera width.
STRIDE = [0.03981 / 0.46, 0.07278 / 0.58, 0.24 / 2.70, 0.1]


@dataclass(frozen=True)
class Example:
    phrase: str
    skill: str
    robot: str
    source: str = ""
    goal: str = ""


def refs(phrase):
    colors = [ALIASES.get(w, w) for w in re.findall("[a-z]+", phrase.lower())]
    return ([w for w in colors if w in REFS] + ["", ""])[:2]


def make(seed=21, count=215):
    r = random.Random(seed)
    result = {}

    def add(text, skill, robot):
        phrase = " ".join(text.strip().lower().split())
        a, b = refs(phrase)
        ex = Example(phrase, skill, robot, a, b)
        result[(phrase, robot)] = ex

    for skill, items in TEMPLATES.items():
        if skill in QUESTIONS:
            continue
        choices = items.split("|")
        for i in range(count if "@" in items else max(116, len(choices) * 5)):
            robot = r.choice(ROBOTS[:3] if skill in MOBILE else ["arms"] if skill in MANIP else ROBOTS)
            if skill in ("face", "go") and i % 9 == 0:
                robot = "arms"
            text = choices[i % len(choices)]
            first, second = r.sample(COLORS, 2)
            if skill in ("go", "orbit", "face") and i % 6 == 0:
                first = r.choice(REFS[6:8])
            article = r.choice(["the ", "the ", "", "that "])
            mobile = [
                "",
                " marker",
                " target",
                " circle",
                " pad",
                " dot",
                " disc",
                " goal",
                " spot",
                " one",
                " beacon",
                " zone",
                " ring",
                " tile",
            ]
            for key, color in [("@", first), ("#", second)]:
                if i % 8 == 2:
                    color = r.choice([k for k, v in ALIASES.items() if v == color])
                if skill in ("transfer", "pick", "stack") and (key == "@" or skill == "stack"):
                    obj = r.choice(["", " block", " cube", " box", " object", " cube", " block"])
                else:
                    obj = r.choice(mobile)
                text = text.replace(key, article + color + obj)
            if i >= len(choices):
                text = (
                    r.choice(
                        [
                            "",
                            "",
                            "",
                            "please ",
                            "could you ",
                            "can you ",
                            "robot ",
                            "I want you to ",
                            "hey ",
                            "now ",
                            "slowly ",
                            "will you ",
                            "just ",
                            "would you please ",
                            "quickly ",
                        ]
                    )
                    + text
                )
                text += r.choice(
                    ["", "", "", "", " please", " now", " for me", " slowly", " quickly", "!"]
                )
            if (
                skill in ("forward", "back", "left", "right", "slideLeft", "slideRight", "spin", "wait")
                and i % 4 == 2
            ):
                text += (
                    " "
                    + str(r.choice([2, 3, 5, 10, 15, 20, 30, 40, 45, 60, 90, 120, 180, 270, 360]))
                    + (
                        " degrees"
                        if skill in ("left", "right", "spin")
                        else " seconds"
                        if skill == "wait"
                        else r.choice([" cm", " steps", " cm", " centimeters"])
                    )
                )
            add(text, skill, robot)
    # Vary turn units and direction independently so that the number cannot predict the side.
    for side, direction in [("left", "counterclockwise"), ("right", "clockwise")]:
        for i in range(100):
            body = r.choice(ROBOTS[:3])
            n = str(r.randint(1, 18) * 10)
            degree = r.choice([" degrees", "°", " deg"])
            op = r.choice(["turn", "pivot", "rotate", "swing", "turn yourself"])
            word = r.choice([side, direction, "to the " + side])
            add(
                r.choice(
                    [
                        f"{op} {word} {n}{degree}",
                        f"{op} {n}{degree} {word}",
                        f"could you {op} {n}{degree} {word} please",
                    ]
                ),
                side,
                body,
            )
    for i in range(88):
        obj = r.choice(["closest", "nearest", "farthest", "furthest"])
        verb = r.choice(["move to", "go towards", "walk over to", "run to", "trot to", "reach", "go for"])
        add(
            verb + " the " + obj + r.choice([" marker", " target", " point", " one", " disc", " pad"]),
            "go",
            r.choice(ROBOTS[:3]),
        )
    # Adapt the destination frame of HuRIC motions to objects in the camera.
    for text, frames in corpus():
        robot = r.choice(ROBOTS[:3])
        if frames == ["Motion"]:
            m = re.search(
                r"\b(to|towards|near|into|next to|to the front of|close to|in front of)\b", text
            )
            if m and not re.search("away|left of|right of", text):
                for color in r.sample(COLORS, 3):
                    add(text[: m.end()] + " the " + color + " marker", "go", robot)
            elif "forward" in text:
                add(text, "forward", robot)
            elif "back" in text:
                add(text, "back", robot)
        elif frames == ["Change_direction"]:
            add(text, "left" if "left" in text else "right", robot)
        elif len(frames) == 1 and frames[0] in (
            "Taking",
            "Bringing",
            "Giving",
            "Placing",
            "Closure",
            "Attaching",
            "Change_operational_state",
            "Inspecting",
        ):
            if not refs(text)[0]:
                add(text, "unknown", r.choice(ROBOTS))
    # Additional compositional variation and unsupported goal types. Keep this
    # after the original source adaptation so the earlier samples stay stable.
    for key, templates in QUESTIONS.items():
        choices = templates.split("|")
        for i in range(405 if key == "locate" else 225):
            robot = r.choice(ROBOTS)
            word = r.choice(COLORS + ["nearest", "closest", "farthest", "furthest"])
            noun = r.choice(
                ["", " marker", " circle", " target", " cube", " pad", " block", " one", " point"]
            )
            prefix = r.choice(["", "please ", "", "robot ", "hey ", ""])
            question = choices[i % len(choices)].replace("@", r.choice(["the ", "a ", ""]) + word + noun)
            add(prefix + question + r.choice(["", "?", ""]), key, robot)
    for i in range(120):
        robot = r.choice(ROBOTS)
        word = r.choice(["nearest", "closest", "farthest", "furthest"])
        noun = r.choice(["marker", "object", "target", "pad", "circle", "one", "point"])
        add(
            r.choice(
                [
                    f"which {noun} is {word}",
                    f"what is the {word} {noun}",
                    f"which is the {word} {noun}",
                    f"which color is {word} to me",
                ]
            ),
            "locate",
            robot,
        )
    for i in range(188):
        robot = r.choice(ROBOTS[:3])
        verb = r.choice(
            [
                "walk straight to",
                "bring yourself to",
                "chase",
                "move directly to",
                "run straight for",
                "step onto",
                "travel over to",
                "trot up to",
                "sprint toward",
                "make it to",
                "get yourself onto",
                "walk all the way to",
                "go directly to",
                "move yourself onto",
                "come to",
                "track",
                "head right for",
            ]
        )
        add(
            verb
            + " "
            + r.choice(["", "the "])
            + r.choice(COLORS)
            + r.choice([" marker", " goal", " circle", " dot", " pad", ""]),
            "go",
            robot,
        )
    for i in range(110):
        color = r.choice(COLORS)
        hand = r.choice(["left", "right"])
        add(
            r.choice(
                [
                    f"point to the {color} block",
                    f"show me the {color} pad with your {hand} hand",
                    f"point at {color} with your {hand} arm",
                    f"aim your {hand} hand at {color}",
                ]
            ),
            "face",
            "arms",
        )
        add(
            r.choice(
                [
                    f"release the {color} cube",
                    f"drop {color}",
                    f"let go of the {color} block",
                    f"set {color} down",
                    f"put {color} back down",
                ]
            ),
            "place",
            "arms",
        )
        add(
            r.choice(
                [
                    f"wave your {hand} arm",
                    f"wave your {hand} hand",
                    f"wave with your {hand} hand",
                    f"raise your {hand} hand",
                ]
            ),
            "wave",
            r.choice(["biped", "arms"]),
        )
        add(
            r.choice(
                [
                    f"lift your {hand} front foot",
                    f"raise the front {hand} paw",
                    f"can you give me your {hand} paw",
                    f"lift your {hand} paw",
                ]
            ),
            "shake",
            r.choice(["quad", "spot"]),
        )
        add(
            r.choice(
                [
                    "move forward for ",
                    "walk for ",
                    "walk straight for ",
                    "trot forward for ",
                    "go straight for ",
                ]
            )
            + str(r.randrange(1, 16))
            + " seconds",
            "forward",
            r.choice(ROBOTS[:3]),
        )
    for i in range(150):
        vehicle = r.choice(ROBOTS)
        color = r.choice(
            [
                "pink",
                "black",
                "white",
                "cyan",
                "teal",
                "brown",
                "grey",
                "turquoise",
                "silver",
                "magenta",
                "gray",
                "rainbow",
            ]
        )
        add(
            r.choice(
                [
                    "walk to the ",
                    "face the ",
                    "bring me the ",
                    "is there a ",
                    "go to the ",
                    "where is the ",
                    "pick up the ",
                ]
            )
            + color
            + r.choice([" marker", " goal", " flag", " circle", " one", " box", " cube"]),
            "unknown",
            vehicle,
        )
        add(
            r.choice(
                [
                    "balance on one foot",
                    "balance on your hind legs",
                    "stand on one leg",
                    "touch your toes",
                    "do a handstand",
                    "give me a ride",
                    "speak to me",
                    "send me an email",
                    "sing",
                    "do a somersault",
                    "walk up stairs",
                    "go north",
                    "go west",
                    "go south",
                    "walk east",
                    "leap",
                    "fly to the ceiling",
                    "sprint up the stairs",
                    "lift a heavy box",
                    "make me coffee",
                    "head to the door",
                    "talk to me",
                    "take off",
                    "play fetch",
                    "jump forward",
                    "jump to red",
                    "climb stairs",
                    "catch the ball",
                    "build a house",
                    "drive around town",
                    "walk into the kitchen",
                    "play a song",
                    "open the window",
                    "lie on your back",
                    "write code",
                    "pick up a ball",
                    "what is your name",
                    "what is your favorite color",
                    "what time is it",
                    "what do you know",
                    "walk to the chair",
                ]
            ),
            "unknown",
            vehicle,
        )
    # Compositional tasks. These are labels for learning, the runtime sees only
    # the contextual token embeddings supplied to the exported heads.
    for i in range(235):
        a, b = r.sample(COLORS, 2)
        body = r.choice(ROBOTS[:3])
        marker = r.choice(["marker", "dot", "point", "target", "disc", "circle"])
        pre = r.choice(["", "please ", "could you ", "", "robot ", "can you ", "now "])
        adj = r.choice(["nearest", "closest", "furthest", "farthest", "leftmost", "rightmost"])
        source = "the " + adj + " " + marker
        if i % 3 == 0:
            source = (
                "the "
                + marker
                + " "
                + r.choice(["closest", "nearest", "farthest", "furthest"])
                + r.choice([" to ", " from "])
                + a
            )
        add(
            pre
            + r.choice(["walk to ", "go to ", "move toward ", "visit ", "trot to ", "head for "])
            + source,
            "go",
            body,
        )
        add(pre + r.choice(["look at ", "turn to ", "point at ", "face "]) + source, "face", body)
        add(
            pre + r.choice(["where is ", "what color is ", "which one is ", "can you find "]) + source,
            "locate",
            body,
        )
        add(
            pre
            + r.choice(["pick up ", "hold ", "grasp ", "grab ", "lift "])
            + "the "
            + adj
            + r.choice([" cube", " block"]),
            "pick",
            "arms",
        )
        add(
            pre
            + r.choice(["move ", "take ", "carry ", "place ", "transfer "])
            + "the "
            + adj
            + " cube to "
            + r.choice(["orange", "yellow", "purple"]),
            "transfer",
            "arms",
        )
        add(
            pre + "move " + r.choice(["red", "blue", "green"]) + " to the " + adj + " pad",
            "transfer",
            "arms",
        )
        add(
            pre + r.choice(["point at ", "show me ", "point to "]) + "the " + adj + " pad", "face", "arms"
        )
        quantifier = r.choice(["each ", "all the ", "all four ", "all 4 ", "every ", "every single "])
        add(
            pre
            + r.choice(
                [
                    "walk to ",
                    "trot to ",
                    "go visit ",
                    "stand on ",
                    "visit ",
                    "approach ",
                    "reach ",
                    "travel to ",
                    "patrol ",
                    "check ",
                ]
            )
            + quantifier
            + marker
            + ("s" if quantifier.startswith("all") else ""),
            "route",
            body,
        )
        add(
            pre
            + r.choice(
                [
                    "build a tower",
                    "make a tower of blocks",
                    "stack all three blocks",
                    "pile up all the cubes",
                    "stack all 3 cubes",
                    "stack everything",
                    "build a tower with all the cubes",
                    "stack the blocks into a tower",
                    "put all the blocks on top of one another",
                    "stack up the cubes",
                    "make one tall stack",
                    "stack all the cubes",
                    "make a tower with all three blocks",
                    "build a stack",
                    "pile them up",
                    "put the cubes in a tower",
                    "arrange the cubes vertically",
                    "stack the three cubes",
                    "build a cube tower",
                ]
            ),
            "tower",
            "arms",
        )
        add(
            pre
            + r.choice(
                [
                    "give me a salute",
                    "salute",
                    "salute with your left hand",
                    "salute with your right arm",
                    "give a military salute",
                    "salute the crowd",
                    "salute me",
                    "salute like a soldier",
                    "stand at attention and salute",
                    "salute with both arms",
                ]
            ),
            "salute",
            r.choice(["biped", "arms"]),
        )
    for i in range(450):
        a, b = r.sample(COLORS, 2)
        body = r.choice(ROBOTS[:3])
        marker = r.choice(["marker", "dot", "point", "target", "disc", "circle", "one"])
        pre = r.choice(["", "please ", "could you ", "", "robot ", "can you ", "now "])
        op = r.choice(["closer", "nearer", "farther", "further"])
        pair = r.choice(
            [a + " or " + b, a + " and " + b, "the " + a + " " + marker + " or the " + b + " " + marker]
        )
        obj = r.choice(
            [
                "the " + op + " of " + pair,
                "whichever is " + op + " " + pair,
                "the " + op + " " + marker + " between " + pair,
                pair + " whichever is " + op,
            ]
        )
        add(
            pre + r.choice(["walk to ", "go to ", "trot to ", "go for ", "head to ", "move to "]) + obj,
            "go",
            body,
        )
        add(pre + r.choice(["face ", "point at ", "look at ", "turn toward "]) + obj, "face", body)
        add(
            r.choice(
                [
                    "is " + a + " " + op + " than " + b,
                    "which of " + pair + " is " + op,
                    "which " + marker + " is " + op + " " + pair,
                    "which is " + op + " " + pair,
                    "which is " + op + " to me " + pair,
                    "what is " + op + " " + pair,
                    "between " + pair + " which is " + op,
                ]
            )
            + r.choice(["", "?"]),
            "locate",
            r.choice(ROBOTS),
        )
        add(
            r.choice(
                [
                    "is " + a + " visible",
                    "is the " + a + " " + marker + " visible",
                    "is " + a + " in view",
                    "can you see " + a,
                    "is there a " + a + " " + marker,
                    "is " + a + " the closest",
                    "is " + a + " the farthest",
                    "is " + a + " the nearest " + marker,
                ]
            ),
            "locate",
            r.choice(ROBOTS),
        )
    # Balanced opposing selectors matter here. Without double-reference
    # examples, the model can copy the first direction onto the second noun.
    for i in range(280):
        pre = r.choice(["", "please ", "can you ", "could you ", "robot ", ""])
        a, b = r.choices(["leftmost", "rightmost", "closest", "nearest", "farthest", "furthest"], k=2)
        thing = r.choice(["cube", "block", "box"])
        verb, onto = r.choice(
            [
                ("place", "on"),
                ("carry", "to"),
                ("move", "onto"),
                ("take", "to"),
                ("transfer", "to"),
                ("put", "on"),
                ("set", "on"),
                ("lift", "onto"),
            ]
        )
        add(f"{pre}{verb} the {a} {thing} {onto} the {b} pad", "transfer", "arms")
        if a != b:
            add(f"{pre}stack the {a} {thing} on the {b} {thing}", "stack", "arms")
        if i % 2 == 0:
            add(f"{pre}pick up the {a} {thing} and put it on the {b} pad", "transfer", "arms")
    for i in range(195):
        body = r.choice(ROBOTS[:3])
        pre = r.choice(["", "please ", "can you ", "could you ", "robot ", ""])
        color = r.choice(COLORS)
        side = r.choice(["left", "right"])
        obj = r.choice(["disc", "dot", "target", "marker", "spot", "circle", "goal", "object"])
        add(
            pre
            + r.choice(
                [
                    "get yourself over to",
                    "bring yourself toward",
                    "walk directly up to",
                    "reach",
                    "go stand by",
                    "come up to",
                    "aim for",
                    "go and find",
                    "move all the way to",
                    "get as close as you can to",
                    "walk forward all the way to",
                    "bring yourself to",
                    "walk closer to",
                    "stop by",
                    "find your way to",
                ]
            )
            + " the "
            + color
            + " "
            + obj,
            "go",
            body,
        )
        add(
            pre
            + r.choice(
                [
                    "go back to where you began",
                    "return to your initial position",
                    "come back to the beginning",
                    "get back to where you were",
                    "go back to the origin",
                    "go to your original place",
                    "come back to where you started",
                    "head back to the beginning",
                    "return to where we began",
                    "go to the starting line",
                    "return to your start",
                    "return to your home position",
                    "go back to your spot",
                    "head to base",
                    "go back to your original spot",
                ]
            ),
            "home",
            body,
        )
        add(
            pre
            + r.choice(
                ["step forward with your ", "take one step forward with the ", "take a step with your "]
            )
            + side
            + " "
            + r.choice(["foot", "leg", "paw"]),
            "forward",
            body,
        )
        add(
            pre
            + r.choice(
                [
                    "turn the lights on",
                    "start the car",
                    "throw a ball",
                    "launch into the air",
                    "fly over a fence",
                    "hop on one leg",
                    "jump over a " + color + " " + obj,
                    "paint the " + color + " cube",
                    "make your eyes light up",
                    "carry the whole table",
                    "play dead",
                    "go through a door",
                    "open the fridge",
                    "draw a square",
                    "do a cartwheel",
                    "make a sandwich",
                    "fill up a bottle",
                    "grab that chair",
                    "kick the ball",
                    "write a sentence",
                    "tell me a fact",
                    "invert yourself",
                    "fetch the newspaper",
                    "sing happy birthday",
                    "put the " + color + " " + obj + " in a drawer",
                    "follow my hand",
                    "climb up a shelf",
                    "build me a car",
                    "search the web",
                    "go sit on a chair",
                    "catch the ball",
                    "go to the table",
                    "pick up my keys",
                    "go to my room",
                    "play with a ball",
                ]
            ),
            "unknown",
            r.choice(ROBOTS),
        )
    # Balance secondary actions that are easy to confuse with frequent ones.
    for i in range(265):
        body = r.choice(ROBOTS[:3])
        prefix = r.choice(["", "please ", "", "can you ", "could you ", "robot ", "now "])
        a, b = r.sample(COLORS, 2)
        noun = r.choice(["markers", "targets", "dots", "discs", "points", "circles"])
        action = r.choice(
            [
                "go to",
                "move to",
                "walk to",
                "stop at",
                "stand at",
                "reach",
                "head for",
                "park at",
                "wait at",
            ]
        )
        relation = r.choice(
            [
                "the midpoint between",
                "the middle of",
                "the halfway point between",
                "a point midway between",
                "the center of",
                "the midpoint of",
                "a position directly between",
                "the point halfway between",
            ]
        )
        add(f"{prefix}{action} {relation} the {a} and {b} {noun}", "between", body)
        add(
            prefix
            + r.choice(
                [
                    "walk to",
                    "trot to",
                    "move to",
                    "go to",
                    "run to",
                    "head towards",
                    "stand by",
                    "stop close to",
                    "bring yourself up to",
                ]
            )
            + " the "
            + a
            + " "
            + noun[:-1],
            "go",
            body,
        )
        obj = "the " + r.choice(COLORS[:3]) + " " + r.choice(["cube", "block", "box"])
        add(
            prefix
            + r.choice(
                [
                    "pick " + obj + " up",
                    "grab " + obj,
                    "get hold of " + obj,
                    "take " + obj,
                    "pick up " + obj,
                    "raise " + obj,
                    "lift " + obj,
                ]
            )
            + r.choice(
                [
                    " from the table",
                    " up high",
                    " above the surface",
                    " off the floor",
                    " in the air",
                    " carefully",
                    " with the gripper",
                    " with one hand",
                    " in your left hand",
                    " with your right claw",
                    " and hold it",
                ]
            ),
            "pick",
            "arms",
        )
        add(
            prefix
            + r.choice(
                [
                    "sort",
                    "organize",
                    "arrange",
                    "separate",
                    "tidy up",
                    "put away",
                    "sort out",
                    "put in order",
                ]
            )
            + " "
            + r.choice(["the ", "all the ", "all three ", "the 3 "])
            + r.choice(["blocks", "cubes", "boxes"])
            + r.choice(
                [
                    " with both hands",
                    " by color",
                    " using both arms",
                    " onto the pads",
                    " with your two arms",
                    "",
                ]
            ),
            "sort",
            "arms",
        )
        add(
            prefix
            + r.choice(["place", "carry", "put", "move", "transfer", "take"])
            + " "
            + obj
            + " "
            + r.choice(["onto", "to", "on", "over to"])
            + " the "
            + r.choice(COLORS[3:])
            + " "
            + r.choice(["pad", "target", "marker", "spot", "circle"]),
            "transfer",
            "arms",
        )
        if i % 2 == 0:
            add(
                prefix
                + r.choice(
                    [
                        "turn to look at",
                        "face toward",
                        "face directly toward",
                        "aim yourself at",
                        "turn in the direction of",
                        "look straight at",
                        "keep facing",
                        "orient toward",
                        "turn your body to face",
                    ]
                )
                + " the "
                + a
                + " "
                + noun[:-1],
                "face",
                body,
            )
        if i % 3 == 0:
            add(
                prefix
                + r.choice(
                    [
                        "go back to",
                        "travel back to",
                        "get back to",
                        "return to",
                        "walk back to",
                        "drive back to",
                        "head back to",
                    ]
                )
                + " "
                + r.choice(
                    [
                        "the start",
                        "your starting point",
                        "base",
                        "the origin",
                        "the initial pose",
                        "the starting position",
                        "the spot you started from",
                        "home",
                    ]
                ),
                "home",
                body,
            )
    add_conversation(add, r, ROBOTS, COLORS)
    return list(result.values())
