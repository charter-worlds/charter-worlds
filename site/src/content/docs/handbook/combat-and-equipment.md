---
title: Combat, Cognition, 5-Slot Equipment & Campaign Memory
description: Author tactical encounters, faction-safe cognition-core AI profiles, 10 Hz WalkGrid LOS aggro triggers, defeat rewind recovery, pacify-hostile parley, 5-slot equipment loadouts, and dual-bounded campaign-memory witness attitudes.
---

Charter Worlds integrates `@ai-rpg-engine/modules` (`combat-core`, `cognition-core`), `@ai-rpg-engine/equipment`, and `@ai-rpg-engine/campaign-memory` (`@4.1.0`) into a pure, deterministic, browser+Node tactical system (`src/shared/rpg-combat.ts` & `src/shared/rpg-session.ts`) — complete with 5-pass static encounter & attitude verification before you ship.

---

## Authoring Combatants & Encounter Triggers

Select any occupant in **RoomInspector → Cast & Rules** to configure combat readiness:

| Field | Schema Type / Range | Effect at Runtime |
| :--- | :--- | :--- |
| `role` | `'npc' \| 'hostile' \| 'companion'` | `'hostile'` joins enemy side; `'companion'` fights alongside the player; `'npc'` is a non-combatant |
| `faction` | `string` (e.g. `crypt-wardens`, `player-party`, `cloister-order`) | Entities sharing an allied faction never friendly-fire (`affiliationOf === 'ally'`) |
| `aiProfile` | One of 7 profiles (table below) | Controls tactical intent selection each combat round via `cognition-core` |
| `combatStats` | `{ maxHp: 1..9999, maxStamina: 0..999, might: 0..100, agility: 0..100, will: 0..100 }` | Base vitals and stats (`might` = damage, `agility` = accuracy/disengage, `will` = guard/morale) |
| `engageOnEntry` | `boolean` | Immediately opens the Encounter HUD when the player enters the room (if hostile is alive & not pacified) |
| `aggroRadiusMeters` | `number` (meters) | Evaluated at **`10 Hz`** via 2D `WalkGrid` DDA line-of-sight; triggers encounter only when within radius AND unobstructed by walls |
| `defeatSetsFlag` | `SafeFlagId` | Automatically sets this world flag when the hostile is defeated (e.g. `crypt_sentinel_cleared`) |
| `lootItemIds` | `string[]` | Items automatically granted to the player upon encounter victory |

### Three Ways an Encounter Starts

1. **Opt-In `[Confront]` vs Talk-First:**
   - A hostile **without** `dialogueId` (like *Hollow Acolyte*) presents an immediate **`[Confront]`** pin in the 3D scene.
   - A hostile **with** `dialogueId` (like *Oathbound Sentinel*) opens its **Dialogue Drawer first** so you can negotiate, inspect, or invoke peaceful parley — while dialogue choices or a direct `[Confront]` action can escalate to combat.
2. **Room Entry Ambush (`engageOnEntry: true`):** Triggers on room arrival unless already defeated, pacified, or inside an active post-retreat truce.
3. **`10 Hz` Line-of-Sight Aggro (`aggroRadiusMeters`):** While walking a 3DGS room, `walk-grid-runtime.ts` casts a 2D DDA ray across the 10 cm `WalkGrid` at `10 Hz`. Pillars and doorways physically break aggro sightlines!

---

## Faction-Safe `cognition-core` AI Profiles

Charter Worlds registers **7 deterministic `IntentProfile` behaviors** (`CHARTER_INTENT_PROFILES` in `src/shared/rpg-combat.ts`), replacing upstream `aggressiveProfile`'s generic enemy tag check with `isCombatHostileTo()` so multi-enemy rooms **never friendly-fire** and peaceful town NPCs are never attacked:

