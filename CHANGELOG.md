# Changelog

All notable changes to **Charter Worlds** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-09

### Added
- **Phase 2 `@ai-rpg-engine/sidecar` (`v3.12.0`) Live Play Mode:** Byte-exact LSP `Content-Length` stdio JSON-RPC bridge (`src/server/sidecar-bridge.ts`), load-gate-valid `@ai-rpg-engine/content-schema` `4.5.0` split exporter with canonical `sha256:` `manifest.json` (`src/server/phase2-manifest.ts`), strict 5-key `submitAction` allowlist, curated action chips, and `503 SIDECAR_NOT_FOUND` fallback.
- **4-Tier Hybrid Anchors (`src/shared/anchor-resolver.ts`):** `variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical` anchor precedence plus variant slot management in `RoomInspector`.
- **Non-Disruptive Worker Probe (`GET /api/worker/probe`):** Zero-CUDA `worker.hello` status check and RAM-cached busy reporting with a topbar Worker Probe modal.
- **Track B Open-Source World-Model Streaming & Optimizations (`bench/colab/`):** Tiled/chunked `Wan2.2` VAE decode, SM120 FP8 FFN quantization, zero-sync attention/SageAttention2 hook (`zing_optim.py`), low-CPU-RAM `ABot-World-0-5-5B-Iris` loader (`gpu_iris.py`), live 4-frame `ws_worker.py --backend zing-0.5` streaming, and 2-second `vitals_monitor.py` safety guard.

### Changed
- **Default Art Presets:** Promoted `chiaroscuro-oil-impasto` for dark-fantasy/gothic/chapel worlds and `storybook-gouache` for frontier towns and rooms (`selectDefaultArtPreset()`), with legacy project backfill.
- **Play Mode Translator & HUD Polish:** Isolated `action.rejected` events as system-only log entries (`impulseText: null`, `subtitle: null`), deduplicated identical `felt.speaker` and `dialogue` events within the same tick, and preserved active spoken NPC subtitles across `stage.impulse_ack`.

## [0.1.0] - 2026-12-08

### Added
- **Phase 1A Walkable Studio:** Local-first room & town graph authoring (`TownGraphPane`, `RoomInspector`, `WalkableStage`), `<= 44 KB` 16:9 JPEG anchor compression (`sharp`), Constraint-Charm art presets, and local WebAudio physical Foley synthesis.
- **Unified Binary WebSocket Stage (`/api/stage`):** Shared wire contract (`0x01` JPEG frames, `0x02` optional PCM audio, JSON control plane) across Offline Stub (`$0/s`), Open-Source Loopback Worker (`$0/s`), and opt-in `genie-4` Cloud Burst guarded by persistent `SpendGuard` caps.
- **`world-forge` Non-Destructive Importer:** Idempotent `.wfproject.json` import preserving pinned anchors and custom room prompts via `sourceHash` + `lockOverride`.
