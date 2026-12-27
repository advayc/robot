"""Additional single-clause supervision for the shared four-body policy.

Balance requests which share the same object or direction but need different
actuators, and questions which should never cause motion. The sequence planner
is responsible for repetitions, timing and compound routines.
"""

# Each group shares its vocabulary of objects, measurements and polite wrappers.
WALK = {
    "go": [
        "get all the way over to {a}",
        "take me right up to {a}",
        "walk until you're at {a}",
        "head across to {a}",
        "walk yourself over to {a}",
        "end up on {a}",
        "come over to {a}",
        "wander over towards {a}",
        "approach {a} on the floor",
        "go stand right by {a}",
    ],
    "face": [
        "look right at {a}",
        "point your front at {a}",
        "pivot until you're facing {a}",
        "turn in place towards {a}",
        "turn so you can see {a}",
        "turn and face {a}",
        "aim your nose toward {a}",
        "turn your head towards {a}",
        "look in the direction of {a}",
    ],
    "between": [
        "stop right in between {a} and {b}",
        "meet me halfway between {a} and {b}",
        "head to the middle between {a} and {b}",
        "go halfway from {a} to {b}",
        "get in the gap between {a} and {b}",
        "take a position midway from {a} to {b}",
    ],
    "orbit": [
        "make one circuit around {a}",
        "go for a lap round {a}",
        "do a {spin} loop around {a}",
        "walk all the way around {a}",
        "circle {a} in a {spin} direction",
        "do a circle round {a}",
    ],
    "patrol": [
        "shuttle back and forth from {a} to {b}",
        "go from {a} over to {b} and back again",
        "patrol the two spots {a} and {b}",
        "make a round trip from {a} to {b}",
    ],
    "route": [
        "cover all the markers",
        "make the rounds of all the dots",
        "visit every single colored circle",
        "go to each of the four targets",
        "visit all the markers you can see",
        "stop at each dot",
        "head to every colored target",
        "go touch all four discs",
        "travel to every spot",
    ],
    "home": [
        "go back where you came from",
        "take yourself home",
        "walk all the way home",
        "come back to the center of the floor",
        "get back to where you first stood",
        "bring yourself back to your starting place",
        "go back to the middle",
        "return to square one",
    ],
    "forward": [
        "move ahead another {distance}",
        "go straight for about {distance}",
        "crawl forward {distance}",
        "take {steps} paces forward",
        "walk directly ahead of you",
        "keep walking for {distance}",
        "move {distance} straight ahead",
        "take another {steps} steps forward",
        "scoot forward {distance}",
    ],
    "back": [
        "back up a bit",
        "backpedal {distance}",
        "reverse for about {distance}",
        "walk {distance} in reverse",
        "move {steps} paces backwards",
        "step backwards {steps} steps",
        "take {steps} steps in reverse",
        "back away {distance}",
        "scoot back {distance}",
    ],
    "spin": [
        "turn all the way round",
        "turn yourself around",
        "make a complete rotation",
        "do a full circle in place",
        "do a u-turn",
        "spin on the spot",
        "spin in a {spin} direction",
    ],
    "look": [
        "look left and right",
        "look from one side to the other",
        "check both ways",
        "have a look around you",
        "scan from side to side",
        "look around for a moment",
    ],
    "march": [
        "march where you are",
        "march for {steps} steps",
        "do {steps} marching steps",
        "run on the spot",
        "trot in place for {time}",
        "march with your knees up",
        "march right here",
    ],
    "stand": [
        "rise back to your feet",
        "stand on all fours again",
        "get up again",
        "back on your feet",
        "stand back up straight",
        "get up off the ground",
        "get to your feet",
        "return to a standing pose",
    ],
    "pushup": [
        "do {steps} press ups",
        "try a push-up",
        "give me a press-up",
        "show us a pushup",
        "do a few push ups",
        "perform some pushups",
        "do {steps} push ups for me",
    ],
}
DOG = {
    "bow": [
        "give us a bow",
        "do a deep play bow",
        "bow for me",
        "bow like a dog",
        "take a nice bow",
        "dip your head down",
        "bend your front legs for a bow",
        "show me a bow",
        "bow to the audience",
    ],
    "sit": [
        "sit down here",
        "try sitting down",
        "sit down like a good dog",
        "get into a crouch",
        "crouch as low as you can",
        "sit on your hind legs",
        "get down low",
        "relax into a sitting pose",
    ],
    "shake": [
        "offer me your {side} paw",
        "hold out the {side} front paw",
        "shake with your {side} paw",
        "give us the front {side} paw",
        "raise the front {side} leg",
        "let me have a paw",
        "can i shake your {side} paw",
        "hand me your {side} paw",
        "put your {side} paw in my hand",
    ],
    "tap": [
        "tap that {side} paw",
        "stamp with the front {side} paw",
        "tap your {side} front paw",
        "tap the floor with a paw",
        "tap the ground with the {side} leg",
        "tap your front {side} foot",
    ],
}
TABLE = {
    "pick": [
        "take {cube} off the table",
        "grab onto {cube}",
        "hold {cube} up",
        "get {cube} in your hand",
        "get your fingers around {cube}",
        "grip {cube} and lift it",
        "lift {cube} into the air",
        "use the {side} hand to pick {cube} up",
        "lift {cube} off the workspace",
    ],
    "place": [
        "set it back down",
        "leave it on {pad}",
        "lower it down onto {pad}",
        "put it over on {pad}",
        "release it above {pad}",
        "put that down on {pad}",
        "drop it back where it came from",
        "set the block on {pad}",
        "let it go on {pad}",
        "put it back on the table",
    ],
    "transfer": [
        "bring {cube} all the way over to {pad}",
        "take {cube} across to {pad}",
        "get {cube} over to {pad}",
        "put {cube} down onto {pad}",
        "grab {cube} and set it on {pad}",
        "pick {cube} up and put it onto {pad}",
        "relocate {cube} to {pad}",
        "shift {cube} onto {pad}",
        "carry {cube} from the table to {pad}",
        "pick up {cube} and leave it on {pad}",
    ],
    "stack": [
        "set {cube} on top of {second}",
        "rest {cube} atop {second}",
        "balance {cube} on {second}",
        "put {cube} directly above {second}",
        "stack {cube} on {second}",
        "sit {cube} on {second}",
    ],
    "face": [
        "show me {cube}",
        "point a finger at {pad}",
        "indicate {cube}",
        "point at {cube} with one hand",
        "use your {side} gripper to point at {pad}",
        "hover over {cube}",
    ],
    "tower": [
        "put everything into one stack",
        "stack them all on top of each other",
        "pile the blocks up",
        "make a single tower",
        "build the tallest stack you can",
        "stack up all three",
    ],
    "sort": [
        "put each cube where it belongs",
        "tidy those blocks up",
        "move each cube to its own pad",
        "match up the blocks with the pads",
        "sort these out",
        "get everything in order by color",
    ],
    "open": [
        "let your {side} fingers open",
        "spread both claws apart",
        "open your {side} hand wide",
        "unclench the {side} gripper",
        "open up the {side} gripper",
    ],
    "close": [
        "clench your {side} hand",
        "shut your {side} gripper",
        "squeeze the two claws closed",
        "bring your {side} fingers together",
        "make a fist with your {side} hand",
    ],
    "home": [
        "return your grippers to rest",
        "park both hands",
        "bring your arms home",
        "park both arms",
        "reset the arm positions",
        "put both arms back at the start",
    ],
}
COMMON = {
    "wait": [
        "stay put for {time}",
        "take a break for {time}",
        "hold your pose for {time}",
        "stand still for {time}",
        "pause here for {time}",
        "wait {time} right here",
    ],
    "stop": [
        "stop right there",
        "hold it",
        "hold your position",
        "cut it out",
        "freeze right now",
        "stay put",
        "stop everything",
        "cancel the rest",
        "stop this command",
        "don't move",
    ],
    "describe": [
        "what's in view",
        "which colors can you spot",
        "can you list everything you see",
        "what targets are in sight",
        "which colors are on the table",
        "what do you see on the ground",
        "how many different colors are there",
        "can you count the dots",
        "describe what's in front of you",
        "what markers are visible from here",
        "what's in the camera view",
        "name all the cubes",
        "tell me what colors you can see",
        "what's on the floor",
        "count the visible objects",
    ],
    "locate": [
        "how far is it from here to {a}",
        "tell me which way to {a}",
        "which side is {a} on",
        "what's the distance to {a}",
        "where's {a} from here",
        "can you spot {a}",
        "can you tell me where {a} is",
        "which marker is {ref} to you right now",
        "do you see {a} there",
        "where on the table is {a}",
        "is {a} within view",
        "show me where {a} is located",
    ],
    "dance": [
        "do a happy little dance",
        "show me a dance",
        "dance for {time}",
        "dance like a robot",
        "celebrate with a dance",
        "show off your best dance moves",
    ],
}
HANDS = {
    "wave": [
        "give us a wave",
        "wave to everyone with your {side} hand",
        "say hi with your {side} arm",
        "greet everyone",
        "wave both hands at me",
        "say goodbye with a wave",
        "give me a big wave",
    ],
    "salute": [
        "give us a salute",
        "salute using your {side} hand",
        "let's see a salute",
        "show a salute with the {side} arm",
        "salute for {time}",
    ],
}


