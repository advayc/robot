from scripts.volleyball_research import paired_pass as pair

p, t = pair.load_teacher()
mj, np = pair.mj, pair.np
make_pair, prepare, hand_side = pair.make_pair, pair.prepare, pair.hand_side


def execute(m, f, prep, context, second, fade=0.45, early=0.12, avoid=0.25,
            align_a=0.0, align_b=0.0, timing_b=0.0, wrist_yaw_b=0.0,
            impulse_gain=0.0, target_horizontal=0.35):
    return pair.run_pass(
        t, m, f, prep, context, second, fade, early, avoid, facing=True,
        alignment=(align_a, align_b, timing_b, wrist_yaw_b),
        impulse=(impulse_gain, target_horizontal),
    )


if __name__ == "__main__":
    pair.sweep(p, t, execute)
