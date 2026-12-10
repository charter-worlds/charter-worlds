---
title: Getting Started
description: Install Charter Worlds v0.2.0, configure local data storage, walk the sample 3DGS chapel room, and start authoring on 127.0.0.1:4310.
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

## Instant `$0` 60 FPS Baked 3DGS Walkthrough

You can test real-time 3D Gaussian Splatting immediately without a GPU worker:

1. Select **`Chapel Nave`** in `chapel-threshold`.
2. Open **RoomInspector -> Anchors** and click **`Load Sample 3DGS (.ply)`** (`spike/fixtures/chapel-nave-sample.ply`).
3. Switch the stage mode to **`Baked 3DGS (60fps)`** and walk with **`WASD` + pointer drag / click** (`R` resets to spawn).

## Build from Source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
```

`npm run verify` runs server + client TypeScript checks (`npm run typecheck`), builds both `dist/client` (Vite) and `dist/server` (`tsc -p tsconfig.build.json`), executes the full Vitest suite, and smokes `node dist/server/cli.js --help`.

## Verifying Offline Loopback Workers ($0)

Even without a GPU or `@ai-rpg-engine/cli` installed, you can verify the full Python evaluation harness and Open-Source Worker wire handshake locally:

```bash
python bench/colab/run_eval.py --mode local-cpu --max-cells 4
```
