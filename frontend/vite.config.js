import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const appRoot = fileURLToPath(new URL('.', import.meta.url))
const buildOutput = fileURLToPath(new URL('../dist', import.meta.url))

export default defineConfig({
  root: appRoot,
  base: './',
  plugins: [react()],
  build: {
    outDir: buildOutput,
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api.php': {
        target: 'http://localhost/GlamHub/frontend/public',
        changeOrigin: true,
        cookiePathRewrite: '/',
      },
    },
  },
})
