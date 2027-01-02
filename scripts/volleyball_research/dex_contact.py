from scripts.volleyball_research import curl_contact as contact

pose = contact.prepare(oriented=False)
s, ready, d, c, origin = pose
m, mj, np, t = s["m"], s["mj"], s["np"], s["t"]


def trial(dx, dy, dz, vz, curl, start, dur, sp=0., el=0.):
    return contact.run(m, pose, (dx, dy, dz, vz), (curl, start, dur, sp, el))


if __name__ == "__main__":
    contact.sweep(trial, ((0., 0.), (.025, 0.), (-.025, 0.), (0., .035)))
