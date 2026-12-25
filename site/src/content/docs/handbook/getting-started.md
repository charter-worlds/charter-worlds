---
title: Getting Started & Guided Tutorial
description: Install Charter Worlds, scaffold The Chapel Threshold Living RPG Showcase or pure 3DGS walkthrough, play both deterministic completion routes, tour Studio, and export your first playable world.
---

This guide takes you from zero to walking, editing, and exporting a multi-room 3D Gaussian Splatting RPG in under five minutes — completely offline (`$0.00`, zero API keys, zero external model downloads required).

> **Release Channels:** Stable `@latest` on npm is `0.12.0` (`npx charter-worlds`). To test the **`v1.0.0-rc.2`** release candidate during its stabilization soak, substitute `npx charter-worlds@next` for `npx charter-worlds`.

---

## Prerequisites

| Requirement | Version / Details | When Needed |
| :--- | :--- | :--- |
| **Node.js** | `>= 22.0.0` (tested on Node 22 LTS & Node 24 LTS) | Always (CLI, Studio, exports) |
| **Modern WebGL2 Browser** | Chromium, Firefox, or Safari / WebKit | Walking rooms in Studio or standalone Web Player |
| **Local Baking Toolchain** *(optional)* | Python `>= 3.10` + `facebook/map-anything-apache` + `ArthurBrussee/brush v0.3.0` + optional `pycolmap` & `ffmpeg` | Only when baking your own scans locally (`charter-worlds bake`); see [Local RTX & Colab Baking](../local-baking/) |
| **Voice Baking Peer** *(optional)* | `@mcptoolshop/voice-soundboard-core@^1.2.0` + Python Kokoro or loopback HTTP TTS | Only when generating `-18 LUFS` offline voice stems (`charter-worlds bake-voices`); see [Voices & Audio](../voices-and-audio/) |

---

## Step 1: Choose Your Starter Scaffold

`charter-worlds init <dir>` scaffolds a self-contained workspace under `<dir>/worlds/` in under a second. Pick whichever starting point fits your project:

| Scaffold Command | What Gets Created | Best For |
| :--- | :--- | :--- |
| `npx charter-worlds init ./my-world --demo --living` | ***The Chapel Threshold*** (`cloister-chapel-demo`): 3 rooms (`Cloister Courtyard` 3DGS → `Chapel Nave` 3DGS → `Crypt Threshold` 2D anchor), 4 NPCs, 7 synthesized MIT WebP standees & 2-frame props, 7 items (including 4 equippable pieces & 1 consumable), 1 multi-stage quest (`Cross the Crypt Threshold`), combat + peaceful parley | Exploring every Living Worlds RPG feature offline |
| `npx charter-worlds init ./my-walkthrough --demo` | 3-room pure 3DGS walkthrough (`20.4k–21.8k` thin-surfel `.spz` v3 rooms, 3D doorway portals, clues, zero RPG scripts) | Pure architectural walkthroughs (`0 B` RPG payload) |
| `npx charter-worlds@next init ./my-town --genre <gothic\|frontier\|scifi\|noir> --town --pretty` | Solvable 3-room starter town tailored to `gothic`, `frontier`, `scifi`, or `noir` lighting, Foley, and exits | Bootstrapping a multi-room genre town in one command |
| `npx charter-worlds init ./my-blank` | Clean 1-room starter project ready for your own `.spz`/`.ply` scan or `bake` output | Starting an original room or town from scratch |

Add `--force` to overwrite an existing project JSON inside `<dir>`, and `--json` for machine-readable init receipts (which is also the default stdout format).

---

## Step 2: Play *The Chapel Threshold* Locally

Scaffold the Living Showcase and boot the read-only local Player server on `http://127.0.0.1:4315`:

```bash
npx charter-worlds init ./my-world --demo --living
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world
```

> **Want to see the full 113k–128k dual-360° photogrammetric version first?** Launch **[The Chapel Threshold Live Showcase](../../demo/)** straight in your browser — it runs the exact same world logic overlaid with real Apache-2.0 baked `.spz` v3 rooms.

