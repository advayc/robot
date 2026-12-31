import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Metadata } from 'next'
import SiteHeader from '../site-header'
import Runtime from '../runtime'
import TrainingLab from './training-lab'
import { loadPinnedResearchEvidence } from './research-evidence'
import { loadRecoveryEvidence } from './recovery-evidence'
import type { Notebook } from '../../src/training-lab/config'

export const metadata: Metadata = {
  title: 'Robot training lab',
  description:
    'Configure bounded PPO experiments, inspect recorded validation, and export a Colab notebook.',
  alternates: { canonical: '/training' },
}
const read = (path: string) => JSON.parse(readFileSync(join(process.cwd(), path), 'utf8'))
const specs = [
  ['biped', 'Biped · 2-step control', 'biped-ppo-evaluation', 'biped-ppo'],
  ['biped4', 'Biped · 4-step control', 'biped-decimation4-evaluation', ''],
  ['quad', 'Quadruped · 6 servos', 'quad-ppo-evaluation', 'quad-ppo'],
  ['quad4', 'Quadruped · 4 servos', 'quad4-ppo-evaluation', 'quad4-ppo'],
  ['spot', 'Spot · 12 servos', 'spot-ppo-evaluation', 'spot-ppo'],
  ['multi', 'Quadruped · 7 skills', 'quad-multi-ppo-evaluation', 'quad-multi/quad-ppo'],
  ['t4', 'Quadruped · Tesla T4 pilot', 'quad-t4-ppo-evaluation', 'quad-t4/quad-ppo'],
]
export default function TrainingPage() {
  const runs = specs.map(([id, label, report, policy]) => ({
    id,
    label,
    raw: read('reports/locomotion/' + report + '.json'),
    policy: policy ? '/policies/locomotion/' + policy : undefined,
  }))
  const notebook = read('notebooks/Learned_locomotion.ipynb') as Notebook
  return (
    <>
      <Runtime page="about" />
      <SiteHeader page="training" />
      <TrainingLab
        runs={runs}
        notebook={notebook}
        research={loadPinnedResearchEvidence()}
        recovery={loadRecoveryEvidence()}
      />
    </>
  )
}
