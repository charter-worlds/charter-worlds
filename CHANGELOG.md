# Changelog

All notable changes to **Charter Worlds** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-09

### Added
- **Local-First Neural Room & Town Studio:** Visual room/town authoring graph (`TownGraphPane`, `RoomInspector`, `WalkableStage`), lossless `sharp` `<= 44 KB` 16:9 JPEG anchor compression (`src/shared/anchor-codec.ts`), and Constraint-Charm art presets (`chiaroscuro-oil-impasto`, `storybook-gouache`, `tinted-ink-woodcut`, `weathered-fresco`, `noir-charcoal-rain`).
- **Unified Binary WebSocket Stage (`/api/stage`):** Shared wire contract (`0x01` JPEG frames, `0x02` optional PCM audio, JSON control plane) across **Offline Stub (`$0/s`)**, **Open-Source Loopback Worker (`ws://127.0.0.1:8090`, `$0/s`)**, and opt-in `genie-4` Cloud Burst guarded by persistent `SpendGuard` RPD/dollar caps (`src/server/spend-guard.ts`).
- **Phase 2 `@ai-rpg-engine/sidecar` (`v3.12.0`) Live Play Mode:** Byte-exact LSP `Content-Length` stdio JSON-RPC bridge (`src/server/sidecar-bridge.ts`), canonical `sha256:` content-pack split exporter (`src/server/phase2-manifest.ts`), strict 5-key `submitAction` allowlist, curated action chips, system-only `action.rejected` handling, same-tick dialogue deduplication, and non-disruptive `GET /api/worker/probe`.
- **4-Tier Hybrid Anchors (`src/shared/anchor-resolver.ts`):** `variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical` anchor precedence plus variant slot management.
- **Track B Open-Source World-Model Streaming & 5-Gate Benchmarks (`bench/colab/`):** Tiled/chunked `Wan2.2` VAE decode, SM120 FP8 FFN quantization, zero-sync attention/SageAttention2 hook (`zing_optim.py`), low-CPU-RAM `ABot-World-0-5-5B-Iris` loader (`gpu_iris.py`), live 4-frame `ws_worker.py --backend zing-0.5` streaming, and 2-second `vitals_monitor.py` safety guard.
- **Standalone `charter-worlds` CLI Binary:** Added `bin/charter-worlds` entrypoint (`--port`, `--host`, `--data-dir`, `--allow-non-loopback`, `--log-level`, `--debug`, `--help`, `--version`) with structured errors and loopback-only binding by default.
- **`world-forge` Non-Destructive Importer:** Idempotent `.wfproject.json` import preserving pinned anchors and custom room prompts via `sourceHash` + `lockOverride`.
