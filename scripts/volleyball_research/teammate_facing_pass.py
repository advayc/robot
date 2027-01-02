import json
import math

from scripts.volleyball_research import paired_pass as pair

p, t = pair.load_teacher()
mj, np = pair.mj, pair.np
make_pair, prepare, hand_side = pair.make_pair, pair.prepare, pair.hand_side


def execute(m, f, prep, context, second, fade=0.45, early=0.12, avoid=0.25):
    return pair.run_pass(t, m, f, prep, context, second, fade, early, avoid, facing=True)


if __name__ == "__main__":
    for sep, xoff, r in ((0.65, 0.9, 0.2), (0.65, 1.0, 0.2), (0.75, 0.9, 0.2), (0.65, 0.9, 0.25)):
        xml, f = make_pair(p, sep, x_offset=xoff, yaw_b=math.pi)
        m = mj.MjModel.from_xml_string(xml)
        prep = prepare(m, t, f, 0.2, r, "right")
        print("PREP", json.dumps(prep[0]), flush=True)
        if not prep[0]["valid"]:
            continue
        for second in (
            (0.0, 0.0, 0.0, 0.0, 0.12, 0.12),
            (-0.3, -0.4, -0.25, 0.2, 0.08, 0.12),
            (-0.4, -0.6, -0.25, 0.2, 0.12, 0.12),
            (-0.4, -0.6, -0.25, 0.2, 0.18, 0.12),
            (-0.3, -0.4, 0.0, 0.0, 0.12, 0.12),
        ):
            z = execute(m, f, prep, (0.03, 0.0, 0.3, -0.3), second, 0.25, 0.08, 0.2)
            z.update(sep=sep, xoff=xoff, rollB=r, yawB=math.pi)
            print(json.dumps(z), flush=True)
