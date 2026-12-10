---
title: Charter Worlds Handbook
description: Complete guide to normalizing real-world 3DGS scans, placing walkable 3D doorway portals, publishing 19 KB standalone Web Players, and running open-source world models or Play Mode RPG exports in Charter Worlds v0.4.0.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town studio (`$0.00` offline default) built around one creator-to-player loop: import any `.spz`/`.ply` 3D Gaussian Splatting capture, align and connect rooms with walkable 3D doorway portals, and publish a zero-React `19 KB` standalone Web Player for local play, GitHub Pages, or itch.io — alongside open-source world-model streaming (`Zing-0.5`, `Iris-5B`) and `@ai-rpg-engine/sidecar` Play Mode.

## What Charter Worlds v0.4.0 Solves

- **Universal Real-World 3DGS Import (`SplatTransform` + `FLAG_ANTIALIASED`):** Normalize captures from Polycam, Scaniverse, PostShot, Brush, Nerfstudio, Blender, and FlashWorld non-destructively at 60 FPS with tool-labeled basis presets (`opengl-y-up`, `opencv-y-down`, `z-up`), separated `uModelScale` + `SO(3)` shader math, Niantic SPZ Mip-Splatting antialiasing, rigid `ΔM` co-transform locking placed doorways to geometry, and floater-resistant `[Auto-Center & Floor]`.
- **In-World 3D Doorway Portals & Multi-Room Continuity:** Project per-room `portalAnchors[exitId]` over `#version 300 es` WebGL2 splats through the shared zero-React `PortalOverlayController`, guarded by deterministic `PortalTriggerGuard` spatial hysteresis, smooth `140 ms / 180 ms` threshold transitions, a 3-room / `<= 36 MiB` CPU LRU cache, and directional `entryPoses[fromRoomId]`.
- **Zero-React Standalone Web Player (`play`, `export player`, itch.io `.zip`):** Publish any town into a `19.10 kB` gzipped static web folder (`base: './'`) or 1-click root-`index.html` itch.io `.zip` (write-only zero-dep PKZIP) with an iframe-focusing `[ Enter ]` boot plaque, touch look/walk, WebAudio Foley, and a 2D Anchor Vignette fallback for unbaked rooms — or run `charter-worlds play <bundle|project>` read-only on `127.0.0.1`.
- **Portable `.cwbundle.tgz` Bundles, SPDX Provenance & Town Audit:** Inspect bundles without extracting via `charter-worlds bundle inspect`, review per-room splat/staleness/NC license flags in Studio's **Town Audit** modal, and enforce `--commercial-only` / `--strip-nc` across both `.cwbundle.tgz` and static Web Player exports.
- **Verifiable Trust (OpenSSF Scorecard `8.1 / 10` · Best Practices `189%`):** Enforced across Node 22/24 CI and real headless Chromium (`14` WCAG 2.1 AA axe audits across Studio & non-root subpath static Player, `0` CSP/console errors, `6` `fast-check` fuzz suites, `93.5%/82.3%` coverage, reproducible builds, CycloneDX SBOM, and Sigstore attestations).

## Navigation Guide

- [Getting Started](getting-started/) — Install `charter-worlds`, walk and level the sample 3DGS chapel, place a 3D portal, and export a playable `.zip`.
- [Studio & Play Mode Guide](usage/) — `SplatTransform`, `[Auto-Center & Floor]`, 3D doorway portals, Town Audit, standalone Web Player export, 4-tier anchors, and `@ai-rpg-engine/sidecar` Play Mode.
- [CLI, Server & Protocol Reference](reference/) — Studio, `play`, `export player`, `bundle export|import|inspect` CLI flags, HTTP endpoints, and TypeScript exports.
- [Architecture](architecture/) — Separated `uModelScale` + `SO(3)` EWA math, shared `PortalOverlayController`, zero-React `dist/player`, write-only PKZIP, and Track B benchmarks.
- [Security & Trust Matrix](security/) — Runtime-sandbox controls, startup-preloaded Player allowlist, OpenSSF Scorecard `8.1` / `#17933` `189%` matrix, and attestation verification commands.