Once `http://127.0.0.1:4315` opens, click **Enter The Chapel Threshold**. Use **`WASD`** to walk, **Arrow keys** or **mouse drag** (`L` for FPS pointer-lock) to look, **`E`** to inspect/talk, **`I`** for your Bag & 5-Slot Equipment loadout, **`J`** for your Quest Journal, and **`M`** for the Fog-of-War Town Map.

### Walkthrough of Both Deterministic Completion Routes

*The Chapel Threshold* is designed to showcase two completely distinct, deterministic ways to complete the quest **`Cross the Crypt Threshold`**:

#### Shared Opening (Cloister Courtyard)

1. Walk to the **Lantern Pedestal** (2-frame animated `prop-strip`) and click it (or aim and press `E`). Claim the **Sanctified Lantern** (`tool` slot, `+2 Will`, uncommon) and see the pedestal switch to its empty visual state.
2. Open your **Bag (`I`)**, click **Equip** on **Sanctified Lantern** (notice your effective **Will** increases by `+2`), then close the drawer (`Esc`).
3. Inspect the **Courtyard Brazier** to recover the **Votive Seal** and ignite the brazier's lit prop frame.
4. Talk to **Brother Anselm** (`follower` companion, `player-party` faction) and choose **Present Votive Seal** (`1`) to unlock the **Chapel Nave** archway (`nave_key`) and pick up gear/supplies.
5. Talk to **Sister Mara** (`cloister-order` faction) to learn about the **Oathbound Sentinel** guarding the Crypt Threshold, then step through the **Chapel Nave** doorway portal.

#### Route A: Tactical Combat + Defeat Rewind Recovery

Use Route A to experience turn-based tactical combat, equipment bonuses, and non-bricking defeat recovery:

1. Inside **Chapel Nave**, approach or click **`[Confront]`** on the **Hollow Acolyte** (`aggressive` profile, `crypt-wardens` faction, `9 HP`) to enter the WCAG 2.1 AA **Encounter HUD**.
2. Use keyboard shortcuts **`1` Strike**, **`2` Guard** (recovers stamina even at `0` stamina), **`3` Reposition / Brace**, **`4` Use Item** (`Monastery Tonic`, `+6 HP`), or **`5` Disengage** (retreats cleanly to your `lastEntryPose` with a truce cooldown).
3. If your HP reaches `0`, the non-bricking **Defeat Overlay** offers two immediate choices without losing your run:
   - **`[1] Rewind Before Encounter`** — restores the exact pre-encounter autosave snapshot (`stateHash` identical to before combat began).
   - **`[2] Press On Wounded`** — recovers you at reduced HP with a wound status so the story keeps moving.
4. Equip **Warden's Mace** (`weapon`, `+3 Might`), **Cloister Hauberk** (`armor`, `+4 Max HP`), or **Vesper Charm** (`trinket`, `+2 Agility`, `+1 Will`, `+2 Max Stamina`), defeat the **Oathbound Sentinel** (`14 HP`, `defeatSetsFlag: "crypt_sentinel_cleared"`), descend into **Crypt Threshold**, and inspect the **Sealed Reliquary** to finish the quest.

#### Route B: `+2 Will` Skill Check + Abbot's Charter Peaceful Parley + Branching Epilogue

Use Route B to resolve the entire showcase without drawing blood — and witness NPC attitude & memory shifts:

