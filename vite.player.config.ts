// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// vite.player.config.ts
// Zero-React standalone Web Player build (dist/player/) with relative ./ asset paths for GitHub Pages & itch.io.

import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [],
  root: resolve(__dirname, 'src/player'),
  base: './',
  publicDir: false,
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    outDir: resolve(__dirname, 'dist/player'),
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: false,
  },
});
