"""Two-arm forearm pass for the free-standing G1.

A single horizontal observation of the incoming toss sets both the timing
and the waist turn. The controller receives no height or vertical speed.
"""


def f(t, a, x, v, y, w):
    """Update a fresh copy of the 29 standing targets in place.

    t is elapsed time in seconds. a holds servo targets in radians.
    (x, y) is the launch position in metres and (-v, w) is the horizontal
    launch velocity in m/s. The ball approaches the robot from positive X.
    """
    targets = a
    closing_speed, lateral_speed = v, w

    # Estimate arrival at the wrists, near x = -2.15 m. The denominator
    # approximates the extra flight time caused by air resistance.
    travel = (x + 2.15) / closing_speed
    arrival = travel / (1 - 0.082 * travel)
    time_from_arrival = t - arrival
    lateral_position = y + lateral_speed * travel

    def ramp(phase):
        return 1 / (1 + 2 ** (-phase))

    # Pairs of smooth ramps create temporary changes in posture.
    prepare = ramp(22 * time_from_arrival + 10)
    recover = ramp(17 * time_from_arrival - 7)
    crouch = prepare - ramp(30 * time_from_arrival + 1)
    receive = prepare - recover
    lift = ramp(35 * time_from_arrival + 0.5) - recover
    bring_arms_together = 0.2 * (prepare - ramp(35 * time_from_arrival - 2))

    # Both legs bend and straighten together. Hip and ankle rotation
    # compensate for knee flexion while the feet stay on the court.
    leg = [
        -0.4 * crouch, 0, 0,    # Hip pitch, roll and yaw
        0.7 * crouch,           # Knee
        -0.3 * crouch, 0,       # Ankle pitch and roll
    ]
    targets[0:6] += leg
    targets[6:12] += leg

    # Turn toward the predicted intercept and lean into the preparation.
    waist_yaw = 2.15 * lateral_position * receive
    waist_pitch = 0.18 * crouch - 0.07 * lift
    targets[12:15] += [waist_yaw, 0, waist_pitch]

    # The shoulders roll in opposite directions. Both arms share the
    # same pitch and elbow motion. The wrist targets stay at their defaults.
    shoulder_pitch = -0.23 * receive - 0.74 * lift
    elbow = 0.28 * receive
    targets[15:19] += [shoulder_pitch, -bring_arms_together, 0, elbow]
    targets[22:26] += [shoulder_pitch, bring_arms_together, 0, elbow]