1. With **Sanctified Lantern** equipped (`+2 Will`), click the **Vesper Altar** (`altar-ledger`) inside **Chapel Nave** and select **Decipher the Vesper Altar** (`Digit1`). Your `+2 Will` equipment modifier flows through `effectiveStat()`, passing the seeded `@mcptoolshop/roll` check to obtain the **Abbot's Charter**.
2. Approach the **Oathbound Sentinel** and open dialogue (`E` or click its `[Talk]` pin).
3. Select **Present Abbot's Charter** (`1`), then **Invoke the Abbot's Charter** (`1`). The `pacify-hostile` effect sets `crypt_sentinel_cleared`, clears combat hostility, and leaves the Sentinel standing visibly at peace while unlocking the **Crypt Threshold** exit.
4. Descend to **Crypt Threshold**, inspect the **Sealed Reliquary**, then return to **Cloister Courtyard** and talk to **Sister Mara** to report your peaceful passage and trigger the **mercy above iron** branching epilogue!
5. Open **Saves** (`#rpg-saves-btn`) and click **Copy CW1. Code** to export a portable, compressed `CW1.` save string that decodes byte-identically across Chromium, Firefox, WebKit, and Node.

---

## Step 3: Open and Edit in Authoring Studio

Stop `play` (`Ctrl+C`) and open the full authoring Studio on `http://127.0.0.1:4310`:

```bash
npx charter-worlds --data-dir ./my-world
```

A quick 60-second tour of the Studio workspace:

1. **Left Rail (`Town & Room Graph`):** Switch between `Cloister Courtyard`, `Chapel Nave`, and `Crypt Threshold`, add rooms/exits, or import/re-import a `world-forge` `.wfproject.json`.
2. **Center Stage (`WalkableStage`):** Walk the live 60 FPS WebGL2 room with `WASD` + mouse look (`R` resets pose), click projected 3D pins, or click **Play Mode** to test RPG rules live in-process.
3. **Right Inspector (`RoomInspector`):** Five focused tabs:
   - **Space:** Room name, scale, lighting, acoustic profile, and Foley notes.
   - **Cast & Rules:** Occupants, combat stats, AI profiles, factions, dialogue trees, items/equipment, quests, and voice stems.
   - **Anchors:** `.spz`/`.ply` uploads, `SplatTransform`, AABB crop, COLMAP pose import, `WalkGrid`, 3D portals, 3D character standees, and 3D multi-state props.
   - **Prompt:** Neural prompt compiler & optional `genie-4` / local worker controls.
   - **World:** Town-level RPG toggles, save persistence mode, and metadata.
4. **Topbar `Town Audit` & `Ctrl+K` Quick-Jump:** Runs all 5 polynomial verification passes (`< 5 ms`, also runnable headlessly via `charter-worlds audit`), pairs with `25`-step `Ctrl+Z` / `Ctrl+Shift+Z` Undo/Redo and `Ctrl+K` quick-jump search, and lets you click any diagnostic to jump straight to the exact room, occupant, item, dialogue node, or quest stage.

---

## Step 4: One-Command Export to Web or Game Engines

Ship your world directly from the workspace folder — enforcing commercial-safe SPDX license checks via `--commercial-only`:

```bash
# Static Web Player folder (GitHub Pages) + root-index.html .zip (itch.io)
npx charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Playable co-registered game-engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
npx charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
npx charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
npx charter-worlds export engine ./my-world --target ue5   --out ./ue5-pack   --commercial-only
npx charter-worlds export engine ./my-world --target gltf  --out ./gltf-pack  --commercial-only
```

---

## Building and Verifying from Source

Contributors developing Charter Worlds itself can run the full verification suite locally:

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

To run the full headless Playwright + `@axe-core/playwright` E2E suite (Studio authoring, 3DGS + `WalkGrid`, engine exports, two-route Living Showcase with 4-runtime `stateHash` parity, and dual-theme Handbook WCAG 2.1 AA audits):

```bash
./node_modules/.bin/playwright install chromium
npm run test:e2e
```

---

## Next Steps

- Ready to capture and bake your own real-world rooms? Continue to **[Local RTX & Colab Baking](../local-baking/)**.
- Want to align scans, carve `WalkGrid` collision, and link doorways? Jump to **[Spatial Studio, 3DGS Alignment & WalkGrid](../usage/)**.
- Ready to build NPCs, multi-state props, quests, and combat? Read **[Standees, Props, Dialogues & Quests](../living-worlds/)**.
