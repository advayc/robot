"""Right-foot strike. The support leg balances the kick using base and hip feedback."""


def f(time, targets, ball_x, ball_y, pose, velocity):
    def ramp(start, width):
        t = min(1, max(0, time - start) / width)
        return t**2 * (3 - 2*t)

    lean = ramp(.02, .41) - ramp(.95, .4)
    balance = ramp(1.1, .2)
    windup = ramp(.36, .29)
    kick = ramp(.63, .2)
    knee = windup - ramp(.72, .125)
    extend = kick - ramp(.88, .33)
    load = windup - kick
    counter = load - extend

    pitch = .052 * lean
    roll = .051 * lean
    catch = .18 * balance * velocity[0]
    left, right = .046*lean - .12*balance*velocity[1] - .6*balance*pose[8:15:6]
    targets[:6] += [
        .03*load - pitch, -roll, 0, 2*pitch, (.047 - .06*ball_y)*extend - pitch + catch, left
    ]
    targets[6:12] += [
        .11*load - .51*extend, (ball_y + .12)*(load + 2*extend) - .08*extend - roll, 0,
        1.09*knee - .15*extend, .3*(knee-load) + (2*ball_x - .77)*extend + catch, right
    ]
    targets[12:15] += [-(.15 + .35*ball_y)*counter, -.1*lean, .06*lean]
    swing = .31*counter
    targets[15:19] += [swing - .13*lean, .51*lean, 0, -.56*lean]
    targets[22:26] += [-swing - .13*lean, -.51*lean, 0, -.56*lean]
