import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    proxy: {
      '/api.php': {
        target: 'http://localhost/GlamHub/mi-proyecto/public',
        changeOrigin: true,
        cookiePathRewrite: '/',
      },
    },
  },
})
