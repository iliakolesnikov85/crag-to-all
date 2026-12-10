import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Tests that check log lines install their own sink. Keep the rest quiet.
    env: { LOG_LEVEL: 'error' },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 600_000,
  },
});
