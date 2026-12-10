---
title: Charter Worlds Handbook
description: Complete guide to normalizing real-world 3DGS scans, extracting 10 cm walkable collision and shader depth fog, publishing 26.0 KB standalone Web Players, and exporting co-registered packs for Godot 4, Unity 6, UE5, and glTF in Charter Worlds v0.6.0.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town studio (`$0.00` offline default) built around one creator-to-engine loop: import any `.spz`/`.ply` 3D Gaussian Splatting capture, align and grade it at 60 FPS with depth fog & AABB crop, extract ceiling-immune 10 cm walkable collision (`WalkGrid` + binary glTF 2.0 `room.collision.glb`), publish a zero-React `26.0 kB` standalone Web Player, or export 1-click packs for **Godot 4, Unity 6, Unreal Engine 5, and glTF 2.0 (`KHR_gaussian_splatting`)**. Try the **[Live 3-Room Interactive Demo](../demo/)** straight in your browser.

## What Charter Worlds v0.6.0 Solves

- **Walkable Geometry (`WalkGrid` + `room.collision.glb`):** Extract ceiling-immune 10 cm 2.5D walkable heightfields from arbitrary 3DGS clouds with Studio 2D blocker/bridge overrides, smooth sliding-capsule wall containment and step climbing in the Web Player, and deterministic binary glTF 2.0 `room.collision.glb` meshes (`CW_Floor_Nav`, inward `CW_Wall_Collider`, embedded `CW_Spawn` / `CW_Entry_*` / `CW_Portal_*` / `CW_Hotspot_*` nodes).
- **1-Click Multi-Engine Export (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Destructive SH0-honest normalization baker emitting canonical `.spz` v3 (`RUB` m), Inria/COLMAP `.ply` (`RDF` m via `C = diag(1, -1, -1)`), and ratified Khronos `KHR_gaussian_splatting` `.splat.glb` (`extensionsUsed` only, `(x, y, z, w)` `ROTATION`, `COLOR_0` fallback) via `charter-worlds export engine --target <godot|unity|ue5|gltf>` and Studio's read-only `/export/engine.zip` route.
- **Shader Depth Fog, Grading, AABB Crop & Scan Normalization:** Non-destructive `opengl-y-up` / `opencv-y-down` / `z-up` presets, Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting alpha compensation, premultiplied-alpha-safe exposure, RGB tint, exponential depth fog, world-space AABB floater crop, rigid `ΔM` portal/hotspot co-transforms, and `[Auto-Center & Floor]`.
- **Immersive `26.0 kB` Standalone Web Player & `init --demo`:** Publish any town to GitHub Pages or an itch.io `.zip` (write-only PKZIP) with `WalkGrid` containment, room depth fog, XSS-safe Lore Cards, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`), opt-in FPS Pointer-Lock (`L`) + reticle `[E]`, quality presets, allowlisted `#room=<id>` deep-links, acoustic room Foley, and 2D anchor fallback.
- **Verifiable Trust (OpenSSF Scorecard `8.2 / 10` · Best Practices `191%` · `0` CodeQL Alerts):** Enforced across Node 22/24 CI and real headless Chromium (`21` WCAG 2.1 AA axe audits across Studio, `WalkGrid`, Atmosphere, Engine Export, subpath Player, and the 3-room `/demo/` walkthrough, `0` CSP/console errors, `8` `fast-check` fuzz suites, `94.4%/83.7%` coverage, reproducible builds, CycloneDX SBOM, Sigstore attestations, and Immutable Releases).

## Navigation Guide

- [Getting Started](getting-started/) — Scaffold the 3-room MIT demo with `charter-worlds init ./my-world --demo`, play locally, author in Studio, and export to Web or game engines.
- [Studio & Play Mode Guide](usage/) — `SplatTransform`, Atmosphere & Grading, AABB Crop Box, 2D `WalkGridPanel`, 3D doorway portals, 3D hotspot/flag authoring, fixpoint Town Audit, standalone Web Player controls, and `@ai-rpg-engine/sidecar` Play Mode.
- [Multi-Engine Export Guide](engine-exports/) — 1-click drop-in workflows for **Godot 4**, **Unity 6**, **Unreal Engine 5**, and **glTF 2.0 / Blender 5.3** (`KHR_gaussian_splatting` + co-registered `room.collision.glb`).
- [CLI, Server & Protocol Reference](reference/) — Studio, `init`, `play`, `export player`, `export engine`, `bundle export|import|inspect` CLI flags, HTTP endpoints, and TypeScript exports.
- [Architecture](architecture/) — Separated `uModelScale` + `SO(3)` EWA math, premultiplied-alpha fog/grading shader, 10 cm `WalkGrid` + binary glTF 2.0 writers, SH0-honest normalization baker, and Track B benchmarks.
- [Security & Trust Matrix](security/) — Runtime-sandbox controls, enum-allowlisted RAM-streamed `/export/engine.zip`, `0` open CodeQL alerts, OpenSSF Scorecard `8.2` / `#17933` `191%` matrix, and attestation verification commands.
