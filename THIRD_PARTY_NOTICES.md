# Third-Party Notices

**Charter Worlds** is licensed under the [MIT License](LICENSE) (`Copyright (c) 2026 MCP Tool Shop`).

This document clarifies the third-party license boundary for direct runtime dependencies installed with the `charter-worlds` Node.js server/CLI package, client UI packages bundled into `dist/client/`, transitive runtime license categories, optional peers, external CLI tools, and exported end-user outputs.

---

## Exported Outputs (`dist/player/` & Multi-Engine Packs)

- **Zero `sharp` / `libvips` bytes:** Exported standalone Web Players (`charter-worlds export player`) and multi-engine asset packs (`charter-worlds export engine --target godot|unity|ue5|gltf`) contain **no `sharp`, `libvips`, `React`, or `@google/genai` code**.
- **Pure permissive runtime:** Exported Web Player HTML/JS/CSS (including the optional lazy-loaded MIT `@ai-rpg-engine/*` + `@mcptoolshop/roll` chunk emitted only when RPG mode is enabled; `0 B` on pure walkthroughs), `room.collision.glb` (`cw_schema_version: "1.0"`), runtime trigger glue scripts (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, `import_charter_world.py`), and `init --demo` assets are strictly **MIT** (and locally baked rooms via `charter-worlds bake` are **Apache-2.0** when using `facebook/map-anything-apache` + `Brush v0.3.0`).

---

## Server & CLI Direct Runtime Dependencies

The `charter-worlds` local authoring Studio and CLI (`package.json` `"dependencies"`) rely on thirteen direct permissive runtime packages (pinned in `package-lock.json`):

