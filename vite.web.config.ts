import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// โหมด Web: build renderer เดียวกัน แล้วให้ Fastify เสิร์ฟ (หรือ proxy /api ตอน dev)
export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  build: { outDir: '../../dist-web', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
})
