---
title: Standalone Web Player, 4-Tier Saves & Hosting
description: Deploy the 26.39 KiB core standalone WebGL2 Player to itch.io or GitHub Pages with zero COOP/COEP headers, understand lazy standee/RPG/utility chunk splitting, opaque sandboxed iframe support, 4-tier SaveSlotManager and CW1. codes, and full keyboard/gamepad/touch/screen-reader accessibility.
---

Every Charter Worlds project exports to a self-contained static HTML/JS/CSS Web Player (`dist/player/`) in under `50 ms` — with **zero React**, **zero runtime Zod**, **zero external CDN requests**, and **zero server backend required**.

---

## Bundle Budget & Lazy Chunk Architecture

The standalone Web Player splits cleanly so pure 3DGS architectural walkthroughs pay **zero RPG bytes** while full Living RPG Worlds keep fast initial paint:

| Chunk (`dist/player/assets/`) | Measured gz9 Size | CI Hard Cap | Loaded When |
| :--- | :---: | :---: | :--- |
| `index-*.js` *(Core WebGL2 Player, `WalkGrid`, Portals, Lore)* | **`26.39 KiB`** (`27,026 B`) | `<= 27,500 B` | Always |
| `splat-decode.worker-*.js` *(Off-thread `.spz`/`.ply` decoder)* | `4.83 KiB` (`4,947 B`) | — | On first baked 3DGS room |
| `foley-synth-*.js` *(Procedural room WebAudio Foley & ducking)* | `1.40 KiB` (`1,434 B`) | — | Asynchronous preload after boot |
| `town-map-*.js` *(Fog-of-War SVG Town Map + Visited Fast-Travel)* | `1.81 KiB` (`1,855 B`) | — | Lazy — on `M` / Town Map open |
| `player-help-*.js` *(`?` / `H` Controls & Shortcuts Help drawer)* | `1.86 KiB` (`1,903 B`) | — | Lazy — on `?` / `H` / Help click |
| `gamepad-input-*.js` *(Standard Gamepad locomotion, look & UI focus)* | `0.96 KiB` (`986 B`) | — | Lazy — on `gamepadconnected` |
| `standee-pass-*.js` *(Bucket-interleaved WebGL2 `TEXTURE_2D_ARRAY`)* | **`5.49 KiB`** (`5,626 B`) | — | Lazy — only when a room contains placed standees or prop sprites |
| `rpg-engine-*.js` *(`@ai-rpg-engine/*@4.1.0`, `@mcptoolshop/roll`, HUD/Drawers, Saves, Audio)* | **`123.20 KiB`** (`126,154 B`) | `<= 128,000 B` | Lazy — **omitted completely (`0 B` on disk)** on pure walkthrough exports! |

---

## Exporting & Hosting on itch.io and GitHub Pages

Export both a static folder and a deterministic root-`index.html` PKZIP archive in one command:

```bash
charter-worlds export player ./my-world \
  --out ./dist-player \
  --zip ./my-world-itch.zip \
  --commercial-only
```

Or click **Export .cwbundle → Export Web Player (.zip)** inside Studio (`GET /api/projects/:id/export/player.zip`).

### Hosting on itch.io (HTML5 Embed)

1. Create a new HTML5 project on itch.io and upload `my-world-itch.zip` directly (every path inside the ZIP is relative to root `index.html`).
2. Check **"This file will be played in the browser"** and enable **"Fullscreen button"**.
3. **Zero COOP/COEP Headers Required:** Charter Worlds deliberately avoids `SharedArrayBuffer` so you never need to toggle itch.io's `SharedArrayBuffer` compatibility warning or configure custom `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers.
4. **Opaque Sandboxed `<iframe sandbox="allow-scripts">` Ready:** Even inside strict opaque-origin embeds (`window.origin === 'null'`) where `indexedDB`, `localStorage`, Pointer Lock, and `navigator.clipboard.writeText` are blocked by browser Permissions-Policy:
   - The WebGL2 renderer and relative `./assets/splat-decode.worker-*.js` run cleanly with zero CORS taint.
   - `SaveSlotManager` falls gracefully to portable `.cwsave.json` and `CW1.` codes with zero uncaught `SecurityError` exceptions.
   - Clicking **Copy CW1. Code** detects `window.origin === 'null'` and populates the accessible copy textarea directly with **0** browser Permissions-Policy console errors.
   - Pressing `L` degrades gracefully to click-drag + Arrow-key look when Pointer Lock is disallowed.

### Hosting on GitHub Pages or Static CDNs

- **Non-Root Subpath Safe (`base: './'`):** Deploy `./dist-player/` at root (`/`) or any nested subpath (`/my-org/my-game/demo/`). All asset URLs (`./anchors/`, `./splats/`, `./sprites/`, `./voices/`, `./rpg/content-pack.json`, and the module Web Worker `./assets/splat-decode.worker-*.js`) resolve strictly relative to `index.html`.
- **Strict Content Security Policy:** Exported `index.html` ships with `default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'` — verified at **`0` CSP violations** across Chromium, Firefox, and WebKit.
- **Allowlisted `#room=<id>` Deep-Links:** Share direct links to any room (e.g. `https://example.com/demo/#room=chapel-nave`). `parseSafeRoomHash()` strictly allowlists against `project.rooms[].id` and never reflects untrusted hash text into the DOM.

---

## 4-Tier Sandboxed Save System (`SaveSlotManager`)

For RPG-enabled worlds (`savePersistence: 'opt-in-browser'`), `src/player/save-slot-manager.ts` manages **4 slots** (`autosave`, `slot-1`, `slot-2`, `slot-3`) across a **4-tier automatic fallback chain** verified without delaying 3DGS boot (`0 ms` boot impact):

