---
title: Studio & Play Mode Guide
description: Authoring rooms, multi-room baked 3DGS (.spz/.ply) continuity, directional entry poses, SPDX license badges, .cwbundle.tgz bundles, 4-tier hybrid anchors, and @ai-rpg-engine/sidecar Play Mode.
sidebar:
  order: 2
---

## Authoring Towns, Rooms, and Exits

The left **Town & Room Graph** pane lets you create towns, rooms, buildings, and directed room exits (`fromRoomId -> toRoomId` with compass labels and entry narration). All interactive nodes, tabs, and dialogs support full keyboard navigation (`Tab`, `Enter`/`Space` on SVG graph nodes, `Escape` to dismiss modals) and meet **WCAG 2.1 AA** contrast and landmark standards.

### Constraint-Charm Stylized Art Presets

Instead of brittle photorealism, Charter Worlds defaults to painterly Constraint-Charm presets tuned to stay visually coherent under world-model rollouts:

| Preset ID | Surface Feel | Default Assignment |
|---|---|---|
| `chiaroscuro-oil-impasto` | Heavy chiaroscuro palette & canvas grain | Dark fantasy / gothic / `Chapel Threshold` |
| `storybook-gouache` | Warm gouache brushwork & paper grain | Frontier towns & streets / `Harbor Crossing` |
| `tinted-ink-woodcut` | Carved ink linework & woodblock shading | Optional manual selection |
| `weathered-fresco` | Plaster mineral washes | Optional manual selection |
| `noir-charcoal-rain` | Rain-slick ink & cold highlights | Optional manual selection |

## Multi-Room Baked 3D Gaussian Splatting (`baked-splat-3d`, `.spz` / `.ply`)

For static, revisit-permanent 3D rooms at **`$0/s`**, attach a baked `.spz` or `.ply` Gaussian Splat cloud per room in **RoomInspector → Anchors**:

- **Upload or 1-Click Sample:** Upload binary/ASCII `.ply` or Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) files up to **`96 MiB`** / **`10M` Gaussians** (unified `O(N)` `256`-bin opacity decimation across both formats), or click **`Load Sample 3DGS (.ply)`** for the built-in synthetic gothic chapel nave.
- **Off-Main-Thread Decoding & 3-Room LRU Cache:** Splat files decode inside a dedicated module Web Worker (`splat-decode.worker.ts`) using Transferable typed arrays, keeping decoded room payloads in a bounded 3-room / `<= 36 MiB` CPU LRU cache with `requestIdleCallback` 1-neighbor background prefetch. Active GPU textures are strictly disposed on room cutover (`disposeGpuResources()`) and recover cleanly on `webglcontextlost`/`webglcontextrestored`.
- **Directional Doorway Continuity (`entryPoses`):** Moving from Room A into Room B automatically resolves `entryPoses[fromRoomId] ?? spawnPose`. Position your camera where the player should arrive from an incoming doorway and click **`[Capture Entry Pose]`** to persist that arrival pose.
- **Spawn Clamp & Staleness Detection:** Walk with **`WASD`** + mouse look (**`KeyR`** resets pose), tune **`Spawn Clamp Radius (m)`** (`0.5–15 m`, default `3.5 m`), and pin the current WebGL2 frame via **`[Pin Frame (<= 44 KB)]`**. Each splat tracks `sourceAnchorSha256` to warn if its base anchor changed.

## SPDX Asset License Provenance & `.cwbundle.tgz` Town Bundles

Every visual anchor and baked splat tracks SPDX license provenance (`license`, `commercialUseAllowed`, `attribution`) with backward-compatible defaults (`flashworld` / `lingbot-world-2` → `CC-BY-NC-SA-4.0` non-commercial; `zing-0.5` / `iris-5b` → `Apache-2.0` commercial OK):

- **Honest UI Badges:** Rooms clearly display **`NC — Non-Commercial`** vs. **`Commercial OK`** vs. **`Unspecified`** badges in the Inspector and Stage HUD so non-commercial research bakes never slip quietly into commercial builds.
- **Export & Import `.cwbundle.tgz`:** Export your entire town (project JSON, anchors, splats, and SHA-256 `bundle-manifest.json`) from the top bar **`Export .cwbundle`** modal or CLI. Enabling **Commercial-only** blocks export if any `CC-BY-NC-SA-4.0` asset is present, or pairs with **Strip NC assets** (`--strip-nc`) to omit non-commercial files and record them cleanly in `manifest.omittedAssets[]`.

## 4-Tier Hybrid Anchors

In **RoomInspector → Anchors**, every room supports layered `1280x720` `<= 44 KB` JPEG anchors checked in strict precedence by `resolveRoomAnchor()`:

1. **`variant-directional`** — `variantAnchors["from:<exit>@occ:<entities>|tod:<timeOfDay>"]`
2. **`variant-state`** — `variantAnchors["occ:<entities>|tod:<timeOfDay>"]`
3. **`entry-directional`** — `entryAnchors["from:<exit>"]`
4. **`architectural`** — Empty-room unpopulated fallback (`architecturalOnly: true`) activated automatically when `presentEntityIds.length === 0` so departed NPCs never reappear as phantom ghosts.
5. **`canonical`** — Room default anchor (`canonicalAnchor`).

## Open-Source Worker (`ws://127.0.0.1:8090`) & Play Mode (`@ai-rpg-engine/sidecar`)

- Click the topbar **`Worker Probe`** badge (`GET /api/worker/probe`) to inspect `worker.hello` capabilities without allocating CUDA tensors or interrupting an active stream.
- Click **`Play RPG`** in the stage toolbar to export a canonical `sha256:` split pack (`buildSignedPhase2Bundle()`), drive deterministic `@ai-rpg-engine/sidecar` turns over LSP stdio JSON-RPC (with allowlisted subprocess env and `2.0 s` cooldown-gated stage impulses), and walk rooms live alongside curated action chips and an `aria-live="polite"` Narration Log.
