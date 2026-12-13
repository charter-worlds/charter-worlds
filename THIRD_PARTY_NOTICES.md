# Third-Party Notices

**Charter Worlds** is licensed under the [MIT License](LICENSE) (`Copyright (c) 2026 MCP Tool Shop`).

This document clarifies the third-party license boundary for direct runtime dependencies installed with the `charter-worlds` Node.js server/CLI package versus exported end-user outputs.

---

## Exported Outputs (`dist/player/` & Multi-Engine Packs)

- **Zero `sharp` / `libvips` bytes:** Exported standalone Web Players (`charter-worlds export player`) and multi-engine asset packs (`charter-worlds export engine --target godot|unity|ue5|gltf`) contain **no `sharp`, `libvips`, `React`, or `@google/genai` code**.
- **Pure permissive runtime:** Exported Web Player HTML/JS/CSS (including the optional lazy-loaded MIT `@ai-rpg-engine/*` + `@mcptoolshop/roll` chunk emitted only when RPG mode is enabled; `0 B` on pure walkthroughs), `room.collision.glb` (`cw_schema_version: "1.0"`), runtime trigger glue scripts (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, `import_charter_world.py`), and `init --demo` assets are strictly **MIT** (and locally baked rooms via `charter-worlds bake` are **Apache-2.0** when using `facebook/map-anything-apache` + `Brush v0.3.0`).

---

## Server & CLI Direct Runtime Dependencies

The `charter-worlds` local authoring Studio and CLI (`package.json` `"dependencies"`) rely on thirteen direct permissive runtime packages:

| Package | License | Role in Server / CLI / Optional Browser RPG |
|---|---|---|
| [`@ai-rpg-engine/core`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Deterministic browser-pure RPG simulation runtime (lazy-loaded on RPG-enabled worlds) |
| [`@ai-rpg-engine/content-schema`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Canonical `4.5.0` RPG content-pack schema & validation |
| [`@ai-rpg-engine/modules`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Dialogue, traversal, inventory, quest, combat, and cognition ruleset modules |
| [`@ai-rpg-engine/character-profile`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Deterministic player & occupant stat/profile helpers |
| [`@ai-rpg-engine/equipment`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | 5-slot deterministic equipment loadouts and `effectiveStat()` skill-check bonuses |
| [`@ai-rpg-engine/campaign-memory`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Bounded witness memory and per-occupant disposition tracking |
| [`@ai-rpg-engine/audio-director`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Coalesced RPG audio cue planning for combat, equip, and quest stingers |
| [`@ai-rpg-engine/presentation`](https://github.com/mcp-tool-shop-org/ai-rpg-engine) | MIT | Structured combat/action narration formatting for WCAG-safe RPG HUDs |
| [`@mcptoolshop/roll`](https://github.com/mcp-tool-shop-org/roll) | MIT | Pure deterministic dice expression evaluator for RPG dialogue & prop skill checks |
| [`@mcptoolshop/colab-compute`](https://github.com/mcp-tool-shop-org/colab-compute) | MIT | CLI-only Google Colab Compute Units room & batch town baking (`bake --colab`) |
| [`ws`](https://github.com/websockets/ws) | MIT | Loopback WebSocket stage relay (`/api/stage`) |
| [`zod`](https://github.com/colinhacks/zod) | MIT | Runtime schema validation (`z.config({ jitless: true })`) |
| [`sharp`](https://github.com/lovell/sharp) | Apache-2.0 | Server/CLI 16:9 JPEG anchor compression (`anchor-codec.ts`), straight-RGBA dilated WebP standee encoding (`sprite-codec.ts`), and offline demo synthesis (`demo-splats.ts`, `demo-living.ts`) |

### `sharp` & `libvips` (`LGPL-3.0-or-later`) Redistributor Notice

- `sharp` itself is licensed under **Apache-2.0**, and by default installs platform-specific prebuilt native binaries (`@img/sharp-libvips-*`) containing dynamically linked **libvips** (`LGPL-3.0-or-later`) and its image codec dependencies (such as libjpeg-turbo, libpng, libwebp, and zlib).
- Running `charter-worlds` locally or invoking it via `npx charter-worlds` does not distribute `libvips` in your exported worlds or games.
- If you redistribute a bundled standalone executable or container image that statically or dynamically includes `sharp` and its prebuilt `libvips` shared libraries, follow the **`LGPL-3.0-or-later`** compliance obligations documented by the upstream `sharp` project (preserving dynamic relinking ability and upstream copyright/license notices for `libvips`, see `https://sharp.pixelplumbing.com/install/`).

---

## Optional Peer Dependencies (`@google/genai` & `@mcptoolshop/voice-soundboard-core`)

- `@google/genai` (**Apache-2.0**) is declared as an **optional `peerDependency`** (`peerDependenciesMeta: { "@google/genai": { "optional": true } }`) and is **not** installed by default on offline `npm install` / `npx charter-worlds` runs. It is loaded dynamically only if a user explicitly installs `@google/genai`, configures `GEMINI_API_KEY`, and opts into a paid `genie-4` cloud burst.
- `@mcptoolshop/voice-soundboard-core` (**MIT**) is declared as an **optional `peerDependency`** (`peerDependenciesMeta: { "@mcptoolshop/voice-soundboard-core": { "optional": true } }`) and is **not** installed by default or bundled into `dist/player/` or the production CycloneDX SBOM. It is invoked exclusively by the offline CLI subcommand `charter-worlds bake-voices` when installed locally to bake `-18 LUFS` Kokoro voice stems (`Apache-2.0` default voice license).
