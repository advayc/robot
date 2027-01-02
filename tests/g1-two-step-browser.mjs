import { checkSteps } from './g1-scripted-steps.mjs'

await checkSteps({ steps: 2, viewport: { width: 1000, height: 720 }, timeout: 260000 })
