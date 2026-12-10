---
title: Charter Worlds Handbook
description: Complete guide to normalizing real-world 3DGS scans, placing walkable 3D doorways and inspectable hotspots with fixpoint Town Audit, publishing 23.8 KB standalone Web Players, and running open-source world models in Charter Worlds v0.5.0.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town studio (`$0.00` offline default) built around one creator-to-player loop: import any `.spz`/`.ply` 3D Gaussian Splatting capture, align and connect rooms with walkable 3D doorway portals and inspectable hotspots verified by a monotone fixpoint **Town Audit**, and publish a zero-React `23.8 kB` gzipped standalone Web Player — or try the **[Live 3-Room Interactive Demo](../demo/)** straight in your browser.

## What Charter Worlds v0.5.0 Solves

- **Universal Real-World 3DGS Import (`SplatTransform` + `FLAG_ANTIALIASED`):** Normalize captures from Polycam, Scaniverse, PostShot, Brush, Nerfstudio, Blender, and FlashWorld non-destructively at 60 FPS with tool-labeled basis presets (`opengl-y-up`, `opencv-y-down`, `z-up`), separated `uModelScale` + `SO(3)` shader math, Niantic SPZ Mip-Splatting antialiasing, rigid `ΔM` co-transform locking placed doorways and hotspots to geometry, and floater-resistant `[Auto-Center & Floor]`.
- **3D Doorway Portals, Hotspots, Flags & Fixpoint Town Audit:** Place per-room `portalAnchors[exitId]` and `hotspotAnchors[interactableId]` over `#version 300 es` WebGL2 splats (`PortalOverlayController` + `PortalTriggerGuard` with locked-door `1.20 m` deadband and reticle tie-breaking), wire `setsFlag` / `requiresFlag` / `lockedMessage` progression, and statically catch unreachable rooms, missing flag producers, or circular soft-locks via `auditTownReachability()` in Studio and `bundle inspect`.
- **Immersive `23.8 kB` Standalone Web Player & `init --demo`:** Publish any town into a `23.8 kB` gzipped static folder (`base: './'`) or root-`index.html` itch.io `.zip` (write-only PKZIP) with XSS-safe Lore Cards, `Clues X/Y` counter, fog-of-war SVG Town Map (`M`), opt-in `[FPS Look (L)]` pointer-lock + center reticle `[E]`, `64k`/`262k`/`524k` Quality presets, allowlisted `#room=<id>` deep-links, room acoustic Foley profiles, in-memory `[Reset]`, and 2D anchor fallback — or scaffold the 3-room MIT demo locally with `charter-worlds init ./my-world --demo`.
- **Portable `.cwbundle.tgz` Bundles & SPDX Provenance:** Inspect bundles without extracting via `charter-worlds bundle inspect`, review per-room splat/staleness/reachability/NC license status in Studio's **Town Audit** modal, and enforce `--commercial-only` / `--strip-nc` across both `.cwbundle.tgz` and static Web Player exports.
- **Verifiable Trust (OpenSSF Scorecard `8.2 / 10` · Best Practices `191%` · `0` CodeQL Alerts):** Enforced across Node 22/24 CI and real headless Chromium (`18` WCAG 2.1 AA axe audits across Studio, subpath Player, and the 3-room `/demo/` walkthrough, `0` CSP/console errors, `7` `fast-check` fuzz suites, `94.3%/83.7%` coverage, reproducible builds, CycloneDX SBOM, Sigstore attestations, and GitHub Immutable Releases).

## Navigation Guide

- [Getting Started](getting-started/) — Scaffold the 3-room MIT demo with `charter-worlds init ./my-world --demo`, play locally, author in Studio, and export a playable `.zip`.
- [Studio & Play Mode Guide](usage/) — `SplatTransform`, 3D doorway portals, 3D hotspot/flag authoring, fixpoint Town Audit, standalone Web Player controls (SVG Map, FPS Look, Quality, `#room=`), 4-tier anchors, and `@ai-rpg-engine/sidecar` Play Mode.
- [CLI, Server & Protocol Reference](reference/) — Studio, `init`, `play`, `export player`, `bundle export|import|inspect` CLI flags, HTTP endpoints, and TypeScript exports.
- [Architecture](architecture/) — Separated `uModelScale` + `SO(3)` EWA math, joint monotone fixpoint auditing, isolated `demo-splats.ts`, zero-React `dist/player`, write-only PKZIP, and Track B benchmarks.
- [Security & Trust Matrix](security/) — Runtime-sandbox controls, `0` open CodeQL alerts (`js/polynomial-redos` + `js/stack-trace-exposure` closed), OpenSSF Scorecard `8.2` / `#17933` `191%` matrix, and attestation verification commands.
