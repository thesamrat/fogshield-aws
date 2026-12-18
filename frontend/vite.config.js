import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // The 3D map (MapLibre, ~300 kB gzipped) is lazy-loaded in its own chunk, so it doesn't
  // slow the first screen.
  build: { chunkSizeWarningLimit: 1200 },
})
