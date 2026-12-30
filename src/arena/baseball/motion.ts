import { Euler, MathUtils, Quaternion, Vector3 as V } from 'three'
import type { AthletePose } from '../match/contract'
import { shoulderMount, solveArm, yaw } from '../match/ik'

const rubber = -18.44
const ease = MathUtils.smoothstep
const halfPi = Math.PI / 2

// Cubic Hermite paths in seconds and metres. The last three entries are
// world velocities, so release and contact have defined tangents even when
// the game clock samples either side of them during replay.
type Key = [time: number, x: number, y: number, z: number, vx?: number, vy?: number, vz?: number]
function path(t: number, ...keys: Key[]) {
  let a = keys[0]
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]
    if (t <= b[0]) {
      const dt = b[0] - a[0]
      const u = Math.max(0, (t - a[0]) / dt)
      const v = dt * u * (1 - u)
      const sample = (k: 1 | 2 | 3) =>
        MathUtils.lerp(a[k], b[k], u * u * (3 - 2 * u)) +
        v * ((1 - u) * (a[k + 3] ?? 0) - u * (b[k + 3] ?? 0))
      return new V(sample(1), sample(2), sample(3))
    }
    a = b
  }
  return new V(a[1], a[2], a[3])
}

// Pivot on the toes as the back heel comes up. MatchAthlete asks for the
// sole centre, 164 mm behind the front edge of the rendered G1 boot.
function pivot(sole: V, startYaw: number, heading: number, pitch: number) {
  const toe = 0.164
  return sole
    .add(new V(toe, 0, 0).applyQuaternion(yaw(startYaw)))
    .sub(new V(toe * Math.cos(pitch), 0, -toe * Math.sin(pitch)).applyQuaternion(yaw(heading)))
}

function pitchingFeet(t: number) {
  const lift = ease(t, -1.2, -0.73)
  const stride = ease(t, -0.61, -0.15)
  const leftFoot = path(
    t,
    [-1.2, 0.33, 0.12, 0],
    [-0.73, 0.18, -0.22, 0.58],
    [-0.46, 0.49, -0.19, 0.36, 2.5, 0.92, -1.35],
    [-0.25, 1.19, 0.04, 0.104, 2.94, 0.55, -1.35],
    [-0.15, 1.35, 0.07, 0],
  )
  leftFoot.x += rubber

  // Push off the rubber, then let the trailing leg counterbalance the
  // forward trunk tilt and swing around to a second, braced landing.
  const push = ease(t, -0.36, -0.15)
  const rightFootYaw = -1.41 + 1.16 * push + 0.5 * ease(t, 0.04, 0.31) - 0.32 * ease(t, 0.31, 0.55)
  const rightFootPitch = 0.91 * push + 0.65 * ease(t, -0.15, 0.05) - 1.56 * ease(t, 0.14, 0.55)
  const rightFoot = pivot(new V(rubber, -0.05, 0), -1.41, -1.41 + 1.16 * push, 0.91 * push)
  if (t > -0.15) {
    rightFoot.copy(
      path(
        t,
        [-0.15, rightFoot.x, rightFoot.y, rightFoot.z],
        [-0.084, rubber + 0.102, -0.214, 0.193, 4.21, -0.86, 1.77],
        [0, rubber + 0.39, -0.29, 0.39, 3.2, -1.4, 4.4],
        [0.16, rubber + 0.74, -0.58, 0.84, 2.36, -1, 0],
        [0.34, rubber + 1.36, -0.69, 0.51, 3.7, 0.68, -3.7],
        [0.55, rubber + 1.76, -0.4, 0],
      ),
    )
  }
  return {
    leftFoot,
    leftFootYaw: -0.45 - 1.28 * lift + 1.65 * stride,
    leftFootPitch: 0.59 * lift - 0.59 * ease(t, -0.53, -0.24),
    rightFoot,
    rightFootYaw,
    rightFootPitch,
  }
}

