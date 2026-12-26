import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['src/**/*.spec.ts'] } },
      {
        test: {
          name: 'e2e',
          include: ['test/**/*.e2e-spec.ts'],
          globalSetup: './test/containers.ts',
          testTimeout: 20_000,
          hookTimeout: 60_000,
          // Files share one database and one broker.
          fileParallelism: false,
        },
      },
    ],
  },
});
