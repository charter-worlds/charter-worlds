---
title: Charter Worlds Handbook
description: Complete v1.0-ready documentation for Charter Worlds — local and Colab Apache-2.0 3DGS room baking, spatial Studio authoring, Living Worlds (standees, props, combat, parley, equipment, memory, quests, -18 LUFS voices), 5-pass Town Auditing, standalone Web Player hosting, and multi-engine exports.
---

Welcome to the **Charter Worlds Handbook** — the complete manual for capturing, aligning, populating, auditing, and shipping walkable 3D Gaussian Splatting (`3DGS`) rooms and Living RPG Worlds from a single local-first workstation (`$0.00` offline default).

- **Return to Landing Page:** [Charter Worlds Home](../)
- **Try It Live in Your Browser:** [Play *The Chapel Threshold* Dual-360° Living Showcase](../demo/)

---

## End-to-End Architecture Flow

Every project moves cleanly through four deterministic stages, backed by a single portable `.charter.json` project model and zero hidden cloud lock-in:

```text
  1. CAPTURE / SCAFFOLD            2. AUTHOR IN STUDIO (127.0.0.1:4310)
  ─────────────────────            ────────────────────────────────────
  • init --demo --living           • SplatTransform + AABB Crop + Grading
  • bake (Local RTX or Colab)      • 10 cm ceiling-immune WalkGrid + Portals
  • Streaming .ply (<= 256 MiB)    • Standees, Props, Dialogues, Quests
  • world-forge 3-way re-import    • Combat, Equipment, Memory, -18 LUFS Voices
                │                                    │
                ▼                                    ▼
  3. VERIFY & AUDIT                4. SHIP ANYWHERE (cw_schema_version: "1.0")
  ─────────────────                ───────────────────────────────────────────
  • 5-pass polynomial Town Audit   • Standalone Web Player (26.68 KiB gz9 core)
  • 30 diagnostic codes (< 5 ms)   • itch.io root-index.html .zip & GitHub Pages
  • SPDX --commercial-only gate    • Godot 4 · Unity 6 · Unreal Engine 5 · glTF
  • Byte-reproducible .cwbundle    • Deterministic CW1. saves (4-runtime parity)
```

---

## Choose Your Workflow

Use this decision matrix to jump straight to the chapters that match what you are building today:

| Goal | Starting Command | Runtime Payload | Key Chapters |
| :--- | :--- | :--- | :--- |
| **Pure 3DGS Walkthrough** *(museum, real estate, architecture, clues & portals only)* | `npx charter-worlds init ./tour --demo` | `26.68 KiB` gz9 core Web Player (`0 B` RPG JS, zero browser storage touches) | [Getting Started](getting-started/) → [Spatial Studio & WalkGrid](usage/) → [Web Player & Hosting](web-player-and-saves/) |
| **Living RPG World** *(NPCs, dialogues, quests, combat, parley, equipment, saves, voices)* | `npx charter-worlds init ./world --demo --living` | `26.68 KiB` core + lazy `5.20 KiB` `standee-pass` + lazy `122.05 KiB` `rpg-engine` | [Getting Started](getting-started/) → [Standees, Props & Quests](living-worlds/) → [Combat & Memory](combat-and-equipment/) → [Voices & Audio](voices-and-audio/) → [Town Auditor](town-audit/) |
| **Local RTX or Colab Room Bake** *(turn handheld video or photos into SH0 `.spz` v3)* | `charter-worlds doctor --bake` or `--colab` | Commercial-safe `Apache-2.0` (`~2.3–2.9 MiB` per 150k-splat room) | [Local RTX & Colab Baking](local-baking/) → [Spatial Studio & WalkGrid](usage/) |
| **Multi-Engine Asset Pack** *(Godot 4, Unity 6, UE5, or Blender 5.3 / glTF 2.0)* | `charter-worlds export engine ./world --target <engine>` | SH0 splats + co-registered `room.collision.glb` + zero-plugin trigger scripts | [Multi-Engine Export Guide](engine-exports/) → [Frozen v1.0 Contracts](contracts-and-schemas/) |

---

## Complete Handbook Chapter Map

### 1. Start Here

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Handbook Overview](./)** | Architecture overview, workflow selection matrix, and quick links to the live showcase. |
| **[Getting Started & Guided Tutorial](getting-started/)** | Prerequisites, 3 instant scaffolds, full step-by-step playthrough of both *The Chapel Threshold* routes (**Route A: Combat + Rewind** and **Route B: Lantern + Peaceful Parley**), Studio tour, and 1-command export. |

