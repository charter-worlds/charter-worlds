import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      include: [
        'src/shared/**/*.ts',
        'src/server/**/*.ts',
        'src/adapters/**/*.ts',
        'src/player/town-map.ts',
        'src/client/splat-worker-cache.ts',
        'src/client/foley-synth.ts',
        'src/client/stage-client.ts',
      ],
      exclude: ['**/*.d.ts'],
      thresholds: {
        statements: 90,
        lines: 90,
        functions: 90,
        branches: 80,
      },
    },
  },
});
