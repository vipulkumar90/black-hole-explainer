import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Served from https://vipulkumar90.github.io/black-hole-explainer/
  base: '/black-hole-explainer/',
  plugins: [react()],
})
