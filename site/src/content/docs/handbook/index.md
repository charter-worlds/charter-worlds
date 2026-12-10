---
title: Charter Worlds Handbook
description: Complete guide to authoring walkable neural rooms, hybrid anchors, WebSocket workers, and Play Mode RPG exports with Charter Worlds.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town authoring studio built open-source world-model first (`seedleap/zing-0.5`, `acvlab/ABot-World-0-5-5B-Iris`, plus an `Offline Stub` at `$0/s`), with an opt-in premium cloud lane (`genie-4` guarded by `SpendGuard`) and a Phase 2 `@ai-rpg-engine/sidecar` Play Mode bridge.

## What Charter Worlds Solves

Interactive video world models drift when revisiting locations and break character state when an NPC moves or falls. Charter Worlds solves both problems by anchoring rooms cleanly on disk:

- **<= 44 KB 16:9 JPEG Visual Anchors:** Server-side `sharp` encodes pinned or uploaded room anchors beneath the `44,000`-byte SCTP/live-seed envelope so every room transition starts from exact architecture.
- **4-Tier Hybrid Anchor Resolution:** Variant slots (`occ:brother-aldric|tod:dusk`), directional entry frames (`from:chapel-entrance`), `$0` unpopulated architectural base plates (preventing phantom NPC ghosts), and canonical room anchors resolve predictably before streaming.
- **One Unified Binary Stage Contract (`/api/stage`):** Switching between `Offline Stub ($0/s)`, `Open-Source Worker (ws://127.0.0.1:8090)`, and opt-in `Genie 4` uses the same `0x01` JPEG + `0x02` Int16 PCM + JSON control wire protocol.
- **Deterministic RPG Runtime Seam:** Export split `@ai-rpg-engine/content-schema` `4.5.0` packs with canonical `sha256:` `manifest.json` integrity hashes and walk rooms directly inside Play Mode via byte-exact LSP stdio JSON-RPC.

## Navigation Guide

- [Getting Started](getting-started/) — Install `charter-worlds`, verify Node.js prerequisites, and boot your first `$0.00` studio session.
- [Studio & Play Mode Guide](usage/) — Work with rooms, exits, Constraint-Charm art presets, 4-tier hybrid anchors, and live `@ai-rpg-engine/sidecar` turns.
- [CLI, Server & Protocol Reference](reference/) — CLI flags, HTTP endpoints, WebSocket frames, and programmatic exports.
- [Architecture](architecture/) — Track A binary relay, Track B open-weight SM120 FP8 optimizations, and `SpendGuard` state machine.
- [Security & Threat Model](security/) — Loopback enforcement, CSPRNG CSRF tokens, client/server isolation, and strict sidecar validation.
