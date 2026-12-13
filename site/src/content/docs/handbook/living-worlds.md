---
title: Characters, Standees, Props, Dialogues & Quests
description: Populate 3DGS rooms with floor-snapped 1/4/8-direction dilated WebP standees, multi-state 1-8 frame prop-strip machines, branching dialogue trees, seeded @mcptoolshop/roll checks, consumables, merchant barter-swap, and out-of-order reconciled quests.
---

Turn static 3D Gaussian Splatting spaces into interactive Living Worlds without leaving Studio (`127.0.0.1:4310`). Every character, multi-state prop, dialogue tree, item, and quest runs identically in Studio Play Mode and in the standalone Web Player's lazy `@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7` runtime.

---

## Floor-Snapped 3D Character Standees

Open **RoomInspector → Anchors → 3D Characters & Standees** (`CharacterAuthoringPanel`) to place any room occupant into 3D space:

1. Walk to where the character should stand and click **`[Place Character Ahead]`**. Studio places the occupant `2.0 m` in front of the camera, snaps its foot `Y` directly to `sampleWalkGridFloorY()`, and orients `facingYawDeg` toward the player.
2. Upload PNG, WebP, or JPEG art (`<= 4 MiB`) and select the sprite layout:

| Standee Kind | Frames | Horizontal Layout | Typical Use |
| :--- | :---: | :--- | :--- |
| `cutout-1dir` | `1` | Single front-facing cutout | Quick NPC silhouettes, paintings, statues |
| `turnaround-4dir` | `4` | Front · Right · Back · Left (`widthPx % 4 === 0`) | Crisp 4-angle RPG characters |
| `turnaround-8dir` | `8` | 8 compass angles (`widthPx % 8 === 0`) | Smooth full-orbit 3DGS walk-around characters |

### Straight-RGBA Border Dilation & WebGL2 Rendering

- **Zero Dark Halos:** `src/server/sprite-codec.ts` dilates opaque RGB pixels outward into transparent border texels on **straight RGBA** (`premultipliedAlpha: false`) and compresses strictly to `<= 128 KiB` WebP. Doing dilation in straight alpha prevents dark linear-filtering fringes when WebGL2 blends standees against bright stone or candlelit fog.
- **Bucket-Interleaved `TEXTURE_2D_ARRAY` (`standee-pass.ts`):** All room standees and prop sprites render in a single lazy WebGL2 pass (`5.20 KiB` gz9) depth-interleaved with your 3DGS splats so characters properly occlude behind pillars and doorways.
- **Spatial Physics & Sightlines:**
  - **Dynamic Circle Slide (`collisionRadiusMeters`, default `0.30 m`):** Solid characters push the player capsule smoothly around them (`solid: true`) without hard snagging.
  - **Talk Radius (`interactRadiusMeters`, default `1.8 m`):** Displays the projected `[Talk]` / `[Confront]` pin once within reach.
  - **2D DDA `WalkGrid` Line-of-Sight Dimming:** Pins behind opaque `WalkGrid` walls automatically dim and yield reticle priority so you never talk to an NPC through solid masonry.
- **Rigid Co-Transform:** Editing `SplatTransform` updates placed `occupantAnchors` via `ΔM` automatically.
- **SPDX License Provenance:** Tag every uploaded sprite with its SPDX license (`CC0-1.0`, `MIT`, `Apache-2.0`, `CC-BY-4.0`, `CC-BY-NC-SA-4.0`, etc.) so `--commercial-only` exports stay auditable.

---

## Multi-State 3D Props & `prop-strip` Sheets

Any pinned 3D hotspot (`hotspotAnchors[interactableId]`) can act as either a simple lore/clue plaque or a full **Prop State Machine** (`PropMachineAuthoringPanel`):