export function pitcher(t: number): { pose: AthletePose; ball: V } {
  // Shift onto the rubber before lifting the front knee. The drive
  // lowers the pelvis, then the planted front leg extends into release.
  const pelvis = path(
    t,
    [-1.6, 0.15, 0.025, 1.086],
    [-1.24, 0.065, -0.02, 1.045, -0.38, -0.12, 0],
    [-0.82, 0.028, -0.06, 1.117],
    [-0.52, 0.156, -0.053, 1.072, 0.8, 0.1, -0.27],
    [-0.15, 0.641, 0.018, 0.902, 2.08, 0.23, 0],
    [0, 0.934, 0.051, 1.045, 2.62, 0.06, 0.58],
    [0.19, 1.29, 0.004, 1.059, 0.84, -0.41, -0.3],
    [0.55, 1.5, -0.165, 0.974, 0.38, -0.16, 0],
    [0.98, 1.535, -0.163, 1.046],
  )
  pelvis.x += rubber
  const coil = ease(t, -1.45, -0.73)
  const open = ease(t, -0.53, -0.13)
  const hips = ease(t, -0.23, 0.015)
  const chest = ease(t, -0.147, 0.056)
  const finish = ease(t, 0, 0.18)
  const recover = ease(t, 0.19, 0.94)
  const heading = -0.84 - 0.94 * coil + 0.55 * open + 1.36 * hips + 0.29 * finish - 0.42 * recover
  const torsoYaw = -0.45 - 1.52 * coil + 0.52 * open + 1.88 * chest + 0.39 * finish - 0.82 * recover
  const lean = 0.08 - 0.13 * open + 0.86 * ease(t, -0.088, 0.096) - 0.63 * recover
  const roll = 0.07 * coil - 0.23 * chest + 0.16 * recover
  const local = (v: V) => v.applyQuaternion(yaw(torsoYaw)).add(pelvis)

  // Hands travel together until the knee starts down. The glove reaches
  // for home plate, then folds against the ribs as the chest turns past it.
  const gather = ease(t, -1.39, -0.85) - ease(t, -0.75, -0.47)
  const set = new V(0.345, -0.045, 0.22 + 0.27 * gather)
  const split = ease(t, -0.59, -0.345)
  const leftHand = local(
    set
      .clone()
      .add(new V(0, 0.123, 0.041))
      .lerp(
        path(
          t,
          [-0.5, 0.32, 0.33, 0.22],
          [-0.215, 0.15, 0.805, 0.46],
          [-0.11, 0.36, 0.524, 0.415, 1.3, -4.8, -1.3],
          [0.022, 0.39, 0.155, 0.116],
          [0.23, 0.29, 0.33, 0.039],
          [0.84, 0.39, 0.28, -0.018],
        ),
        split,
      ),
  )
  const leftElbow = local(new V(0.012 - 0.11 * chest, 0.41, 0.109 + 0.18 * open - 0.2 * chest))

  // A compact arm circle into layback, then the elbow leads and the
  // forearm accelerates over it. The ball sits just beyond the palm.
  const arm = path(
    t,
    [-0.59, 0.074, -0.41, 1.35],
    [-0.369, -0.157, -0.36, 0.883, -1.18, 1.58, 0],
    [-0.268, -0.237, -0.125, 1.165, 0.3, 1.35, 4.69],
    [-0.149, 0.065, -0.217, 1.659, 3.04, -2.35, 1.9],
    [-0.095, 0.257, -0.371, 1.699, 4.47, -3.2, -0.87],
    [-0.044, 0.652, -0.522, 1.475, 9.94, 0, 0],
    [-0.023, 0.826, -0.415, 1.635, 19.47, 6.84, 12.02],
    [-1 / 120, 1.203, -0.34, 1.788, 30.3, 1.22, 3.57],
    [0, 1.463, -0.337, 1.807, 31.4, 0.47, 1.88],
    [0.016, 1.785, -0.246, 1.591, 9.47, 6.12, -17.28],
    [0.042, 1.893, -0.071, 1.207, -1.89, 6.7, -12.3],
    [0.105, 1.726, 0.218, 0.881, -3.9, 1.4, -1.27],
    [0.213, 1.518, 0.254, 0.81],
    [0.467, 1.805, -0.294, 0.835, 0.8, -2.39, 0.61],
    [0.892, 1.918, -0.422, 1.071],
  )
  arm.x += rubber
  const rightHand = local(set).lerp(arm, split)
  const elbow = path(
    t,
    [-0.45, -0.24, -0.03, 1.19],
    [-0.265, 0.005, 0.14, 1.314, 2.54, -0.62, 0.53],
    [-0.145, 0.331, -0.144, 1.32, 3.78, -2.9, 0.7],
    [-0.055, 0.862, -0.38, 1.416, 9.2, -1.2, 0.76],
    [-0.01, 1.272, -0.351, 1.434, 7.81, 1.86, -1.1],
    [0.042, 1.746, -0.247, 1.306, 3.2, 4.2, -3.0],
    [0.18, 1.912, -0.015, 1.18],
    [0.51, 1.667, -0.519, 1.14],
    [0.87, 1.563, -0.529, 1.131],
  )
  elbow.x += rubber
  const rightElbow = local(new V(0.008, -0.366, 0.115)).lerp(elbow, split)

  // The ball sits on the inside of the palm. Follow the same elbow plane
  // as MatchAthlete so the grip turns with the forearm during layback.
  const base = new Quaternion().setFromEuler(new Euler(roll, 0, heading, 'ZXY'))
  const spine = new Quaternion().setFromEuler(new Euler(roll, lean, torsoYaw, 'ZXY'))
  const waist = new V(-0.006, 0, 0.055).applyQuaternion(base).add(pelvis)
  const { shoulder } = shoulderMount(waist, spine, 1.48, -1)
  const { lowerQ } = solveArm(shoulder, rightHand, rightElbow.clone().sub(shoulder), 1.48, -1)
  const ball = new V(0, 0.046, 0).applyQuaternion(lowerQ).add(rightHand)
  return {
    pose: {
      team: 0,
      pos: pelvis.clone().setZ(0),
      pelvis,
      yaw: heading,
      torsoYaw,
      lean,
      roll,
      crouch: MathUtils.clamp((1.1 - pelvis.z) / 0.32, 0, 1),
      ...pitchingFeet(t),
      leftHand,
      leftElbow,
      rightHand,
      rightElbow,
    },
    ball,
  }
}

