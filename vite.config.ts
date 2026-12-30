import { defineConfig } from 'vitest/config';

export default defineConfig({
  // relative base: works under any path
  base: './',
  // three.js alone is ~500 kB minified
  build: { chunkSizeWarningLimit: 800 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 15_000,
    coverage: { provider: 'v8', include: ['src/**/*.{ts,tsx}'], exclude: ['src/**/*.test.ts'], reporter: ['text-summary', 'html'] },
  },
});
