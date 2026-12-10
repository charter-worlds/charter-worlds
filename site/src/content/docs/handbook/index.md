---
title: Charter Worlds Handbook
description: Complete guide to authoring walkable neural rooms, multi-room baked 3DGS splats, license-verified .cwbundle.tgz bundles, WebSocket workers, and Play Mode RPG exports in Charter Worlds v0.3.0.
sidebar:
  order: 0
---

**Charter Worlds** is a local-first walkable room & town authoring studio built open-source world-model first (`seedleap/zing-0.5`, `acvlab/ABot-World-0-5-5B-Iris`, multi-room `60–120 FPS` WebGL2 baked `.spz`/`.ply` 3D Gaussian Splatting, plus an `Offline Stub` at `$0/s`), with portable `.cwbundle.tgz` town bundles, an opt-in premium cloud lane (`genie-4` guarded by `SpendGuard`), and a Phase 2 `@ai-rpg-engine/sidecar` Play Mode bridge.

## What Charter Worlds Solves

Interactive video world models drift when revisiting locations and lose spatial continuity across doorways. Charter Worlds solves both problems locally on disk with verifiable security boundaries:

- **Multi-Room 60–120 FPS Baked 3DGS (`.spz` / `.ply`, `$0/s`):** Zero-dependency browser+Node codec (`charter-worlds/splat-codec`) with unified `O(N)` `256`-bin opacity decimation (`4.05M` Gaussians → `262,144` splats), module Web Worker decoding (`splat-decode.worker.ts`), a 3-room / `<= 36 MiB` CPU LRU cache, 1-neighbor idle prefetch, strict 1-active-room WebGL2 GPU lifecycle, and directional `entryPoses[fromRoomId]` handoffs.
- **Portable `.cwbundle.tgz` Bundles & SPDX License Provenance:** Deterministic POSIX `ustar` + `node:zlib` town bundles inspectable with standard `tar -tzf`, carrying per-file SHA-256 digests and SPDX asset provenance (`CC-BY-NC-SA-4.0` vs. `Apache-2.0`/`MIT`) with `--commercial-only` and `--strip-nc` enforcement.
- **<= 44 KB 16:9 JPEG Visual Anchors & 4-Tier Resolution:** Variant slots (`occ:brother-aldric|tod:dusk`), directional entry frames (`from:chapel-entrance`), `$0` unpopulated architectural base plates, and canonical anchors resolve deterministically beneath the `44,000`-byte envelope.
- **One Unified Binary Stage Contract (`/api/stage`):** Switching between `Offline Stub ($0/s)`, `Open-Source Worker (ws://127.0.0.1:8090)`, and opt-in `Genie 4` uses one binary protocol (`0x01` JPEG + `0x02` PCM + JSON control plane).
- **Verifiable Supply Chain & Accessibility:** Verified in CI across Node 22/24 and real headless Chromium (`0` CSP violations, `0` WCAG 2.1 AA axe violations, `fast-check` fuzzing, `90/80` V8 coverage, cross-platform reproducible builds, CycloneDX SBOM, and Sigstore provenance).

## Navigation Guide

- [Getting Started](getting-started/) — Install `charter-worlds`, walk the sample 3DGS chapel room, and verify release attestations.
- [Studio & Play Mode Guide](usage/) — Multi-room 3DGS continuity, directional `[Capture Entry Pose]`, license badges, `.cwbundle.tgz` export/import, 4-tier anchors, and `@ai-rpg-engine/sidecar` Play Mode.
- [CLI, Server & Protocol Reference](reference/) — Server & `bundle export|import` CLI flags, HTTP endpoints, WebSocket frames, and programmatic exports.
- [Architecture](architecture/) — Web Worker + LRU multi-room 3DGS lifecycle, `.cwbundle.tgz` archive format, Track B SM120 FP8 & FlashWorld benchmarks, and `SpendGuard`.
- [Security & Threat Model](security/) — Runtime-sandbox controls, Trust & Verification Matrix, honest OpenSSF Gold maturity status, and attestation verification commands.
