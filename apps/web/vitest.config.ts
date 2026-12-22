import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Screen tests (test/*.test.tsx): the real views in a simulated browser with
// a fake API. The scripts/*.test.mts run apart, with plain Node.
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['test/**/*.test.tsx'],
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    testTimeout: 15_000,
  },
})
