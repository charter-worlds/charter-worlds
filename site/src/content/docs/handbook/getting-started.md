---
title: Getting Started
description: Install Charter Worlds v0.4.0, normalize a 3DGS room, place a walkable 3D doorway portal, and export a standalone Web Player for local play, GitHub Pages, or itch.io.
sidebar:
  order: 1
---

## Prerequisites

- **Node.js `>= 22.0.0`** (tested on Node 22 Maintenance LTS and Node 24 Active LTS).
- **Optional Python `>= 3.11`** with CUDA/PyTorch when running the local RTX 5090 / Colab loopback GPU worker (`bench/colab/ws_worker.py`).

## Install & Launch Studio

```bash
npx charter-worlds --data-dir ./my-worlds
```

Or install globally:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Open `http://127.0.0.1:4310` in your browser. On first boot, Charter Worlds seeds `chapel-threshold` (`chiaroscuro-oil-impasto`) and `harbor-crossing` (`storybook-gouache`).

## 60-Second End-to-End Walkthrough (`$0`)

1. Select **`Chapel Nave`** in `chapel-threshold`, open **RoomInspector → Anchors**, and click **`Load Sample 3DGS (.ply)`**.
2. Switch the stage to **`Baked 3DGS (60fps)`**, try **`[Auto-Center & Floor]`** or adjust the basis preset in **Transform & Alignment**, and walk with **`WASD` + mouse look** (`R` resets pose).
3. Under **3D Doorway Portals**, click **`[Place Portal Ahead]`** for an outgoing exit and click the projected doorway plaque on the canvas to step smoothly into the next room.
4. Click **`Town Audit`** to inspect room staleness and commercial licenses, then click **`Export .cwbundle`** → **`Export Web Player (.zip)`** (or run from CLI):

```bash
# Play any town or .cwbundle.tgz locally in zero-chrome read-only Player Mode
charter-worlds play chapel-threshold --data-dir ./my-worlds
charter-worlds play ./chapel-threshold.cwbundle.tgz

# Export a static web folder (GitHub Pages) + root-index.html .zip (itch.io)
charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc
```

## Build & Verify from Source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

To run the full `14`-audit headless Chromium + `@axe-core/playwright` E2E suite (Studio + non-root subpath static Player):

```bash
./node_modules/.bin/playwright install chromium
npm run test:e2e
```
