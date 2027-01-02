import { checkWorkbench } from './workbench.mjs'

await checkWorkbench({ robot: 'go2', bodies: 13, triangles: 398432, joints: 12, timeout: 90000 })
