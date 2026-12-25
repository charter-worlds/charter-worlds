import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  root: resolve(__dirname, 'src/client'),
  publicDir: false,
  build: {
    outDir: resolve(__dirname, 'dist/client'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (normalized.includes('/node_modules/zod/')) {
            return 'zod-vendor';
          }
          if (
            normalized.includes('/node_modules/@ai-rpg-engine/') ||
            normalized.includes('/src/shared/town-audit.') ||
            normalized.includes('/src/shared/rpg-') ||
            normalized.includes('/src/shared/snapshot-codec.') ||
            normalized.includes('/src/shared/player-state.')
          ) {
            return 'rpg-runtime';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4310',
        changeOrigin: false,
        ws: true,
      },
    },
  },
});