def add_conversation(add, rng, robots, colors):
    """Use the existing seeded generator and deduplicate by (utterance, body)."""
    choose = rng.choice
    walkers = robots[:3]
    nouns = ["marker", "disc", "target", "dot", "spot", "circle"]
    selectors = ["nearest", "closest", "farthest", "furthest", "leftmost", "rightmost"]

    def request(text, skill, robot):
        pre = choose(
            [
                "",
                "",
                "",
                "can you ",
                "let's ",
                "could you please ",
                "would you ",
                "just ",
                "please ",
                "i'd like you to ",
                "now ",
                "i need you to ",
            ]
        )
        if text.startswith(("what", "which", "can ", "where", "is ", "how", "do you", "let's")):
            pre = choose(["", "", "tell me ", "hey robot "])
        add(pre + text + choose(["", "", "", " for me", " now", " please", " if you can"]), skill, robot)

    for group, kinds, count in [
        (WALK, walkers, 96),
        (DOG, ["quad", "spot"], 104),
        (TABLE, ["arms"], 92),
        (HANDS, ["biped", "arms"], 80),
        (COMMON, robots, 100),
    ]:
        for skill, templates in group.items():
            for i in range(count):
                a, b = rng.sample(colors[:4], 2)
                x, y = rng.sample(colors[:3], 2)
                ref = choose(selectors)
                obj = choose(["cube", "block", "box"])
                text = templates[i % len(templates)].format(
                    a=f"the {ref if i % 4 == 0 else a} {choose(nouns)}",
                    b=f"the {b} {choose(nouns)}",
                    ref=ref,
                    spin=choose(["clockwise", "counterclockwise"]),
                    side=choose(["left", "right"]),
                    steps=rng.randint(1, 8),
                    distance=f"{rng.randint(5, 35)} {choose(['cm', 'centimeters', 'centimetres'])}",
                    time=f"{rng.randint(1, 12)} seconds",
                    cube=f"the {ref if i % 3 == 0 else x} {obj}",
                    second=f"the {y} {obj}",
                    pad=f"the {choose(selectors if i % 5 == 0 else colors[3:])} {choose(['pad', 'circle', 'target'])}",
                )
                request(text, skill, choose(kinds))

    # A sideways step changes position. A turn changes heading.
    for i in range(135):
        for side in ("left", "right"):
            n = rng.randint(1, 7)
            part = choose(["quarter", "half", "three quarter"])
            request(
                choose(
                    [
                        f"make a {part} turn to your {side}",
                        f"rotate a {part} turn {side}",
                        f"turn a little to the {side}",
                        f"turn {n * 15} degrees to your {side}",
                        f"pivot on the spot to your {side}",
                        f"{side} turn by {n * 10} degrees",
                        f"swing around to the {side}",
                        f"turn to the {side} by {n * 10} degrees",
                    ]
                ),
                side,
                choose(walkers),
            )
            request(
                choose(
                    [
                        f"move {n} steps to the {side}",
                        f"take {n} steps to your {side}",
                        f"scoot to the {side}",
                        f"shuffle to your {side} by {n} steps",
                        f"sidestep {side} {n} steps",
                        f"step sideways towards the {side}",
                        f"move {n * 3} cm to your {side}",
                        f"take {n} side steps {side}",
                    ]
                ),
                "slide" + side.title(),
                choose(walkers),
            )

    # Match identical choices with three different intents to break correlations
    # between the order/comparison head and the action label.
    for i in range(220):
        a, b = rng.sample(colors[:4], 2)
        op = choose(["closer", "nearer", "farther", "further", "more distant"])
        pair = choose([f"{a} or {b}", f"the {a} and {b} markers", f"{a} and {b}"])
        obj = choose(
            [
                f"the {op} one of {pair}",
                f"whichever is {op} to you {pair}",
                f"the {op} of the two dots {pair}",
                f"whichever one is {op} {pair}",
                f"the {op} target out of {pair}",
            ]
        )
        body = choose(walkers)
        request(
            choose(["reach ", "approach ", "walk up to ", "stand near ", "go over to "]) + obj, "go", body
        )
        request(choose(["turn to look at ", "face ", "look towards ", "turn to "]) + obj, "face", body)
        add(
            choose(
                [
                    f"which is {op} from here {pair}",
                    f"which one of {pair} is {op} to you",
                    f"of {pair} which one is {op}",
                    f"can you tell me if {a} is {op} than {b}",
                ]
            ),
            "locate",
            body,
        )

    # Unsupported actions deliberately share words and color references with
    # valid skills. Never teach the model that every colored noun is a goal.
    for i in range(240):
        a, b = rng.sample(colors[:3], 2)
        request(
            choose(
                [
                    "fetch a tennis ball",
                    "yelp",
                    "speak like a dog",
                    "bark twice",
                    "hop on the bed",
                    "chase my cat",
                    "roll onto your back",
                    "give me a piggyback ride",
                    f"kick the {a} dot",
                    f"jump across the {b} marker",
                    "fly up into the air",
                    "climb the stairs for me",
                    "sing for me",
                    "do a forward roll",
                    "leap over a hurdle",
                    "run out the door",
                    "crawl under the sofa",
                    "find my wallet",
                    "turn on the tv",
                    "tell me a secret",
                    "go get my mail",
                    "take a video",
                    "pick up the remote",
                ]
            ),
            "unknown",
            choose(walkers),
        )
        request(
            choose(
                [
                    f"throw the {a} block",
                    f"break the {a} cube apart",
                    f"color the box {a}",
                    f"chop the {a} cube",
                    f"stick {a} to {b}",
                    f"cut up the {a} cube",
                    "write on the table",
                    "make the block disappear",
                    "pull the table towards you",
                    "open the lid",
                    "unscrew the cap",
                    f"paint {a} over {b}",
                    "pour out the water",
                    "turn the desk over",
                    "sweep the floor",
                    "put the cup under the tap",
                    "peel a banana",
                    "disassemble that box",
                    "wave a flag",
                    "toss a block at me",
                ]
            ),
            "unknown",
            "arms",
        )

    # Keep short, unadorned instructions represented alongside longer requests.
    # In particular, going to the midpoint is different from visiting both ends.
    for body in walkers:
        for a in colors[:4]:
            for b in colors[:4]:
                if a == b:
                    continue
                for verb in ["stand", "go", "wait", "walk", "stop", "move"]:
                    add(f"{verb} between {a} and {b}", "between", body)
                for verb in ["visit", "patrol", "shuttle between"]:
                    add(f"{verb} {a} and {b}", "patrol", body)
                request(f"visit both the {a} and the {b} markers", "patrol", body)
                request(f"visit the {a} dot and the {b} dot", "patrol", body)
                request(f"pick whichever is closer between {a} and {b} and go there", "go", body)
                request(f"look at whichever is farther between {b} and {a}", "face", body)
    for i in range(110):
        robot = choose(walkers)
        person = choose(
            ["the audience", "our friends", "everybody here", "the camera", "the crowd", "us"]
        )
        request(
            choose(["wave at ", "say hello to ", "say hi to ", "wave goodbye to "]) + person,
            "wave",
            "biped",
        )
        request(
            choose(["show us your moves", "bust out some moves", "dance a bit for ", "boogie for "])
            + " "
            + person,
            "dance",
            robot,
        )
        request(
            choose(["find", "locate", "fetch", "search for", "go get"])
            + " my "
            + choose(["phone", "laptop", "bag", "glasses", "car keys", "lost shoes", "book"]),
            "unknown",
            robot,
        )
        request(
            choose(["kick", "push", "throw", "drag", "pull", "pick up", "roll"])
            + f" the {choose(colors[:4])} {choose(nouns)} across the room",
            "unknown",
            robot,
        )