### 2. Build & Bake Worlds

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Local RTX & Colab Apache-2.0 Baking](local-baking/)** | Capture trajectory field guide, `doctor --bake [--colab]`, `inspect colmap` 4 geometric invariants, `MapAnything-Apache` + `pycolmap` BA (`1.74–2.56 cm` ATE), 3-step `--max-splats`, `Brush v0.3.0`, Google Colab Compute Units (`T4` `fp16` & `2× T4` `--batch` sharding), and troubleshooting. |
| **[Spatial Studio, 3DGS Alignment & WalkGrid](usage/)** | Town/Room graph, streaming `256 MiB` `.ply` compaction, `SplatTransform` basis presets & rigid `ΔM` geometry lock, COLMAP pose import & `captureEnvelope`, shader grading & AABB crop, 10 cm `WalkGrid` + overrides, 3D portals, 4-tier anchors, and 3-way `world-forge` re-import. |
| **[Standees, Props, Dialogues & Quests](living-worlds/)** | Floor-snapped 1/4/8-dir dilated `<= 128 KiB` WebP standees, `1–8` frame `prop-strip` state machines & dynamic collision, `@ai-rpg-engine/content-schema` dialogue trees, `@mcptoolshop/roll` checks, consumables, transactional `barter-swap`, and multi-stage quests (`MAX_CASCADE = 8`). |
| **[Combat, Cognition, Equipment & Memory](combat-and-equipment/)** | Combatant authoring, encounter triggers (`[Confront]`, `engageOnEntry`, `10 Hz` DDA LOS `aggroRadiusMeters`), all 7 faction-safe `cognition-core` `aiProfile` behaviors, tactical combat rounds, defeat recovery (`Rewind` vs `Press On Wounded`), `pacify-hostile` parley, 5-slot equipment, and dual-bounded `campaign-memory`. |
| **[Offline Voices, Foley & WebAudio](voices-and-audio/)** | Optional `@mcptoolshop/voice-soundboard-core`, CLI-only `bake-voices` (`python\|http\|synthetic`), Kokoro markup & caption stripping, `-18.0 LUFS` / `-1.0 dBTP` normalization, room `LocalFoleySynth` acoustics, `AmbientDuckCoordinator`, 8 staggered `AudioDirector` stingers, and WCAG 2.1 AA captions. |
| **[Standalone Web Player, Saves & Hosting](web-player-and-saves/)** | Core vs lazy bundle budgets, itch.io root-`index.html` `.zip` & GitHub Pages deployment (zero COOP/COEP headers, strict CSP, opaque sandboxed iframes), 4-tier `SaveSlotManager` & `CW1.` codes, `SNAPSHOT_PACK_MISMATCH` migration, and complete accessibility controls. |

### 3. Verify & Ship

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Town Auditor & 30-Code Catalog](town-audit/)** | Internals of the `< 5 ms` 5-pass polynomial auditor, complete 30-code `TownAuditFindingCode` remediation table with Studio click-to-focus targets, and `--commercial-only` / `--strip-nc` SPDX auditing. |
| **[Multi-Engine Export Guide](engine-exports/)** | Exact `CW_*` snake_case GLB `extras` and camelCase `world.cw.json` tables, step-by-step drop-in guides for **Godot 4**, **Unity 6**, **Unreal Engine 5**, and **glTF 2.0 / Blender 5.3**, and SH0 covariance baking. |

### 4. Contracts & Internals

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Frozen v1.0 Contracts & SemVer](contracts-and-schemas/)** | All 5 frozen `1.x` contracts (`WalkWorldProject` forward-tolerant reader, `cw_schema_version: "1.0"`, `.cwbundle.tgz`, `.cwsave.json` / `CW1.`, public `exports` & exit codes), `contentPackHash` / `stateHash` 4-runtime determinism, and `1.x` SemVer stability policy. |
| **[CLI, HTTP/WS Server & TS API](reference/)** | Every live CLI command and flag (including `--colab-*` and `bake-voices`), environment variables, exit & error codes, live-verified Loopback HTTP & `/api/stage` binary WS endpoints, and public TypeScript exports. |
| **[System Architecture](architecture/)** | Zero-Node `src/shared/`, HiDPI `ResizeObserver` WebGL2 EWA & standee math, progressive-slab `.ply` ingest, isolated CLI bakers, immutable HF Pages demo overlay, and Track B benchmarks. |
| **[Security & Trust Matrix](security/)** | Local-first trust boundaries, 13 permissive runtime dependencies, 45-component offline CycloneDX SBOM, OSPS L1/L2 `100%`, `#17933` Silver `98%`, 4-runtime CI verification, release attestations, and GitHub Private Vulnerability Reporting. |
