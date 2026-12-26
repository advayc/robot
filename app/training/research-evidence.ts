import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import catalog from '../../src/training-lab/research-catalog.json'
import { loadResearchLedger } from '../../src/training-lab/research'
import { frozenResearchReportPath } from '../../src/training-lab/research-paths'

/** Static Next build reads exact unmodified source evidence. No report is fetched at runtime. */
export function loadPinnedResearchEvidence() {
  return loadResearchLedger(
    catalog,
    (path) => readFileSync(join(process.cwd(), frozenResearchReportPath(path))),
    (bytes) => createHash('sha256').update(bytes).digest('hex'),
  )
}
