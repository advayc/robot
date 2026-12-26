import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['@mujoco/mujoco', 'onnxruntime-web'] },
  worker: { format: 'es' },
  build: {
    rolldownOptions: { input: ['index.html', 'about.html', 'learn.html', 'embodiments.html'] },
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
  },
  server: { host: '127.0.0.1' },
})
