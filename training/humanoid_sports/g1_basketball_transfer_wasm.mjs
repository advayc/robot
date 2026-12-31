// The first transfer, carry and return legs all measure the same two-G1 world.
import fs from 'node:fs';
import crypto from 'node:crypto';
import getMujoco from '@mujoco/mujoco';

export const dt = .002;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const blend = (a, b, f) => a.map((x, i) => x + (b[i] - x) * f);
export const norm = a => Math.hypot(...a);
export function smooth(x) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const fileHash = path => sha256(fs.readFileSync(path));

export async function loadTransferWorld(xmlPath, policyPath, nativePath) {
  const policy = JSON.parse(fs.readFileSync(policyPath));
  const native = JSON.parse(fs.readFileSync(nativePath));
  const xml = fs.readFileSync(xmlPath);
  if (sha256(xml) !== policy.modelSha256 || native.modelSha256 !== policy.modelSha256)
    throw Error('model hash mismatch');

  const mj = await getMujoco(), vfs = new mj.MjVFS();
  vfs.addBuffer('paired.xml', new Uint8Array(xml));
  const m = mj.MjModel.mj_loadXML('paired.xml', vfs);
  const d = new mj.MjData(m), force = new mj.DoubleBuffer(6);
  if (m.nq !== 79 || m.nv !== 76 || m.nu !== 58 || m.neq !== 0 || Math.abs(m.opt.timestep - dt) > 1e-12)
    throw Error('wrong two-G1 physics ABI');

  function id(type, name) {
    const i = mj.mj_name2id(m, type, name);
    if (i < 0) throw Error('missing ' + name);
    return i;
  }
  const ball = id(5, 'sports_ball'), floor = id(5, 'floor');
  const players = ['', 'receiver_'], sides = ['left', 'right'];
  const hands = players.map(p => sides.map(s => id(5, p + s + '_rubber_hand_contact')));
  const wrists = players.map(p => new Set(sides.map(s => id(1, p + s + '_wrist_yaw_link'))));
  const pads = players.map(p => new Set(sides.flatMap(s => [0,1,2,3].map(i => id(5, p + s + '_contact_' + i)))));

  function reset(state) {
    mj.mj_resetData(m, d);
    d.qpos.set(state.qpos);
    d.qvel.set(state.qvel);
    d.ctrl.set(state.ctrl);
    mj.mj_forward(m, d);
  }

  // Index by physical player even when the roles swap. Any wrist contact ends
  // free flight, but only a named rubber hand can count toward a loaded grip.
  function contacts() {
    const named = [new Set(), new Set()], anatomical = [false, false];
    const foot = [new Set(), new Set()], handForce = [[0, 0], [0, 0]];
    let floorTouch = false, forbidden = false;
    const vec = d.contact;
    try {
      for (let j = 0; j < d.ncon; j++) {
        const ct = vec.get(j);
        try {
          if (ct.dist > 0) continue;
          const a = ct.geom1, b = ct.geom2;
          if (a === floor || b === floor) {
            const other = a === floor ? b : a;
            for (let k = 0; k < 2; k++) if (pads[k].has(other)) foot[k].add(other);
          }
          if (a !== ball && b !== ball) continue;
          const other = a === ball ? b : a;
          if (other === floor) {
            floorTouch = true;
            continue;
          }
          const body = m.geom_bodyid[other];
          const player = wrists[0].has(body) ? 0 : wrists[1].has(body) ? 1 : -1;
          if (player < 0) {
            forbidden = true;
            continue;
          }
          anatomical[player] = true;
          const hand = hands[player].indexOf(other);
          if (hand < 0) continue;
          named[player].add(hand);
          mj.mj_contactForce(m, d, j, force);
          handForce[player][hand] = Math.max(handForce[player][hand], force.GetView()[0]);
        } finally {
          ct.delete();
        }
      }
    } finally {
      vec.delete();
    }
    return {named, anatomical, foot, handForce, floorTouch, forbidden};
  }

  function finiteState() {
    return Array.from(d.qpos).every(Number.isFinite) && Array.from(d.qvel).every(Number.isFinite)
      && Array.from(d.actuator_force).every(Number.isFinite);
  }
  function hasWarnings() {
    // MjData owns the warning vector. Only release the entries returned by get().
    const warnings = d.warning;
    let found = false;
    for (let i = 0; i < warnings.size(); i++) {
      const w = warnings.get(i);
      if (w.number) found = true;
      w.delete();
    }
    return found;
  }
  function frame() {
    return {time: d.time, qpos: Array.from(d.qpos), ctrl: Array.from(d.ctrl)};
  }
  function dispose() {
    force.delete();
    d.delete();
    m.delete();
    vfs.delete();
  }
  return {policy, native, mj, m, d, id, reset, contacts, finiteState, hasWarnings, frame, dispose};
}

