---
title: Charter Worlds Handbook
description: Complete guide to authoring walkable neural rooms, baked 3DGS splat spaces, hybrid anchors, WebSocket workers, and Play Mode RPG exports with Charter Worlds v0.2.0.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town authoring studio built open-source world-model first (`seedleap/zing-0.5`, `acvlab/ABot-World-0-5-5B-Iris`, `60–120 FPS` WebGL2 baked `.spz`/`.ply` 3D Gaussian Splatting, plus an `Offline Stub` at `$0/s`), with an opt-in premium cloud lane (`genie-4` guarded by `SpendGuard`) and a Phase 2 `@ai-rpg-engine/sidecar` Play Mode bridge.

## What Charter Worlds Solves

Interactive video world models drift when revisiting locations and break character state when an NPC moves or falls. Charter Worlds solves both problems by anchoring and optionally pre-baking rooms cleanly on disk:

- **60–120 FPS Baked 3DGS Rooms (`.spz` / `.ply`, `$0/s`):** Zero-dependency browser+Node codec (`charter-worlds/splat-codec`) and `#version 300 es` WebGL2 EWA splat renderer walk `<= 96 MiB` `.ply` and Niantic `NGSP` `.spz` v1/v2/v3 clouds (`4.05M` Gaussians decimated to `262,144` splats in `~1.3 s`) with infinite `360°` revisit permanence and `Pin Frame (<= 44 KB)`.
- **<= 44 KB 16:9 JPEG Visual Anchors:** Server-side `sharp` encodes pinned or uploaded room anchors beneath the `44,000`-byte SCTP/live-seed envelope so every room transition starts from exact architecture.
- **4-Tier Hybrid Anchor Resolution:** Variant slots (`occ:brother-aldric|tod:dusk`), directional entry frames (`from:chapel-entrance`), `$0` unpopulated architectural base plates (preventing phantom NPC ghosts), and canonical room anchors resolve predictably before streaming.
- **One Unified Binary Stage Contract (`/api/stage`):** Switching between `Offline Stub ($0/s)`, `Open-Source Worker (ws://127.0.0.1:8090)`, and opt-in `Genie 4` uses the same `0x01` JPEG + `0x02` Int16 PCM + JSON control wire protocol.
- **Deterministic RPG Runtime Seam:** Export split `@ai-rpg-engine/content-schema` `4.5.0` packs with canonical `sha256:` `manifest.json` integrity hashes and walk rooms directly inside Play Mode via byte-exact LSP stdio JSON-RPC.

## Navigation Guide

- [Getting Started](getting-started/) — Install `charter-worlds`, verify Node.js prerequisites, and boot your first `$0.00` studio session.
- [Studio & Play Mode Guide](usage/) — Work with rooms, exits, Constraint-Charm art presets, baked 3DGS (`.spz` / `.ply`) rooms, 4-tier hybrid anchors, and live `@ai-rpg-engine/sidecar` turns.
- [CLI, Server & Protocol Reference](reference/) — CLI flags, HTTP endpoints (including `/splat`), WebSocket frames, and programmatic exports.
- [Architecture](architecture/) — Track A binary relay, Phase 3 WebGL2 EWA 3DGS codec/renderer, Track B open-weight SM120 FP8 & FlashWorld optimizations, and `SpendGuard`.
- [Security & Threat Model](security/) — Loopback enforcement, CSPRNG CSRF tokens, client/server isolation, and strict sidecar validation.
