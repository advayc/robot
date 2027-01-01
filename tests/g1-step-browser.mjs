import { checkSteps } from './g1-scripted-steps.mjs'

await checkSteps({ steps: 1, viewport: { width: 1024, height: 768 }, timeout: 180000 })
