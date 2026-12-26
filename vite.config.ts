// Only the isolated source-based film/brand/camera tools use this dev server.
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/',
  optimizeDeps: { exclude: ['@mujoco/mujoco', 'onnxruntime-web'] },
  server: { host: '127.0.0.1' },
})