export function batter(t: number): { pose: AthletePose; knob: V; tip: V } {
  const ready = 1 - ease(t, -0.57, -0.4)
  const waggle = Math.sin(7.8 * t) * ready
  const gather = ease(t, -0.45, -0.25)
  const stride = ease(t, -0.29, -0.15)
  const hips = ease(t, -0.19, 0.055)
  const chest = ease(t, -0.139, 0.096)
  const finish = ease(t, 0.03, 0.245)
  const settle = ease(t, 0.31, 0.92)
  const heading = halfPi - 0.224 * gather + 1.32 * hips + 0.31 * finish - 0.59 * settle
  const torsoYaw = halfPi + 0.035 * waggle - 0.47 * gather + 2.0 * chest + 0.53 * finish - 0.95 * settle
  const roll = -0.07 * gather + 0.282 * chest - 0.19 * finish - 0.022 * settle
  const lean = 0.125 + 0.124 * gather - 0.158 * chest - 0.06 * finish + 0.06 * settle
  const pelvis = path(
    t,
    [-0.45, 0.078, -0.96, 1.037],
    [-0.281, 0.18, -0.986, 1.016],
    [-0.15, 0.123, -0.981, 0.951, -0.78, 0.12, 0],
    [0.03, 0.004, -0.944, 0.995, -0.39, 0.12, 0.31],
    [0.235, -0.053, -0.939, 1.06],
    [0.77, 0.01, -0.963, 1.031],
  )
  pelvis.z += 0.008 * waggle
  const leftFoot = path(
    t,
    [-0.408, -0.211, -0.928, 0],
    [-0.288, -0.133, -0.933, 0.128],
    [-0.15, -0.343, -0.948, 0],
  )
  const rightFootPitch = 0.665 * (ease(t, -0.157, 0.089) - settle)
  const rightFootYaw = 1.43 + 1.14 * hips - 0.47 * settle
  const rightFoot = pivot(new V(0.39, -0.99, 0), 1.43, rightFootYaw, rightFootPitch)

  // Keep the barrel back while the knob comes down and the rear elbow
  // slots in. Azimuth and elevation are continuous through the wrap.
  const knob = path(
    t,
    [-0.45, 0.363, -0.585, 1.325],
    [-0.205, 0.47, -0.646, 1.357],
    [-0.106, 0.324, -0.615, 1.244, -2.64, 0.87, -2.85],
    [-0.05, 0.133, -0.6, 1.035, -4.51, -0.23, -3.67],
    [0, -0.12, -0.705, 0.92, -5.46, -2.16, 0.21],
    [0.061, -0.364, -0.898, 1.081, -1.86, -4.12, 4.02],
    [0.145, -0.388, -1.133, 1.435, 0.87, -1.66, 3.69],
    [0.303, -0.237, -1.221, 1.684],
    [0.88, -0.291, -1.137, 1.302],
  )
  knob.x += 0.015 * waggle
  knob.z += 0.027 * waggle
  const angles = path(
    t,
    [-0.45, -1.79, 1.045, 0],
    [-0.189, -1.68, 0.896, 0, 2.6, -1.7],
    [-0.092, -0.932, 0.466, 0, 16.6, -9.52],
    [-0.042, 0.169, -0.075, 0, 28.4, -4.1],
    [0, halfPi, 0, 0, 33.6, 3.96],
    [0.057, 3.335, 0.414, 0, 27.7, 9.2],
    [0.142, 5.272, 0.762, 0, 12.28, -2.35],
    [0.322, 6.38, 0.276, 0],
    [0.946, 4.73, 1.085, 0],
  )
  const azimuth = angles.x + 0.078 * waggle
  const elevation = angles.y + 0.067 * Math.cos(7.8 * t) * ready
  const axis = new V(
    Math.cos(elevation) * Math.cos(azimuth),
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
  )
  const along = (distance: number) => knob.clone().addScaledVector(axis, distance)
  const local = (x: number, y: number, z: number) =>
    new V(x, y, z).applyQuaternion(yaw(torsoYaw)).add(pelvis)
  return {
    pose: {
      team: 1,
      pos: pelvis.clone().setZ(0),
      pelvis,
      yaw: heading,
      torsoYaw,
      lean,
      roll,
      crouch: MathUtils.clamp((1.1 - pelvis.z) / 0.32, 0, 1),
      leftFoot,
      leftFootYaw: 1.69 + 0.53 * stride,
      leftFootPitch: 0.29 * (ease(t, -0.408, -0.288) - stride),
      rightFoot,
      rightFootYaw,
      rightFootPitch,
      leftHand: along(0.09),
      rightHand: along(0.2),
      leftElbow: local(0.184, 0.418, 0.162 + 0.17 * chest),
      rightElbow: local(
        0.013 + 0.19 * chest + 0.29 * ease(t, 0.029, 0.139),
        -0.46 + 0.19 * ease(t, 0.044, 0.172),
        0.312 - 0.22 * ease(t, -0.185, -0.065) + 0.81 * ease(t, 0.018, 0.13) - 0.5 * settle,
      ),
    },
    knob,
    tip: along(0.86),
  }
}
