---
title: Getting Started
description: Install Charter Worlds v0.3.0, walk the sample 3DGS chapel room, export a .cwbundle.tgz town bundle, and verify release signatures.
sidebar:
  order: 1
---

## Prerequisites

- **Node.js `>= 22.0.0`** (tested on Node 22 Maintenance LTS and Node 24 Active LTS).
- **Optional Python `>= 3.11`** with CUDA/PyTorch when running the local RTX 5090 / Colab loopback GPU worker (`bench/colab/ws_worker.py`).

## Install & Run the CLI

Run directly with `npx`, or install globally:

```bash
npx charter-worlds --data-dir ./my-worlds
```

Or install from npm:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Open `http://127.0.0.1:4310` in your browser. On first boot, Charter Worlds seeds two public fixtures into `./my-worlds`:

1. **`chapel-threshold`** (5 rooms, defaulted to the **`chiaroscuro-oil-impasto`** preset on `Canvas` grain).
2. **`harbor-crossing`** (frontier town rooms, defaulted to **`storybook-gouache`** on `Paper` grain).

## Instant `$0` 60 FPS Baked 3DGS Walkthrough & Bundle Export

You can test off-main-thread Web Worker decoding, WebGL2 EWA splatting, and portable `.cwbundle.tgz` export immediately with zero GPU setup:

1. Select **`Chapel Nave`** in `chapel-threshold`.
2. Open **RoomInspector → Anchors** and click **`Load Sample 3DGS (.ply)`** (`spike/fixtures/chapel-nave-sample.ply`).
3. Switch the stage mode to **`Baked 3DGS (60fps)`** and walk with **`WASD` + pointer drag / click** (`R` resets to spawn).
4. Click **`[Capture Entry Pose]`** to store a directional doorway arrival pose, or click **`Export .cwbundle`** in the top bar to download a SHA-256 verified `.cwbundle.tgz` archive inspectable with standard `tar -tzf`.

## Build & Verify from Source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
npm start
```

To run the real headless Chromium + `@axe-core/playwright` WCAG 2.1 AA smoke test locally:

```bash
./node_modules/.bin/playwright install chromium
npm run test:e2e
```

## Verifying Offline Loopback Workers (`$0`)

```bash
python bench/colab/run_eval.py --mode local-cpu --max-cells 4
```
