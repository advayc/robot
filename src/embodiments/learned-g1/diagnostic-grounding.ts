import { readMarkers, SENSOR_SIZE, type SceneReading } from './marker-sensor'
import {
  conservativeLearnedReading,
  enforceDiagnosticOnly,
  type LearnedMarkerGrounder,
} from './learned-marker-grounder'
import { type VisibilityGate } from './visibility-gate'
import { acceptInstruction, type GroundedPose } from './language-runner'
import type { Instruction } from './language'
export type GroundingMode = 'baseline' | 'learned' | 'visibility-v2'
export type MarkerChallenge = 'plain' | 'dim' | 'clutter'
/** Shared pure live-UI and offline replay pipeline. The caller passes exactly
 * the same rendered RGBA buffer it displays in the camera preview. No labels,
 * mesh transforms, hidden simulator geometry or actuator controls are read. */
export function readGroundingFrame(
  pixels: Uint8Array,
  mode: GroundingMode,
  locator?: LearnedMarkerGrounder,
  visibility?: VisibilityGate,
): SceneReading {
  const baseline = readMarkers(pixels)
  if (mode === 'baseline') return baseline
  if (!locator) throw Error('Learned RGB grounder unavailable. No learned observation selected.')
  const combined = conservativeLearnedReading(locator.read(pixels), baseline)
  if (mode === 'learned') return combined
  if (mode !== 'visibility-v2' || !visibility)
    throw Error('V2 visibility gate unavailable. No learned observation selected.')
  return visibility.apply(combined, visibility.proposals(pixels, combined))
}
export function grounderDescription(mode: GroundingMode) {
  if (mode === 'visibility-v2') return 'V2 visibility veto after learned RGB locator · read-only'
  if (mode === 'learned') return 'Learned RGB locator + baseline veto · read-only'
  return 'Deterministic RGB baseline'
}
export function isDiagnostic(mode: GroundingMode, challenge: MarkerChallenge) {
  return mode !== 'baseline' || challenge !== 'plain'
}
/** Single preflight used by the actual UI. The diagnostic guard runs BEFORE
 * any language planning/reading or runner construction; only queries and
 * explicit stop can reach the underlying parser/decision in those modes. */
export function acceptGroundingInstruction(
  instruction: Instruction,
  mode: GroundingMode,
  challenge: MarkerChallenge,
  observe: () => SceneReading,
  pose: GroundedPose,
  remaining: number,
) {
  enforceDiagnosticOnly(instruction, mode, challenge)
  return acceptInstruction(instruction, observe, pose, remaining)
}

/** Display conversion only: inference and preview share the same single
 * actual camera capture. No extra render or synthetic pixels. */
export function cameraPreviewPixels(bottomUp: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  if (bottomUp.length !== SENSOR_SIZE * SENSOR_SIZE * 4)
    throw Error('Invalid planar marker camera frame.')
  const topDown = new Uint8ClampedArray(bottomUp.length),
    stride = SENSOR_SIZE * 4
  for (let y = 0; y < SENSOR_SIZE; y++)
    topDown.set(bottomUp.subarray(y * stride, (y + 1) * stride), (SENSOR_SIZE - 1 - y) * stride)
  return topDown
}
