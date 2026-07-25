import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
    globals: true,
    css: true,
    // VM workers avoid very slow child-process startup when the project lives
    // on a WSL-mounted OneDrive directory.
    pool: 'vmThreads',
    maxWorkers: 1,
    fileParallelism: false,
    server: {
      deps: {
        inline: [/react-router.*/],
      },
    },
  },
})
