---
title: Charter Worlds Handbook
description: Complete guide to local Apache-2.0 3DGS room baking, 256 MiB streaming .ply compaction, capture-aware 10 cm walkable collision, the 27 kB standalone Web Player, and playable packs for Godot 4, Unity 6, UE5, and glTF in Charter Worlds v0.7.0.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town studio (`$0.00` offline default) built around one capture-to-engine loop: bake commercial-safe Apache-2.0 3D Gaussian Splatting rooms locally from handheld video or photos (`facebook/map-anything-apache` + `Brush v0.3.0`), stream-compact raw `.ply` scans up to `256 MiB` (`14x` smaller SH0 `.spz` v3), import COLMAP poses for capture-aware 10 cm walkable collision (`WalkGrid` + `room.collision.glb`), publish a zero-React `27.0 kB` standalone Web Player with mobile touch, or export playable trigger-wired packs for **Godot 4, Unity 6, Unreal Engine 5, and glTF 2.0 (`KHR_gaussian_splatting`)**. Try the **[Live 3-Room Interactive Demo](../demo/)** straight in your browser.

## What Charter Worlds v0.7.0 Solves

- **Local Apache-2.0 Room Baking & COLMAP Pose-Health Gate:** Run CLI-only `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>`, and `charter-worlds bake <framesDir|clip.mp4> --room <id>` to reconstruct commercial-safe SH0 rooms in under 60 seconds with automatic `OPPOSITE_VIEW_COLLAPSE` gating, stripped child environments, and zero Studio HTTP execution surface.
- **256 MiB Streaming `.ply` Compaction & Capture-Aware `WalkGrid`:** Progressive-slab streaming ingest strips `f_rest_*` on the fly into canonical RUB `.spz` v3 (`~14x` smaller), while COLMAP binary/text or `capture.json` pose import derives `captureEnvelope` metadata, oriented front-hemisphere frustum-fan `WalkGrid` bounds, `0.55 m` spawn clearance discs, Studio soft yaw cone lock, and mobile `44x44` px touch controls.
- **Playable Multi-Engine Runtime Glue (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Destructive SH0-honest normalization baker emitting `.spz` v3 (`RUB` m), COLMAP `.ply` (`RDF` m), and ratified `KHR_gaussian_splatting` `.splat.glb` paired with co-registered `room.collision.glb`, `world.cw.json`, and zero-plugin-dependency runtime triggers (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, and UE5 `PlayerStart` + tagged `TriggerBox` spawner).
- **Immersive `27.0 kB` Standalone Web Player & `init --demo`:** Publish any town to GitHub Pages or an itch.io `.zip` (write-only PKZIP) with `WalkGrid` containment, shader depth fog & grading, AABB crop, XSS-safe Lore Cards, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`), opt-in FPS Pointer-Lock (`L`), mobile touch pad, quality presets, allowlisted `#room=<id>` deep-links, acoustic room Foley, and 2D anchor fallback.
- **Verifiable Trust (OpenSSF Scorecard `8.2 / 10` · Best Practices `191%` · `0` CodeQL Alerts):** Enforced across Node 22/24 CI and real headless Chromium (`23` WCAG 2.1 AA axe audits across Studio, COLMAP Pose Import, `WalkGrid`, Atmosphere, Engine Export, subpath Player, and the 3-room `/demo/` walkthrough, `0` CSP/console errors, `9` `fast-check` fuzz suites, `92.6%` stmts / `81.5%` branches coverage, reproducible builds, CycloneDX SBOM, Sigstore attestations, and Immutable Releases).

## Navigation Guide

- [Getting Started](getting-started/) — Scaffold the 3-room MIT demo with `charter-worlds init ./my-world --demo`, play locally, author in Studio, and export to Web or game engines.
- [Studio & Play Mode Guide](usage/) — Streaming `.ply` ingest, `SplatTransform`, COLMAP Pose Import & `captureEnvelope`, Atmosphere & Grading, AABB Crop Box, frustum-fan `WalkGridPanel`, 3D portals/hotspots, fixpoint Town Audit, mobile touch Player, and `@ai-rpg-engine/sidecar` Play Mode.
- [Local Apache-2.0 Room Baking](local-baking/) — Sub-60 s commercial-safe baking with `facebook/map-anything-apache` + `Brush v0.3.0`, `doctor --bake`, `inspect colmap`, capture trajectory guidance, and `14x` SH0 `.spz` v3 compaction.
- [Multi-Engine Export Guide](engine-exports/) — Playable drop-in workflows and runtime trigger glue for **Godot 4**, **Unity 6**, **Unreal Engine 5**, and **glTF 2.0 / Blender 5.3** (`KHR_gaussian_splatting` + co-registered `room.collision.glb`).
- [CLI, Server & Protocol Reference](reference/) — Studio, `init`, `play`, `inspect colmap`, `doctor --bake`, `bake`, `export player`, `export engine`, and `bundle export|import|inspect` CLI flags, HTTP endpoints, and TypeScript exports.
- [Architecture](architecture/) — Progressive-slab streaming `.ply` ingest, COLMAP pose health & `captureEnvelope`, separated `uModelScale` + `SO(3)` EWA math, premultiplied-alpha fog/grading shader, 10 cm `WalkGrid` + binary glTF 2.0 writers, and Track B benchmarks.
- [Security & Trust Matrix](security/) — Runtime-sandbox controls, CLI-only `bake-runner.ts` isolation, streaming `.ply` DoS caps, stripped child env, `0` open CodeQL alerts, OpenSSF Scorecard `8.2` / `#17933` `191%` matrix, and attestation verification commands.