| Package | Version | License | Role in Server / CLI / Optional Browser RPG |
|---|---|---|---|
| [`@ai-rpg-engine/core`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Deterministic browser-pure RPG simulation runtime (lazy-loaded on RPG-enabled worlds) |
| [`@ai-rpg-engine/content-schema`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Canonical `4.5.0` RPG content-pack schema & validation |
| [`@ai-rpg-engine/modules`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Dialogue, traversal, inventory, quest, combat, and cognition ruleset modules |
| [`@ai-rpg-engine/character-profile`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Deterministic player & occupant stat/profile helpers |
| [`@ai-rpg-engine/equipment`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | 5-slot deterministic equipment loadouts and `effectiveStat()` skill-check bonuses |
| [`@ai-rpg-engine/campaign-memory`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Bounded witness memory and per-occupant disposition tracking |
| [`@ai-rpg-engine/audio-director`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Coalesced RPG audio cue planning for combat, equip, and quest stingers |
| [`@ai-rpg-engine/presentation`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | `4.1.0` | `MIT` | Structured combat/action narration formatting for WCAG-safe RPG HUDs |
| [`@mcptoolshop/roll`](https://github.com/mcp-tool-shop-org/roll) | `2.1.7` | `MIT` | Pure deterministic dice expression evaluator for RPG dialogue & prop skill checks |
| [`@mcptoolshop/colab-compute`](https://github.com/mcp-tool-shop-org/colab-compute) | `0.2.0` | `MIT` | CLI-only Google Colab Compute Units room & batch town baking (`bake --colab`) |
| [`ws`](https://github.com/websockets/ws) | `8.23.4` | `MIT` | Loopback WebSocket stage relay (`/api/stage`) |
| [`zod`](https://github.com/colinhacks/zod) | `4.6.7` | `MIT` | Runtime schema validation (`z.config({ jitless: true })`) |
| [`sharp`](https://github.com/lovell/sharp) | `0.35.6` | `Apache-2.0` | Server/CLI 16:9 JPEG anchor compression (`anchor-codec.ts`), straight-RGBA dilated WebP standee encoding (`sprite-codec.ts`), and offline demo synthesis (`demo-splats.ts`, `demo-living.ts`) |

---

## Bundled Studio Client Packages (`dist/client/`)

To keep `npm install charter-worlds` lean on Node.js runtimes, `react` and `react-dom` remain in `devDependencies` in `package.json`, while Vite (`vite.config.ts`, `react-vendor` chunk) bundles them alongside their transitive `scheduler` dependency into the published `dist/client/` Studio UI and `scripts/generate-prod-sbom.mjs` includes all three in the attested CycloneDX SBOM. None of these packages are included in exported `dist/player/` Web Players.

| Package | Version | License | Role in Published `dist/client/` Studio UI |
|---|---|---|---|
| [`react`](https://github.com/facebook/react) | `19.3.1` | `MIT` | Studio authoring UI component runtime bundled into `dist/client/` (`react-vendor` chunk) |
| [`react-dom`](https://github.com/facebook/react) | `19.3.1` | `MIT` | Studio authoring DOM renderer bundled into `dist/client/` (`react-vendor` chunk) |
| [`scheduler`](https://github.com/facebook/react) | `0.28.0` | `MIT` | Transitive cooperative task scheduler required by `react-dom` in `dist/client/` |

---

### `sharp` & `libvips` (`LGPL-3.0-or-later`) Redistributor Notice

- `sharp` (`0.35.6`) itself is licensed under **Apache-2.0**, and by default installs platform-specific prebuilt native binaries (`@img/sharp-libvips-*` `1.3.5`, `LGPL-3.0-or-later`) containing dynamically linked **libvips** (`LGPL-3.0-or-later`) and its image codec dependencies (such as libjpeg-turbo, libpng, libwebp, and zlib).
- Four platform `sharp` packages in the lockfile carry compound `LGPL-3.0-or-later` SPDX expressions because they bundle `libvips` binaries directly:

| Package | Version | License | Notes |
|---|---|---|---|
| `@img/sharp-win32-arm64` | `0.35.6` | `Apache-2.0 AND LGPL-3.0-or-later` | Windows ARM64 prebuilt `sharp` + `libvips` native binary |
| `@img/sharp-win32-ia32` | `0.35.6` | `Apache-2.0 AND LGPL-3.0-or-later` | Windows x86 (IA32) prebuilt `sharp` + `libvips` native binary |
| `@img/sharp-win32-x64` | `0.35.6` | `Apache-2.0 AND LGPL-3.0-or-later` | Windows x64 prebuilt `sharp` + `libvips` native binary |
| `@img/sharp-wasm32` | `0.35.6` | `Apache-2.0 AND LGPL-3.0-or-later AND MIT` | WebAssembly `sharp` + `libvips` runtime |

- Running `charter-worlds` locally or invoking it via `npx charter-worlds` does not distribute `libvips` in your exported worlds or games.
- If you redistribute a bundled standalone executable or container image that statically or dynamically includes `sharp` and its prebuilt `libvips` shared libraries, follow the **`LGPL-3.0-or-later`** compliance obligations documented by the upstream `sharp` project (preserving dynamic relinking ability and upstream copyright/license notices for `libvips`, see `https://sharp.pixelplumbing.com/install/`).

---

## Transitive License Summary

All transitive dependencies included in the offline production CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`) fall under the following SPDX license categories. Non-MIT/Apache-2.0/libvips-only transitive packages are itemized below:

| Package | Version | License | Role |
|---|---|---|---|
| [`semver`](https://github.com/npm/node-semver) | `7.8.6` | `ISC` | Transitive SemVer parser required by `sharp` |
| [`tslib`](https://github.com/microsoft/tslib) | `2.9.1` | `0BSD` | Transitive TypeScript runtime helpers required by `@emnapi/runtime` (via `sharp`) |

Additional transitive packages in the SBOM are licensed under `MIT` (`@ai-rpg-engine/character-creation@4.1.0`, `@emnapi/runtime@1.11.3`, `@img/colour@1.1.0`), `Apache-2.0` (`detect-libc@2.1.2` and platform `@img/sharp-*@0.35.6` packages), and `LGPL-3.0-or-later` (platform `@img/sharp-libvips-*@1.3.5` packages).

---

## Optional Peer Dependencies (`@google/genai` & `@mcptoolshop/voice-soundboard-core`)

- `@google/genai` (`^3.8.0`, `Apache-2.0`) is declared as an **optional `peerDependency`** (`peerDependenciesMeta: { "@google/genai": { "optional": true } }`) and is **not** installed by default on offline `npm install` / `npx charter-worlds` runs or included in the production CycloneDX SBOM. It is loaded dynamically only if a user explicitly installs `@google/genai`, configures `GEMINI_API_KEY`, and opts into a paid `genie-4` cloud burst.
- `@mcptoolshop/voice-soundboard-core` (`^1.2.0`, `MIT`) is declared as an **optional `peerDependency`** (`peerDependenciesMeta: { "@mcptoolshop/voice-soundboard-core": { "optional": true } }`) and is **not** installed by default or bundled into `dist/player/` or the production CycloneDX SBOM. It is invoked exclusively by the offline CLI subcommand `charter-worlds bake-voices` when installed locally to bake `-18 LUFS` Kokoro voice stems (`Apache-2.0` default voice license).

---

## External CLI Tools (Not Bundled)

The following external tools are **not** bundled, distributed, or installed by `charter-worlds`, but may be invoked out-of-process when users run optional 3DGS baking workflows:

| Tool | Upstream License | Usage in Charter Worlds |
|---|---|---|
| [`pycolmap`](https://github.com/colmap/colmap) | `BSD-3-Clause` | Optional COLMAP bundle adjustment invoked on user-provisioned Colab/local bake environments (`src/server/colab-bake.ts`) |
| [`ffmpeg`](https://ffmpeg.org/) | `LGPL-2.1-or-later` (or `GPL-2.0-or-later` / `GPL-3.0-or-later` depending on user build) | Optional local CLI invoked via system `PATH` to extract frames from user-supplied video files during `charter-worlds bake` (`src/server/bake-runner.ts`) |
