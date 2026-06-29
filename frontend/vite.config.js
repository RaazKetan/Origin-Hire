import { defineConfig } from 'vite'

// Static design SPA (Origin Hire). Vite just serves index.html + /public assets
// and proxies /api to the FastAPI backend in dev.
export default defineConfig({
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8001', changeOrigin: true },
    },
  },
})