1. Enable **Prop State Machine** on a hotspot and upload a **`1–8` frame `prop-strip`** WebP/PNG/JPEG (`POST /api/projects/:id/rooms/:roomId/hotspots/:interactableId/sprite?kind=prop-strip&frameCount=<1..8>`). `sprite-codec.ts` enforces exact horizontal frame alignment (`widthPx % frameCount === 0`), applies straight-RGBA border dilation, and compresses `<= 128 KiB`.
2. Define discrete **`states[]`** (`initialState` plus each state's `id`, `label`, `visible`, `spriteLayerIndex`, and optional `collisionRadiusMeters`):
   - **Dynamic Per-State Collision & Radial Push-Out:** A closed iron gate or pedestal can start solid (`collisionRadiusMeters: 0.45`) and switch to `0` (`visible: false` or open frame) when unlocked; if a transition activates a solid radius where the player stands, `walk-grid-runtime.ts` pushes the player radially onto the nearest walkable cell.
   - **Ghost-Chip Suppression (`suppressPin`):** When a prop transitions to a terminal invisible state (`visible: false`) with zero available transitions, the runtime sets `suppressPin: true` so dead interactable chips disappear cleanly from the HUD.
3. Define **`transitions[]`** between states with optional:
   - `requiresItems`, `consumesItems`, `requiresFlags`,
   - `setsFlag`, `grantsItems`,
   - seeded `@mcptoolshop/roll` `skillCheck` (`expression`, `dc`, `retryable`).

If a hotspot has exactly one available transition with no conflicting choice, clicking or pressing `E` triggers it smoothly; when multiple transitions exist (or a locked option should be shown with its reason, e.g. *Requires: Abbey Sigil*), the WCAG 2.1 AA **Prop Choice Drawer** opens automatically (`Digit1..9` to pick, `Esc` to close).

---

## Branching Dialogues & Seeded `@mcptoolshop/roll` Checks

Enable **`Enable in-browser RPG runtime & dialogue drawers`** in **RoomInspector → World**, then author dialogue trees under **Cast & Rules → DialogueAuthoringPanel**. Charter Worlds embeds the canonical `@ai-rpg-engine/content-schema` dialogue AST directly inside `project.rpg.dialogues[]`:

```json
{
  "id": "dlg-oathbound-sentinel",
  "speakers": ["oathbound-sentinel"],
  "entryNodeId": "challenge",
  "nodes": {
    "challenge": {
      "id": "challenge",
      "speaker": "Oathbound Sentinel",
      "text": "None descend to the crypt without the Abbot's seal.",
      "choices": [
        {
          "id": "present-charter",
          "text": "Present the Abbot's Charter",
          "nextNodeId": "parley",
          "condition": {
            "type": "has-item",
            "params": { "itemId": "abbots-charter", "minCount": 1 }
          }
        },
        {
          "id": "persuade-sentinel",
          "text": "Appeal to the ancient oath (Will check)",
          "nextNodeId": "parley",
          "skillCheck": {
            "expression": "2d6+will",
            "dc": 10,
            "retryable": true
          }
        }
      ]
    },
    "parley": {
      "id": "parley",
      "speaker": "Oathbound Sentinel",
      "text": "The charter holds. You may descend to the Crypt Threshold in peace.",
      "effects": [
        {
          "type": "pacify-hostile",
          "params": { "entityId": "oathbound-sentinel" }
        },
        {
          "type": "set-global",
          "params": { "key": "crypt_sentinel_cleared", "value": true }
        }
      ]
    }
  }
}
```

### Dialogue & Skill-Check Authoring Rules

- **Conditional Text Blocks:** `node.text` accepts either a plain string or an array of `{ text, condition }` blocks so NPCs react naturally to flags, quest stages, items, or NPC attitude thresholds.
- **Seeded Deterministic Dice (`@mcptoolshop/roll@2.1.7`):** Skill checks evaluate expressions like `2d6+will` or `1d20+agility` using your active **effective stat** (base stat + equipped slot modifiers via `effectiveStat()`) against the deterministic session RNG stream.
- **Retryable vs One-Shot Checks:** Setting `retryable: false` locks a failed choice permanently for that run. If a critical progression flag or room depends exclusively on a non-retryable RNG check with no alternate route, **Town Audit** flags `HARD_RNG_GATED_PROGRESSION` immediately!

---

## Items, Consumables & Transactional `barter-swap`

Author items under **Cast & Rules → Items & Quests** (`ItemsAndQuestsPanel`):

### Consumables (`usable`)

Give an item a `usable` block to compile it into an `inventory-core` `ItemEffect` usable from the **Bag (`I`)** drawer or the **Encounter HUD (`4`)**:

| Field | Type | Behavior |
| :--- | :--- | :--- |
| `consumeOnUse` | `boolean` (default `true`) | Decrements item count on use when `true`; reusable tool when `false` |
| `resourceDeltas` | `{ hp?, stamina? }` | Modifies vitals (clamped to `[0, maxHp]` / `[0, maxStamina]`) |
| `setsFlag` | `SafeFlagId` | Sets a boolean world discovery/progression flag on use |
| `addGlobal` | `{ key, delta, max? }` | Increments a numeric world global counter up to an optional ceiling |
| `requiresRoomId` | `string` | Restricts use to a specific room (UI disables the button with a clear room hint elsewhere) |
| `useText` | `string` | Narration message displayed in the Bag drawer or Combat log |

### Transactional Merchant `barter-swap`

Build reliable merchants and item exchanges inside dialogue choices without risk of partial failure or inventory duplication:

- **Quantity-Aware Gates:** Guard the choice with `condition: { type: "has-item", params: { itemId: "votive-seal", minCount: 2 } }`.
- **Atomic Swap Effect:** Attach `{ type: "barter-swap", params: { takeItemId: "votive-seal", takeCount: 2, giveItemId: "wardens-mace", giveCount: 1 } }` (verifies spendable unequipped stock before subtracting `takeItemId` and granting `giveItemId` atomically).
- **Stock Caps (`maxPurchases`):** Limit finite merchant stock per choice (`maxPurchases: 1..999`; items marked `unique: true` default automatically to `maxPurchases: 1`). Once exhausted, the choice shows `Sold out` in the Dialogue Drawer.

---

## Multi-Stage Quests & Out-of-Order Reconciliation

Author quests under **Cast & Rules → Items & Quests** (`project.rpg.quests[]`):

- **Activation:** Mark `activeFromStart: true` for opening quests (like *Cross the Crypt Threshold*), or activate dynamically via dialogue/prop effects (`start-quest`).
- **Stage Trigger Events:** Each stage listens for one or more deterministic triggers:
  - `flag-set` (`params: { flag: "nave_key" }`)
  - `item-acquired` (`params: { itemId: "abbots-charter" }`)
  - `zone-entered` (`params: { zoneId: "crypt-threshold" }`)
  - `prop-state-changed` (`params: { roomId: "cloister-courtyard", interactableId: "courtyard-brazier", stateId: "lit" }`)
- **Out-of-Order Reconciliation (`charter.quest.reconcile`):** Players love exploring out of sequence — picking up a key or clearing a shrine *before* talking to the quest giver. Whenever a quest starts or advances, Charter Worlds runs `charter.quest.reconcile` (bounded cleanly at `MAX_CASCADE = 8` stage hops to prevent infinite loops), checking current flags, inventory, room occupancy, and prop states so already-satisfied stages auto-complete deterministically and grant their rewards.
- **Quest Journal (`J`):** Displays active, completed, and failed quests, stage objectives, and counted progress badges (e.g. `1 / 2`) in a WCAG 2.1 AA drawer.
