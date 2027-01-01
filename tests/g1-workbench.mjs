import { checkWorkbench } from './workbench.mjs'

await checkWorkbench({ robot: 'g1', bodies: 30, triangles: 393270, joints: 29, timeout: 150000 })
