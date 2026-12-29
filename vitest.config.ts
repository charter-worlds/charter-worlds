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
        'src/player/rpg-engine.ts',
        'src/player/save-slot-manager.ts',
        'src/player/dialogue-drawer.ts',
        'src/player/voice-stem-player.ts',
        'src/client/splat-worker-cache.ts',
        'src/client/foley-synth.ts',
        'src/client/stage-client.ts',
        'src/client/audit-navigation.ts',
        'src/client/portal-overlay.ts',
        'src/client/splat-renderer.ts',
        'src/client/standee-pass.ts',
      ],
      exclude: ['**/*.d.ts'],
      thresholds: {
        'src/{shared,server,adapters}/**/*.ts': {
          statements: 90,
          lines: 90,
          functions: 90,
          branches: 80,
        },
        'src/{player,client}/**/*.ts': {
          statements: 71,
          lines: 73,
          functions: 65,
          branches: 59,
        },
      },
    },
  },
});