| `aiProfile` | Tactical Behavior | Best Used For |
| :--- | :--- | :--- |
| `aggressive` *(faction-safe override)* | Presses attacks (`priority 80 + suspicion*0.2`), guards when wounded (`hp < 40%` & low morale), disengages/guards when morale collapses (`<= 30 - willShift`) | Raiders, zealots, ambushers (e.g. *Hollow Acolyte*) |
| `territorial` | Holds ground defensively around its post and punishes intruders who close in | Crypt guardians, gatekeepers (e.g. *Oathbound Sentinel*) |
| `calculating` | Weighs target status (`GUARDED`, `EXPOSED`, `OFF_BALANCE`) and stamina before striking | Duelists, tacticians, captains |
| `cautious` | Favors `Guard` and measured counterattacks when threatened | Watchmen, armored sentries |
| `cowardly` | Always attempts `Disengage` whenever an exit exists, `Guard` when cornered, idles peacefully alone; never initiates attacks | Scavengers, informants, frightened bystanders |
| `follower` | Supports the player party and engages threats targeting allies | Companions (e.g. *Brother Anselm*) |
| `passive` | Non-combatant observer; never initiates hostile actions | Townsfolk, merchants, quest givers (e.g. *Sister Mara*) |

> **`isCombatHostileTo()` Isolation Guarantee:** Returns `false` whenever `actor.id === target.id`, either actor carries the `'pacified'` tag, `affiliationOf(actor, target) === 'ally'`, or either actor is a non-combatant (`role: 'npc'`). Hostiles strictly target player/companion entities and never each other.

---

## Tactical Combat Rounds & Deterministic Formulas

When an encounter opens, the WCAG 2.1 AA **Encounter HUD** binds hotkeys `1–5` (plus clickable buttons) to deterministic round actions powered by `createCharterCombatFormulas()` (`withEngagement()`):

| Key | Action (`verb`) | Mechanics & Formula |
| :---: | :--- | :--- |
| **`1`** | **Strike** (`attack`) | Hit chance `clamp(50 + atkAgility*5 - tgtAgility*3, 5, 95)%`; base damage `max(1, atkMight)` using `effectiveStat()` |
| **`2`** | **Guard** (`guard`) | Reduces incoming damage by `clamp(50% + max(0, (will - 3) * 3%), 50%, 75%)` and grants **0-stamina breath recovery** so players can never stamina-lock |
| **`3`** | **Reposition / Brace** (`reposition` / `brace`) | `Reposition` can outflank a foe (`EXPOSED` status); `Brace` stabilizes posture against heavy strikes |
| **`4`** | **Use Item** (`use`) | Consumes an eligible `usable` item from your bag (e.g. *Monastery Tonic* `+6 HP`) as your round action |
| **`5`** | **Disengage** (`disengage`) | Escape chance `clamp(40 + agility*5 + will*2, 15, 90)%`; failure leaves you briefly `EXPOSED`; success triggers anti-cheese reset + truce |

### Anti-Cheese Retreat & `lastEntryPose` Truce

Disengaging cleanly from an encounter prevents both soft-locks and "chip damage + flee" exploits:
- Hostile combatants restore their encounter posture and clear transient combat statuses (`TRANSIENT_COMBAT_STATUS_IDS`: `GUARDED`, `OFF_BALANCE`, `EXPOSED`, `FLEEING`, `ENGAGED`, `PROTECTED`, `BACKLINE`, `ISOLATED`) while preserving equipped items and persistent world flags.
- Your 3D camera returns smoothly to `lastEntryPose` with a temporary truce window so `engageOnEntry` or `aggroRadiusMeters` does not immediately trap you on the very next frame.

---

## Non-Bricking Defeat Recovery & `pacify-hostile` Parley

### Defeat Recovery (Never Loses Your Run)

If player HP hits `0`, the **Defeat Overlay** gives two explicit, deterministic choices:

- **`[1] Rewind Before Encounter`:** Hydrates the exact pre-encounter autosave snapshot automatically captured at encounter start (restoring identical vitals, inventory, pose, and `stateHash`).
- **`[2] Press On Wounded`:** Emits `charter.player.revived`, clears transient combat statuses, revives the player at partial HP with a wound status, and drops you back into exploration so you can heal, gear up, or pursue an alternate route.

### Peaceful Resolution (`pacify-hostile`)

Dialogue choices can resolve hostile guardians without violence using `{ "type": "pacify-hostile", "params": { "entityId": "<id>" } }`:

