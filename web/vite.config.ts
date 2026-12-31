import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
const proxy = {
  '/ws': { target: 'ws://127.0.0.1:8767', ws: true },
  '/api': 'http://127.0.0.1:8767',
  '/health': 'http://127.0.0.1:8767',
}
export default defineConfig({
  plugins: [vue()],
  optimizeDeps: { exclude: ['@met4citizen/talkinghead'] },
  build: { assetsInlineLimit: 0 },
  server: { host: '127.0.0.1', port: 5177, strictPort: true, proxy },
  preview: { host: '127.0.0.1', port: 4177, strictPort: true, proxy },
})
