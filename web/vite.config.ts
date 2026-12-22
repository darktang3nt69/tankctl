/// <reference types="vitest/config" />
import fs from 'node:fs'
import path from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

const hub = process.env.HUB_URL ?? 'http://127.0.0.1:8080'
/** A .br copy beside each built script and style; the hub hands it to browsers that take it. */
const brotli: Plugin = {
  name: 'brotli', apply: 'build',
  writeBundle({ dir }, files) { for (const f of Object.keys(files)) if (/\.(js|css)$/.test(f)) fs.writeFileSync(path.join(dir!, f + '.br'), brotliCompressSync(fs.readFileSync(path.join(dir!, f)))) },
}
export default defineConfig({
  plugins: [react(), tailwindcss(), brotli],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: { proxy: { '/api': hub, '/healthz': hub, '/ws': { target: hub.replace('http', 'ws'), ws: true } } },
  test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'], globals: true },
})
