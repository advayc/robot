import { readFileSync } from 'node:fs'
import { loadVisibilityGate } from '../src/embodiments/learned-g1/visibility-gate.ts'
import { runVisualScenario } from './g1-visual-scenario.mjs'

const gate = await loadVisibilityGate(
  readFileSync(new URL('../public/policies/visual-grounder/visibility-gate-v2.json', import.meta.url)),
)
await runVisualScenario(gate)
