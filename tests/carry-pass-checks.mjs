import assert from 'node:assert/strict'

export function assertCarryPass(r) {
  assert.equal(r.success, true)
  assert.equal(r.acquisition.success, true)
  assert.equal(r.acquisition.bilateralLoadedGroundedFractionLast200ms, 1)
  assert.ok(r.acquisition.finalPalmForcesN.every((f) => f > 3.9))
  assert.deepEqual(r.acquisition.finalPads, [8, 8])
  assert.equal(r.possession.success, true)
  assert.equal(r.possession.bothHandsFraction, 1)
  assert.equal(r.possession.ticks, 6300)
  assert.ok(Math.abs(r.possession.swingFootAdvanceM - 0.05251544127662516) < 1e-6)
  assert.ok(Math.abs(r.possession.supportedSwingS - 0.31) < 1e-9)
  assert.ok(Math.abs(r.possession.ballAdvanceM - 0.03779906755975243) < 1e-6)
  assert.deepEqual(r.possession.finalPads, [8, 8])
  assert.equal(
    r.possession.floorTicks + r.possession.forbiddenTicks + r.possession.receiverContactTicks,
    0,
  )
  assert.equal(r.first.success, true)
  assert.ok(Math.abs(r.first.startTimeS - 13.2) < 1e-8)
  assert.ok(Math.abs(r.first.freeFlightS - 0.056) < 1e-8)
  assert.ok(Math.abs(r.first.exclusiveReceiverDualHoldS - 2.834) < 1e-8)
  assert.deepEqual(r.first.finalPads, [8, 8])
  assert.equal(r.first.floorContactTicks + r.first.forbiddenContactTicks, 0)
  assert.equal(r.first.maxActuatorExcessNm, 0)
  assert.ok(Math.abs(r.elapsedSeconds - 18) < 1e-8)
}

export function assertNoStep(noStep) {
  assert.equal(noStep.acquisition.success, true)
  assert.equal(noStep.possession.success, false)
  assert.equal(noStep.possession.bothHandsFraction, 1)
  assert.ok(Math.abs(noStep.possession.swingFootAdvanceM) < 0.001)
  assert.equal(noStep.first, undefined)
  assert.equal(noStep.success, false)
}

export function assertNoRelease(noRelease) {
  assert.equal(noRelease.acquisition.success, true)
  assert.equal(noRelease.possession.success, true)
  assert.equal(noRelease.first.success, false)
  assert.equal(noRelease.success, false)
}
