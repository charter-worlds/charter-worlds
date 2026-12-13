---
title: Getting Started
description: Scaffold the 3-room MIT demo with charter-worlds init --demo, author Living Worlds items, quests, multi-state props & -18 LUFS voices, bake Apache-2.0 rooms, and export playable packs to Web, Godot 4, Unity 6, UE5, or glTF / Blender 5.3 in Charter Worlds v0.11.0.
sidebar:
  order: 1
---

## Prerequisites

- **Node.js `>= 22.0.0`** (tested on Node 22 Maintenance LTS and Node 24 Active LTS).
- **Optional Local Apache-2.0 Baking Toolchain:** Python `>= 3.10` with PyTorch + `facebook/map-anything-apache` (plus optional BSD-3 `pycolmap` for automatic 360° global bundle adjustment), `ArthurBrussee/brush v0.3.0`, and optional `ffmpeg` (verify anytime with `charter-worlds doctor --bake`; see [Local Apache-2.0 Room Baking](../local-baking/)).

## Instant 3-Room MIT Demo (`$0`, Zero Downloads)

Scaffold the upgraded `20.4k–21.8k` thin-surfel `.spz` v3 interactive demo (`Cloister Courtyard` 3DGS → `Chapel Nave` 3DGS → `Crypt Threshold` 2D anchor) and play it locally in seconds (or walk our live dual-360° `113k–128k` cropped baked showcase at [`/demo/`](../../demo/)):

```bash
npx charter-worlds init ./my-world --demo
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world
```

Or open it directly in the authoring Studio (`http://127.0.0.1:4310`):

```bash
npx charter-worlds --data-dir ./my-world
```

You can also export a static Web Player folder (GitHub Pages), root-`index.html` `.zip` (itch.io), or 1-click co-registered game engine pack straight from the initialized folder:

```bash
npx charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only
npx charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
npx charter-worlds export engine ./my-world --target gltf --zip ./gltf-pack.zip --commercial-only
```

## 60-Second Studio Walkthrough (`$0`)

1. Open `http://127.0.0.1:4310`, select **`Cloister Courtyard`** (or `Chapel Nave` in `chapel-threshold`), and walk with **`WASD` + mouse look** (`R` resets pose).
2. Under **RoomInspector → Anchors**, adjust **Transform & Alignment** (`[Auto-Center & Floor]`), place doorways under **3D Doorway Portals**, and place inspectable clues/keys under **3D Hotspots & Discovery Flags** (`setsFlag` / `requiresFlag` / `lockedMessage`).
3. Click **`Town Audit`** to run the joint monotone fixpoint soft-lock & license check across every room, then click **`Export .cwbundle`** → **`Export Web Player (.zip)`**.

## Build & Verify from Source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

To run the full `37`-audit headless Playwright + `@axe-core/playwright` E2E suite (Studio Items/Quests/Barter/Voices/PropStateMachine + COLMAP Pose Import + WalkGrid + Engine Export + subpath RPG Player with Bag/Quests/Props/Saves/Voices + sandboxed iframe fallback + 3-room `/charter-worlds/demo/` walkthrough):

```bash
./node_modules/.bin/playwright install chromium
npm run test:e2e
```