// A carry hands off both live servo vectors. Only a fresh episode resets the
// world and records an initial frame. Later legs continue with the same MjData.
export function firstPass(world, row, {trace = false, continuation = false} = {}) {
  const {policy, mj, m, d} = world, g = policy.captureGate;
  const timing = row.senderTimingJitterS, negative = row.negative;
  let [spacing, sp, se, sd, openstart, openroll, opendur, rp, re, rr, rw, cp, ce, cdur] = policy.controller.parameters;
  sd += timing[0];
  openstart += timing[1];
  const ctrl = continuation ? Array.from(d.ctrl.slice(0, 29)) : policy.sourceCradle.initial.ctrl;
  const receiverCtrl = continuation ? Array.from(d.ctrl.slice(29)) : ctrl;
  const target = ctrl.slice(), opened = ctrl.slice(), r1 = receiverCtrl.slice();
  let r0 = receiverCtrl.slice();
  for (const off of [15, 22]) {
    const sign = off === 15 ? 1 : -1;
    target[off] = sp; target[off+3] = se;
    opened[off+1] = sign * openroll; opened[off] = -.40; opened[off+3] = 1;
    r0[off] = rp; r0[off+3] = re; r0[off+1] = sign * rr; r0[off+4] = sign * rw;
    r1[off] = cp; r1[off+3] = ce; r1[off+1] = sign * rr; r1[off+4] = sign * rw;
  }
  if (negative === 'fixed-ready-receiver') r0 = receiverCtrl.slice();
  if (!continuation) world.reset(row.reset);
  else if (d.time <= 0) throw Error('Live carry prerequisite required');

  const phaseStart = d.time, events = [], frames = [];
  let receiverStamp = null, firstReceiver = null, lastSender = null;
  let sReleasePos = null, sReleaseVel = null, rInPos = null, rInVel = null;
  let holdSteps = 0, senderHolds = 0, dualHold = 0, maxDual = 0, endForces = [0, 0];
  const peakHands = [[0, 0], [0, 0]], minHeight = [2, 2], maxTilt = [0, 0];
  let maxExcess = 0, floorTicks = 0, forbiddenTicks = 0, valid = true;
  const everS = new Set(), everR = new Set(), freeAcc = [];
  let lastPads = [new Set(), new Set()], prevClear = false, prevVz = d.qvel[72], prevAnat = [false, false];
  if (trace && !continuation) frames.push(world.frame());

  for (let i = 0; i < Math.round(policy.timeoutSeconds / dt); i++) {
    const t = i * dt, s = smooth((t - .6) / sd), ret = smooth((t - 1.3) / 1.);
    const pre = blend(blend(ctrl, target, s), ctrl, ret), op = smooth((t - openstart) / opendur);
    const sender = negative === 'no-release' ? ctrl : blend(pre, opened, op);
    const recv = receiverStamp === null || negative === 'fixed-ready-receiver' || negative === 'fixed-prepared-receiver'
      ? r0 : blend(r0, r1, smooth((t - receiverStamp) / cdur));
    d.ctrl.set(sender, 0);
    d.ctrl.set(blend(receiverCtrl, recv, smooth(t / .5)), 29);
    mj.mj_step(m, d);
    if (!world.finiteState()) { valid = false; break; }

    const pos = Array.from(d.qpos.slice(72, 75)), vel = Array.from(d.qvel.slice(70, 73));
    const {named, anatomical: anat, handForce, foot, floorTouch, forbidden} = world.contacts();
    lastPads = foot;
    for (let k = 0; k < 2; k++) for (let h = 0; h < 2; h++)
      peakHands[k][h] = Math.max(peakHands[k][h], handForce[k][h]);
    endForces = handForce[1];
    floorTicks += Number(floorTouch);
    forbiddenTicks += Number(forbidden);
    if (t < .6) {
      holdSteps++;
      senderHolds += Number(named[0].size === 2);
    } else {
      for (const h of named[0]) everS.add(h);
      for (const h of named[1]) everR.add(h);
      if (anat[0]) {
        lastSender = d.time; sReleasePos = pos.slice(); sReleaseVel = vel.slice();
      }
      if (anat[1] && firstReceiver === null) {
        firstReceiver = d.time; rInPos = pos.slice(); rInVel = vel.slice(); receiverStamp = t;
      }
      const clear = !anat[0] && !anat[1] && !floorTouch && !forbidden && lastSender !== null && firstReceiver === null;
      if (prevClear && clear) freeAcc.push((vel[2] - prevVz) / dt);
      prevClear = clear;
      dualHold = !anat[0] && named[1].size === 2 && firstReceiver !== null ? dualHold + 1 : 0;
      maxDual = Math.max(maxDual, dualHold);
      if (anat[0] !== prevAnat[0] || anat[1] !== prevAnat[1]) {
        events.push({time: d.time, senderAnatomicalContact: anat[0], receiverAnatomicalContact: anat[1],
          position: pos, velocity: vel, namedHandContactCounts: named.map(x => x.size)});
      }
    }
    prevAnat = anat;
    prevVz = vel[2];
    for (let k = 0; k < 2; k++) {
      const o = 36 * k;
      minHeight[k] = Math.min(minHeight[k], d.qpos[o+2]);
      maxTilt[k] = Math.max(maxTilt[k], Math.acos(clamp(1 - 2 * (d.qpos[o+4]**2 + d.qpos[o+5]**2), -1, 1)));
    }
    for (let a = 0; a < 58; a++)
      maxExcess = Math.max(maxExcess, d.actuator_force[a] - m.actuator_forcerange[2*a+1],
        m.actuator_forcerange[2*a] - d.actuator_force[a]);
    if (trace) frames.push(world.frame());
    if (Math.min(d.qpos[2], d.qpos[38]) < .65 || pos[2] < .14 || Math.abs(pos[1]) > .5 || pos[0] > spacing + .4) break;
  }
  if (world.hasWarnings()) valid = false;

  const gap = firstReceiver === null || lastSender === null ? null : firstReceiver - lastSender;
  const travel = sReleasePos === null || rInPos === null ? null : norm(rInPos.map((x, i) => x - sReleasePos[i]));
  const horizontal = sReleasePos === null || rInPos === null ? null : rInPos[0] - sReleasePos[0];
  const hold = dualHold * dt, speed = norm(Array.from(d.qvel.slice(70, 73)));
  const rootSpeeds = [0, 1].map(k => norm(Array.from(d.qvel.slice(35*k, 35*k+6))));
  const finalPads = lastPads.map(s => s.size);
  const avg = freeAcc.length ? freeAcc.reduce((a, b) => a + b, 0) / freeAcc.length : null;
  const senderDualHoldFraction = senderHolds / Math.max(holdSteps, 1);
  const success = Boolean(
    valid && senderDualHoldFraction >= g.initialDualFraction && everS.size === 2 && everR.size === 2 &&
    gap !== null && gap >= g.minimumFreeFlightS && travel !== null && travel >= g.minimumAirborneTravelM &&
    horizontal !== null && horizontal >= .015 && sReleaseVel[0] > .03 && floorTicks === 0 && forbiddenTicks === 0 &&
    avg !== null && Math.abs(avg + 9.81) < .05 && hold >= g.exclusiveDualHoldS && speed <= g.maxBallSpeedMps &&
    endForces.every(f => f > .05) && Math.min(...minHeight) >= g.minimumRootHeightM &&
    Math.max(...maxTilt) <= g.maximumTiltRad && Math.min(...finalPads) >= g.minimumFootPads &&
    maxExcess <= g.maxActuatorExcessNm && Math.max(...rootSpeeds) < .1
  );
  return {
    ...(continuation ? {continuedFromActualState: true, phaseStartS: phaseStart, phaseElapsedS: d.time - phaseStart} : {}),
    seed: row.seed, stress: row.stress, negative, valid, success, ballRespawns: 0,
    senderDualHoldFraction, senderHands: everS.size, receiverHands: everR.size,
    lastSenderContactS: lastSender, firstReceiverContactS: firstReceiver, freeFlightS: gap,
    releasePosition: sReleasePos, releaseVelocity: sReleaseVel, receiverArrivalPosition: rInPos, receiverArrivalVelocity: rInVel,
    airborneTravelM: travel, airborneForwardTravelM: horizontal, meanFreeFlightAccelerationMps2: avg,
    exclusiveReceiverDualHoldS: hold, peakExclusiveDualHoldS: maxDual * dt,
    finalReceiverPalmNormalForcesN: endForces, peakPalmNormalForcesN: peakHands, maxActuatorLimitExcessNm: maxExcess,
    floorContactTicks: floorTicks, forbiddenBallContactTicks: forbiddenTicks,
    minRootHeightsM: minHeight, maxRootTiltsRad: maxTilt, finalRootSpeedsMps: rootSpeeds, finalFootPads: finalPads,
    finalBallPosition: Array.from(d.qpos.slice(72, 75)), finalBallSpeedMps: speed, elapsedSeconds: d.time, events, frames
  };
}
