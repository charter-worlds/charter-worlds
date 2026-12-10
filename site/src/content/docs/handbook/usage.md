---
title: Studio & Play Mode Guide
description: Aligning real-world 3DGS scans with SplatTransform, placing walkable 3D doorway portals, auditing towns, exporting standalone Web Players, managing hybrid anchors, and running Sidecar Play Mode.
sidebar:
  order: 2
---

## Authoring Towns, Rooms & Exits

The left **Town & Room Graph** pane manages towns, rooms, and directed/bidirectional exits. All controls, tabs, SVG graph nodes (`Enter`/`Space`), and dialogs (`Escape` dismissal) meet **WCAG 2.1 AA** standards (`14` automated `@axe-core/playwright` checks in CI).

## Normalizing Real-World 3DGS Scans (`SplatTransform` & `FLAG_ANTIALIASED`)

Real `.spz` and `.ply` files from different capture tools disagree on up-axis, scale, and floor elevation. In **RoomInspector → Anchors → Transform & Alignment**, Charter Worlds normalizes any scan non-destructively at 60 FPS without modifying your `.spz`/`.ply` bytes:

| Basis Preset | Creator Tools | Proper Rotation (`det = +1`) |
|---|---|---|
| `opengl-y-up` | `.SPZ` / Scaniverse / World Labs / Three.js | Identity (`I_3`) |
| `opencv-y-down` | `.PLY` / COLMAP / PostShot / Brush / Polycam | `180°` around X (`diag(1, -1, -1)`) |
| `z-up` | Blender / Nerfstudio / CloudCompare | `-90°` around X (`(x,y,z) → (x,z,-y)`) |

- **`[Auto-Center & Floor]`:** Filters low-alpha sky/stairwell floaters (`alpha >= 0.20`), centers X/Z on the 10th–90th percentile, snaps the central-60% 5th-percentile floor to `y = 0`, places `spawnPose` at eye height (`1.65 m`), and sizes `moveRadiusMeters` automatically.
- **Geometry Lock (`[x] Keep entry poses & portals locked to geometry`):** Adjusting `SplatTransform` after placing `entryPoses` or `portalAnchors` applies the rigid similarity delta `ΔM = M_new * M_old⁻¹` (deriving updated `yawDeg` from the rotated horizontal forward vector) so doorways stay pinned to their frames even across `180°` axis flips.
- **SPZ `FLAG_ANTIALIASED`:** Niantic `.spz` files flagged antialiased automatically apply Mip-Splatting 2D covariance alpha compensation in the WebGL2 vertex shader to eliminate fuzzy distant halos.

## In-World 3D Doorway Portals

Under **RoomInspector → Anchors → 3D Doorway Portals**:

- Click **`[Place Portal Ahead]`** to drop a doorway anchor in front of your current camera position (`[X, Y, Z]` fine-tune nudges, trigger radius `0.25–3.0 m`, and `Walk-through` toggle).
- Each room stores its own `portalAnchors[exitId]` independently, so bidirectional exits have distinct 3D coordinates in both rooms.
- Walking toward an armed portal (`PortalTriggerGuard`: `0.75 m` trigger, `1.20 m` re-arm deadband, `movedSinceEntry >= 0.15 m`, forward movement dot-product check) or clicking the projected `<button>` plaque triggers a smooth `140 ms` fade-out + `62°→58°` step-in FOV nudge (disabled under `prefers-reduced-motion`), swaps cached WebGL2 textures in `< 15 ms`, and fades back in (`180 ms`) with a soft `foley-synth` threshold step.
- Off-frustum or distant (`> 12 m`) plaques hide cleanly; the Always-Active HUD Exit Bar (`1–9` hotkeys) keeps every exit accessible at any camera angle.

## Town Audit, `.cwbundle.tgz` & Standalone Web Player Export

- **Town Audit:** Click **`Town Audit`** in the top bar to see baked 3DGS coverage, anchor staleness warnings, placed 3D doorway counts, and `NC — Non-Commercial` (`CC-BY-NC-SA-4.0`) vs. `Commercial OK` (`Apache-2.0`/`MIT`) asset licenses across every room.
- **Standalone Web Player (`dist/player/`):** Click **`Export .cwbundle`** → **`Export Web Player (.zip)`** (or run `charter-worlds export player <id> --out ./dist-player --zip ./itch.zip`) to produce a `19 KB` gzipped zero-React player with `index.html` at ZIP root (itch.io ready) and relative `./` paths (GitHub Pages subpath ready). Players enter via an iframe-focusing **`[ Enter <World Title> ]`** plaque (unlocking keyboard & WebAudio), walk with WASD/pointer/touch, and seamlessly view a **2D Anchor Vignette fallback** in unbaked rooms.
- **Commercial License Guard:** Both `.cwbundle.tgz` and static Web Player exports enforce identical `--commercial-only` (fail on NC assets / HTTP `409`) and `--strip-nc` (omit NC assets cleanly into `omittedAssets[]`) gates.

## 4-Tier Hybrid Anchors, Open-Source Workers & Play Mode

- **4-Tier Anchors:** `variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical`, compressed beneath `44,000` bytes via server-side `sharp`.
- **Open-Source Worker (`ws://127.0.0.1:8090`):** Probe via topbar **`Worker Probe`** (`GET /api/worker/probe`) without disturbing active CUDA state.
- **Play Mode (`@ai-rpg-engine/sidecar`):** Exports canonical `sha256:` split packs and runs allowlisted LSP stdio JSON-RPC turns alongside baked 3DGS or live streaming stages.
