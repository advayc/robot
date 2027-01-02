from scripts.volleyball_research import curl_contact as contact

pose = contact.prepare(oriented=True)
s, ready, d, c, origin = pose
m, mj, np, t = s["m"], s["mj"], s["np"], s["t"]


def trial(dx, dy, dz, vz, curl, start, dur, sp=0., el=0.):
    return contact.run(
        m, pose, (dx, dy, dz, vz), (curl, start, dur, sp, el), cap=2., fade_start=1.2, fade_duration=1.4,
    )


if __name__ == "__main__":
    motions = (
        (0, .08, .15, 0., 0.), (.5, .08, .15, 0., 0.), (1., .08, .15, 0., 0.),
        (.5, .08, .15, -.15, -.1), (.5, .05, .1, -.25, -.2),
        (1., .05, .1, -.25, -.2), (0, .05, .1, -.25, -.2),
    )
    contact.sweep(trial, contact.PALM_OFFSETS, motions)
