import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    env: { PAYMENT_PROCESSING_DELAY_MS: '300' },
    // These tests talk to a real PostgreSQL, which may be a remote one.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
