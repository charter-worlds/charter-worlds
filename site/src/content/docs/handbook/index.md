---
title: Charter Worlds Handbook
description: Complete v1.0-ready documentation for Charter Worlds — local and Colab Apache-2.0 3DGS room baking, spatial Studio authoring, Living Worlds (standees, props, combat, parley, equipment, memory, quests, -18 LUFS voices), 5-pass Town Auditing, standalone Web Player hosting, and multi-engine exports.
---

Welcome to the **Charter Worlds Handbook** — the complete manual for capturing, aligning, populating, auditing, and shipping walkable 3D Gaussian Splatting (`3DGS`) rooms and Living RPG Worlds from a single local-first workstation (`$0.00` offline default).

<div class="cw-cta-row">
  <a class="cw-btn-primary" href="../demo/">Play Live Showcase →</a>
  <a class="cw-btn-secondary" href="getting-started/">Start Guided Tutorial</a>
  <a class="cw-home-link" href="../">← Charter Worlds Home</a>
</div>

---

## End-to-End Architecture Flow

Every project moves cleanly through four deterministic stages, backed by a single portable `.charter.json` project model and zero hidden cloud lock-in:

<div class="cw-pipeline-grid">
  <div class="cw-pipeline-card">
    <span class="cw-pipeline-step">Stage 1</span>
    <h3>Capture / Scaffold</h3>
    <ul>
      <li><code>init --demo --living</code> or genre towns</li>
      <li>Local RTX or Colab Apache-2.0 baking</li>
      <li>Streaming <code>.ply</code> ingest (up to 256 MiB)</li>
      <li>3-way <code>world-forge</code> re-import</li>
    </ul>
  </div>
  <div class="cw-pipeline-card">
    <span class="cw-pipeline-step">Stage 2</span>
    <h3>Author in Studio</h3>
    <ul>
      <li><code>SplatTransform</code>, AABB crop &amp; grading</li>
      <li>10 cm ceiling-immune <code>WalkGrid</code> + portals</li>
      <li>Standees, props, dialogues &amp; quests</li>
      <li>Combat, equipment, memory &amp; voices</li>
    </ul>
  </div>
  <div class="cw-pipeline-card">
    <span class="cw-pipeline-step">Stage 3</span>
    <h3>Verify &amp; Audit</h3>
    <ul>
      <li>5-pass reachability audit (&lt; 5 ms)</li>
      <li>30 diagnostic codes with jump-to-fix</li>
      <li>SPDX <code>--commercial-only</code> gate</li>
      <li>Byte-reproducible <code>.cwbundle</code> archives</li>
    </ul>
  </div>
  <div class="cw-pipeline-card">
    <span class="cw-pipeline-step">Stage 4</span>
    <h3>Ship Anywhere</h3>
    <ul>
      <li>26.39 KiB gz9 core Web Player</li>
      <li>itch.io <code>.zip</code> &amp; GitHub Pages hosting</li>
      <li>Godot 4, Unity 6, UE5 &amp; glTF / Blender</li>
      <li>Deterministic <code>CW1.</code> 4-runtime saves</li>
    </ul>
  </div>
</div>

---

## Choose Your Workflow

Pick the workflow that matches what you are building today:

| Goal | Starting Command | Runtime Payload | Key Chapters |
| :--- | :--- | :--- | :--- |
| **Pure 3DGS Walkthrough** *(architecture, museum, portals & clues)* | `npx @charter-worlds/charter-worlds init ./tour --demo` | `26.39 KiB` gz9 core (`0 B` RPG JS) | [Getting Started](getting-started/) → [Spatial Studio](usage/) → [Web Player](web-player-and-saves/) |
| **Living RPG World** *(NPCs, quests, combat, parley, saves, voices)* | `npx @charter-worlds/charter-worlds init ./world --demo --living` | `26.39 KiB` core + lazy `5.49 KiB` standee + `123.20 KiB` RPG | [Getting Started](getting-started/) → [Living Worlds](living-worlds/) → [Combat & Memory](combat-and-equipment/) → [Town Auditor](town-audit/) |
| **Local RTX or Colab Room Bake** *(video/photos to SH0 `.spz` v3)* | `charter-worlds doctor --bake` or `--colab` | Apache-2.0 (`~2.3–2.9 MiB` / 150k-splat room) | [Local RTX & Colab Baking](local-baking/) → [Spatial Studio](usage/) |
| **Multi-Engine Asset Pack** *(Godot 4, Unity 6, UE5, Blender 5.3)* | `charter-worlds export engine ./world --target <engine>` | SH0 splats + `room.collision.glb` + trigger scripts | [Multi-Engine Exports](engine-exports/) → [Frozen v1.0 Contracts](contracts-and-schemas/) |

---

## Complete Handbook Chapter Map

### 1. Start Here

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Handbook Overview](./)** | Four-stage architecture flow, workflow chooser, and quick links into the live showcase. |
| **[Getting Started & Guided Tutorial](getting-started/)** | Install prerequisites, pick a starter scaffold, play both *Chapel Threshold* routes, and export in one command. |

### 2. Build & Bake Worlds

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Local RTX & Colab Apache-2.0 Baking](local-baking/)** | Turn handheld video or photos into commercial-safe `.spz` rooms locally or across Colab GPUs. |
| **[Spatial Studio, 3DGS Alignment & WalkGrid](usage/)** | Align scans, crop AABBs, carve 10 cm `WalkGrid` floors, place portals, and re-import `world-forge` towns. |
| **[Standees, Props, Dialogues & Quests](living-worlds/)** | Place floor-snapped 1/4/8-dir standees, multi-state props, branching dialogues, barter swaps, and quests. |
| **[Combat, Cognition, Equipment & Memory](combat-and-equipment/)** | Configure tactical encounters, defeat rewind, peaceful parley, 5-slot gear bonuses, and NPC witness memory. |
| **[Offline Voices, Foley & WebAudio](voices-and-audio/)** | Bake `-18 LUFS` Kokoro voice stems, shape room acoustics, duck ambient loops, and render WCAG captions. |
| **[Standalone Web Player, Saves & Hosting](web-player-and-saves/)** | Host the `26.39 KiB` Web Player on itch.io or GitHub Pages with sandboxed 4-tier `CW1.` saves. |

### 3. Verify & Ship

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Town Auditor & 30-Code Catalog](town-audit/)** | Run the `< 5 ms` 5-pass reachability auditor, resolve all 30 diagnostic codes, and enforce SPDX gates. |
| **[Multi-Engine Export Guide](engine-exports/)** | Inspect `CW_*` GLB extras and `world.cw.json` keys and drop exported packs into Godot 4, Unity 6, UE5, or Blender. |

### 4. Contracts & Internals

| Chapter | What You Will Learn |
| :--- | :--- |
| **[Frozen v1.0 Contracts & SemVer](contracts-and-schemas/)** | Review all 5 frozen `1.x` file formats, 4-runtime `stateHash` determinism, and compatibility guarantees. |
| **[CLI, HTTP/WS Server & TS API](reference/)** | Look up every CLI flag, exit code, loopback HTTP/WS endpoint, and public TypeScript export. |
| **[System Architecture](architecture/)** | Explore the zero-Node shared core, HiDPI WebGL2 splat renderer, progressive `.ply` loader, and Track B benchmarks. |
| **[Security & Trust Matrix](security/)** | Audit local-first trust boundaries, 13 runtime dependencies, OSPS L1/L2 `100%`, SBOM, and attestations. |
