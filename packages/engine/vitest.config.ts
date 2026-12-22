import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/fuzz/report.ts'],
    // Fuzz shards are CPU-bound, so leave cores free for everything else.
    maxWorkers: 6,
    minWorkers: 6,
  },
});