| Resolution Path | World Visibility | `WalkGrid` Blocking | Hostility | Flag Grant |
| :--- | :--- | :--- | :--- | :--- |
| **Combat Defeat** | Standee hidden (`defeated: true`) | Solid collider removed | Inactive | Automatic via `defeatSetsFlag` + `lootItemIds` |
| **Peaceful Parley (`pacify-hostile`)** | **Standee remains visible at peace** (`pacified: true`) | Unblocked / peaceful passage | Permanent peace (`tags: ['pacified']`) | Explicit via dialogue `set-global` effect (e.g. `crypt_sentinel_cleared`) |

---

## 5-Slot Equipment System (`@ai-rpg-engine/equipment`)

Items can include a strict `equipment` specification (zero unenforced `grantedTags` / `grantedVerbs` — rejected by strict schema validation):

- **5 Slots (`EQUIPMENT_SLOT_ORDER`):** `weapon`, `armor`, `accessory`, `tool`, `trinket`
- **4 Rarities:** `common`, `uncommon`, `rare`, `relic`
- **Modifiers:** `statModifiers` (`might`, `agility`, `will`, each `-50..50`) and `resourceModifiers` (`maxHp` `-500..500`, `maxStamina` `-100..100`), plus optional `requiredTags[]`.

### `effectiveStat()` & `hasItemPossessed` vs `hasItemSpendable`

1. **Unified Stat Pipeline:** Equipping an item in the **Bag (`I`)** drawer applies an `equipped-*` modifier read automatically by `resolveEntityCombatStat()` → `effectiveStat()`. Your `+2 Will` from *Sanctified Lantern* boosts dialogue/prop skill checks, guard mitigation, and disengage odds identically.
2. **Possessed vs Spendable Protection:**
   - **Non-consuming checks** (`has-item` condition, quest `item-acquired`) check **`hasItemPossessed`** (bag + equipped slots). You do not need to unequip your lantern to prove you own it.
   - **Consuming actions** (barter `takeItemId`, prop `consumesItems`, consumable `use`) check **`hasItemSpendable`** (unequipped bag copies only). If your only copy is equipped, the UI blocks consumption cleanly with `blockedEquippedOnly: true` ("Unequip first"), and **Town Audit** flags risky designs with `EQUIPPED_ITEM_CONSUMPTION_HAZARD`.

---

## Dual-Bounded `campaign-memory` & Witness Attitudes

`@ai-rpg-engine/campaign-memory` records player deeds, dialogue outcomes, combat victories, and peaceful parleys across a 4-axis relationship model (`trust`, `fear`, `admiration`, `familiarity`), bounded strictly so save snapshots never grow unbounded over long play sessions (`trimCampaignMemoryBounds()`):

- **Hard Caps:**
  - `CampaignJournal` records: **`<= 250`** (`MAX_CAMPAIGN_JOURNAL_RECORDS = 250`, preserving the newest records and monotonic `cr_<N>` tail ID).
  - Per-NPC `NpcMemoryBank` fragments: **`<= 128`** (`MAX_NPC_MEMORY_BANK_ENTRIES = 128`, trimming oldest/lowest-salience fragments while preserving cumulative 4-axis relationships verbatim).
- **`1e-4` Quantized Attitude Gates (`ATTITUDE_QUANT_SCALE = 10_000`):** All `minAttitude` / `maxAttitude` conditions quantize floating-point values to `Math.round(v * 10_000)` integer ticks before comparison, guaranteeing IEEE-754 drift (e.g. `0.7 - 0.4 = 0.29999999999999993`) never fails a `>= 0.3` gate across engines.
- **Disposition Badges (`deriveNpcDisposition()`):** Shown live on the WCAG 2.1 AA **Disposition Pill** whenever an NPC has non-neutral sentiment:

| Disposition Badge | Quantized Threshold Rule |
| :--- | :--- |
| **`Feared`** | `fear >= 0.50` (`quantizeAttitude(fear) >= 5000`) |
| **`Friendly`** | `trust >= 0.25` (`quantizeAttitude(trust) >= 2500`) |
| **`Wary`** | `trust <= -0.15` (`quantizeAttitude(trust) <= -1500`) |
| **`Neutral`** | Otherwise |