| Tier | Backend | Activation Condition |
| :---: | :--- | :--- |
| **1** | **IndexedDB** (`charter-worlds-saves-v1`) | Background `1,200 ms` probe passes a real sentinel write+delete (with late-open `db.close()` leak guard) |
| **2** | **`localStorage`** | Automatic fallback if IndexedDB is blocked, unavailable, or times out |
| **3** | **`.cwsave.json` File Export / Import** | Always available — downloads/uploads a validated `<= 512 KiB` JSON snapshot |
| **4** | **`CW1.<base64url>` Clipboard Save Code** | Always available — gzip-compressed (`<= 64 KiB` compressed / `<= 512 KiB` decompressed zip-bomb cap) copy-paste string that decodes identically across **Node, Chromium V8, Firefox SpiderMonkey, and macOS WebKit JSC** |

### Zero-Storage Walkthrough & Autosave Guarantees

- **Zero-Touch Ephemeral Guarantee:** Pure walkthroughs and RPG worlds set to `savePersistence: 'ephemeral'` **never even read `window.indexedDB` or `window.localStorage` getters** — preventing storage permission prompts or privacy warnings on embedded showcases.
- **Coalesced & Encounter-Safe Autosaves:** Routine exploration autosaves coalesce over a `150 ms` debounce. Starting a tactical encounter writes an immediate pre-encounter checkpoint (powering **`[1] Rewind Before Encounter`**), and encounter victory/parley writes a post-encounter checkpoint automatically.
- **Safe-Snapping on Load:** Loading a save into a room whose `WalkGrid` changed automatically snaps blocked poses onto the nearest walkable cell clear of solid NPC colliders.
- **`SNAPSHOT_PACK_MISMATCH` Migration:** If you publish an updated version of your world (changing its 64-hex `contentPackHash`), loading an older save surfaces a clear `SNAPSHOT_PACK_MISMATCH` warning banner with an explicit **"Load Anyway"** option that reconciles quests and re-applies active equipment modifiers cleanly (`re-equip migration`), while still verifying `worldId` and `stateHash` integrity.

---

## Complete Controls, Touch & Accessibility Reference

Every Web Player view — boot plaque, live WebGL2 stage, Lore Card, Fog-of-War Town Map, Dialogue Drawer, Bag & 5-Slot Loadout, Quest Journal, Prop Choice Drawer, Encounter HUD, Saves Drawer, and Voice Caption Pill — is verified at **`0` WCAG 2.1 AA violations** (`50` automated `@axe-core/playwright` checks across Chromium, Firefox, and WebKit).

### Keyboard Controls

| Key | Action | Context |
| :--- | :--- | :--- |
| **`W` `A` `S` `D`** | Walk forward, strafe left, walk back, strafe right | 3DGS & anchored rooms (paused automatically while modal drawers are open) |
| **`Arrow` Keys / Mouse Drag** | Look yaw & pitch | Works everywhere, including sandboxed iframes |
| **`L`** | Toggle FPS Pointer-Lock mouse look + center reticle | Desktop browsers permitting Pointer Lock (`Esc` releases) |
| **`E`** | Interact with reticle target / dismiss Lore Card | Avoids Chromium's `Esc` Pointer-Lock cooldown |
| **`Space` / `Enter`** | Dismiss Lore Card / activate focused button | Always accessible via keyboard focus |
| **`R`** | Reset camera pose to current room spawn | Live stage |
| **`M`** | Toggle Fog-of-War SVG Town Map drawer (with click-to-Fast-Travel to visited rooms when clear of combat/locks) | Live stage (shows visited rooms, current ring, dashed `?` neighbors, locked doors) |
| **`?` / `H`** | Toggle Controls & Keyboard/Gamepad Shortcuts Help drawer | Live stage |
| **`I`** | Toggle **Bag & 5-Slot Equipment** drawer | RPG-enabled worlds |
| **`J`** | Toggle **Quest Journal** drawer | RPG-enabled worlds |
| **`1` – `9`** (`Digit1..9`) | Select dialogue choice, prop transition, combat action (`1` Strike · `2` Guard · `3` Reposition/Brace · `4` Use Item · `5` Disengage), or Defeat recovery (`1` Rewind · `2` Press On) | Active RPG drawer or Encounter HUD |
| **`Escape`** | Close any open modal drawer (`Dialogue`, `Bag`, `Quests`, `Prop Choice`, `Saves`, `Town Map`) | Restores focus cleanly |

### Mobile Retina Touch & Quality Controls

- **Mobile Touch Pad (`390×844` Retina Verified):** Dedicated `>= 44×44 px` directional touch buttons (`touch-action: none`) plus drag-to-look canvas gesture, paired with an iOS Safari Jetsam-safe `1.5M` pixel framebuffer ceiling (`MOBILE_MAX_CANVAS_PIXELS`) vs `3.69M` (`2560×1440`) desktop HiDPI ceiling (`DPR` clamped to `[1, 2]`).
- **Live Quality Switcher:** Switch **`Low (64k)`**, **`Standard (262k)`**, or **`High (524k)`** max splats live in the HUD (`cache.clear()` + instant re-decode).
- **Reduced Motion & Screen Readers:** Honors `prefers-reduced-motion: reduce` (disables FOV step-in transitions), uses strictly `textContent`-only DOM writes (zero `innerHTML`), and announces locked doors, discoveries, and closed-drawer voice captions through polite `aria-live` regions without double-announcing open drawers.
