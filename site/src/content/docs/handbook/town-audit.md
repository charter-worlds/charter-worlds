---
title: Town Auditor & Complete 30-Code Diagnostics Catalog
description: How Charter Worlds' sub-5 ms 5-pass polynomial Town Auditor verifies reachability, item supply lattices, Tarjan SCC prop sinks, encounter feasibility, equipment tags, and witness attitudes — plus all 30 TownAuditFindingCode diagnostics with Studio click-to-focus remediation.
---

Before you ship a world to itch.io, GitHub Pages, or a game engine, **Town Audit** (`src/shared/town-audit.ts`) statically proves whether players can actually finish your world without hitting broken references, circular key locks, impossible fights, or unresolvable hostile chokepoints — running in **`< 5 ms`** with zero external calls and zero Zod runtime overhead.

Run it anywhere:
- **In Studio:** Click **`Town Audit`** in the top bar (every navigable finding includes a one-click **`Focus ...`** button powered by `src/client/audit-navigation.ts`).
- **On the CLI:** `charter-worlds bundle inspect ./my-world.cwbundle.tgz --json` prints the full `reachabilityAudit` receipt alongside asset licenses.
- **Programmatically:** Call `auditTownReachability(project)` directly against any `AuditTownProjectInput`.

---

## Inside the 5-Pass Polynomial Auditor

Rather than doing exponential state-space brute force, `auditTownReachability()` runs **five polynomial static passes** proven sound against random-walk fuzzing (`test/fuzz/pr12-combat-equipment-memory.fuzz.test.ts`):

| Pass | Algorithm & Scope | What It Catches |
| :--- | :--- | :--- |
| **Pass 1 — Referential & Structural Pre-Check** | Scans rooms, anchors, dialogues, props, quests, and `schemaVersion` | Orphan 3D anchors (`ORPHAN_HOTSPOT_ANCHOR`, `ORPHAN_OCCUPANT_ANCHOR`), broken IDs (`MISSING_DIALOGUE_REF`, `PROP_INVALID_REF`, `QUEST_INVALID_REF`), forward `1.<minor>.<patch>` schema advisory (`SCHEMA_NEWER_MINOR_VERSION`) |
| **Pass 2 — Joint Monotone Fixpoint + Item Supply Lattice** | Iterates reachable rooms, flags, items (`number \| 'inf'` supply lattice), dialogue nodes, prop states, quest stages, and defeated/pacified hostiles until convergence | Unreachable rooms (`DISCONNECTED_ROOM`), missing producers (`MISSING_FLAG_PRODUCER`, `MISSING_ITEM_PRODUCER`), circular flag locks (`CIRCULAR_FLAG_SOFTLOCK`), dead dialogue/prop/quest nodes, supply shortages (`INSUFFICIENT_ITEM_SUPPLY`, `SHARED_CONSUMABLE_CONTENTION`) |
| **Pass 3 — Pessimistic RNG, XOR Branch Ablation & Tarjan SCC** | Re-runs fixpoint under worst-case non-retryable dice failures; ablates mutually exclusive dialogue branches (`MAX_XOR_ABLATION_BRANCHES = 128`); runs Tarjan strongly-connected components on prop state machines | Unwinnable dice gates (`HARD_RNG_GATED_PROGRESSION`), mutex soft-locks (`CONJUNCTIVE_MUTEX_SOFTLOCK`), dead-end choice branches (`DEAD_END_CHOICE_BRANCH`), irreversible prop sinks (`PROP_IRREVERSIBLE_CRITICAL_SINK`, `IRREVERSIBLE_PROP_SINK_WARNING`) |
| **Pass 4 — Spatial `WalkGrid` & Conditional Hostile Chokepoints** | Runs 2D BFS across each room's 10 cm `WalkGrid` from `spawnPose` and every `entryPose` accounting for the `0.22 m` player capsule and solid NPC/prop radii, testing whether every portal, hotspot, and entry pose remains reachable | Unwalkable poses (`WALKGRID_UNWALKABLE_POSE`), raw `WalkGrid` barriers (`WALKGRID_PATH_UNREACHABLE`), solid non-hostile NPCs/props sealing corridors (`OCCUPANT_BLOCKS_WALKGRID_PATH`), unresolvable solid hostiles sealing required portals (`UNRESOLVABLE_HOSTILE_CHOKEPOINT`) |
| **Pass 5 — Combat Math, Equipment Tags & Witness Attitude Bounds** | Simulates player vs mandatory hostile encounter damage/HP bounds with reachable gear, checks `requiredTags` & equipped-item spend hazards, and computes reachable min/max 4-axis attitude intervals (`1e-4` quantized) | Unwinnable or overtuned fights (`MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER`, `OVERTUNED_MANDATORY_ENCOUNTER`), unreachable equipment tags (`UNREACHABLE_EQUIPMENT_REQUIREMENT`), equipped-only spend traps (`EQUIPPED_ITEM_CONSUMPTION_HAZARD`), impossible attitude gates (`UNREACHABLE_ATTITUDE_GATE`) |

`audit.solvable` is `true` when zero findings have `severity === 'error'`. Warnings (`warning`) and informational summaries (`info`) highlight balance risks or advisories without blocking export.

---

## Complete 30-Code `TownAuditFindingCode` Catalog

Every single code defined in `TownAuditFindingCode` (`src/shared/town-audit.ts`), its exact severity, cause, remediation, and where clicking **`Focus`** jumps inside Studio:

| Code | Severity | Pass | Meaning & Remediation | Studio Focus Target |
| :--- | :---: | :---: | :--- | :--- |
| `DISCONNECTED_ROOM` | `error` | 2 | Room cannot be reached from `startingRoomId` through obtainable flags/exits. Add an exit from a reachable room or fix the blocking exit's `requiresFlag`. | Room → `Space` tab |
| `MISSING_FLAG_PRODUCER` | `error` | 2 | A door, hotspot, dialogue, or quest requires a flag that no interactable, dialogue effect, prop transition, item use, or hostile defeat ever sets. Add a producer or fix the flag spelling. | Room → `Cast & Rules` tab |
| `CIRCULAR_FLAG_SOFTLOCK` | `error` | 2 | A flag has a producer, but every producer sits behind the flag itself (or an unbreakable cycle). Move one producer before the locked gate or add an alternate route. | Room → `Cast & Rules` tab |
| `DISCOVERY_FLAG` | `info` | Summary | Informational inventory of a discovery flag produced in the town (never blocks `solvable`). | Non-navigable info note |
| `ORPHAN_HOTSPOT_ANCHOR` | `warning` | 1 | A 3D `hotspotAnchors[id]` entry references an `interactableId` no longer present in `room.interactables`. Remove the stale pin or restore the interactable. | Room → `Anchors` tab |
| `ORPHAN_OCCUPANT_ANCHOR` | `warning` | 1 | A 3D `occupantAnchors[id]` entry references an `occupantId` no longer present in `room.occupants`. Remove the stale standee pin or restore the occupant. | Room → `Anchors` (or `Cast & Rules`) |
| `MISSING_DIALOGUE_REF` | `error` | 1 | An occupant or hotspot `rpgTrigger` points to a `dialogueId` missing from `project.rpg.dialogues`. Create the dialogue or clear the reference. | Room → `Cast & Rules` → Dialogue |
| `DEAD_DIALOGUE_NODE` | `warning` | 2 | A node in `dialogue.nodes` is unreachable from `entryNodeId` through valid choices/next links. Link it from a reachable choice or delete the unused node. | Room → `Cast & Rules` → Dialogue Node |
| `MISSING_ITEM_PRODUCER` | `error` | 2 | A choice, prop, or quest requires an `itemId` that is never granted in starting inventory, loot, dialogue, prop, or quest rewards. Add a reachable item grant. | `Cast & Rules` → Item / Dialogue |
| `INSUFFICIENT_ITEM_SUPPLY` | `error` | 2 | Total obtainable quantity of an item is strictly less than the `minCount` or consumption demand of a required gate. Increase item grants, add a renewable merchant (`initialSupply: 'inf'`), or lower `minCount`. | `Cast & Rules` → Item |
| `SHARED_CONSUMABLE_CONTENTION` | `warning` | 2 | Multiple distinct consumers compete for the same finite item pool, so spending it on one optional path could starve another. Add extra supply or make one check non-consuming. | `Cast & Rules` → Item |
| `UNREACHABLE_QUEST_STAGE` | `error` | 2 | A quest stage cannot be reached from the quest's initial stage through valid triggers or `nextStage` edges. Wire its predecessor trigger or remove the orphaned stage. | `Cast & Rules` → Quest |
| `QUEST_INVALID_REF` | `error` | 1 | A quest trigger or reward references a non-existent `itemId`, `zoneId`, `interactableId`, `stateId`, or `nextStage`. Fix the referenced ID. | `Cast & Rules` → Quest |
| `QUEST_UNOFFERABLE` | `error` | 2 | A quest with `activeFromStart: false` has no reachable `start-quest` effect anywhere in the town. Enable `activeFromStart` or add a reachable dialogue/prop `start-quest` effect. | `Cast & Rules` → Quest |
| `QUEST_UNCOMPLETABLE` | `error` | 2 | An offerable quest cannot reach a terminal completed stage under obtainable flags, items, rooms, and prop states. Ensure every required stage trigger is satisfiable. | `Cast & Rules` → Quest |
| `PROP_INVALID_REF` | `error` | 1 | A `PropStateMachine` references a missing `initialState`, `toState`, `itemId`, or invalid `spriteLayerIndex`. Repair the state machine definition. | Room → `Anchors` → Prop |
| `PROP_STATE_UNREACHABLE` | `warning` | 2 | A state inside `propMachine.states` can never be entered from `initialState`. Add a reachable transition or prune the unused state. | Room → `Anchors` → Prop |
| `PROP_IRREVERSIBLE_CRITICAL_SINK` | `error` | 3 | Tarjan SCC detects an irreversible prop state sink that permanently locks out a critical flag, item, or quest progression. Add a return transition or avoid putting critical rewards only on the bypassed branch. | Room → `Anchors` → Prop |
| `HARD_RNG_GATED_PROGRESSION` | `error` | 3 | Under pessimistic worst-case dice rolls, a non-retryable (`retryable: false`) `skillCheck` is the sole path to a critical room, flag, or quest stage. Set `retryable: true` or add a deterministic fallback path. | Room → `Cast & Rules` / Dialogue |
| `CONJUNCTIVE_MUTEX_SOFTLOCK` | `error` | 3 | A single gate simultaneously requires outcomes from mutually exclusive dialogue branches (ablation check). Allow either branch to satisfy the gate or expose both choices cleanly. | `Cast & Rules` → Dialogue Node |
| `DEAD_END_CHOICE_BRANCH` | `warning` | 3 | Taking an irreversible dialogue choice permanently forecloses a later optional reward or quest branch without warning. Add an alternate path or make the branch repeatable. | `Cast & Rules` → Dialogue Node |
| `IRREVERSIBLE_PROP_SINK_WARNING` | `warning` | 3 | Tarjan SCC identifies an irreversible prop state sink affecting non-critical/optional interactions. Verify the one-way state change is intentional. | Room → `Anchors` → Prop |
| `OCCUPANT_BLOCKS_WALKGRID_PATH` | `error` | 4 | A solid occupant's `collisionRadiusMeters` plus the `0.22 m` player capsule seals off a `WalkGrid` corridor between spawn and a required portal or interactable. Nudge the standee aside, lower its radius, or widen the `WalkGrid` with a Walk Bridge. | Room → `Anchors` (or `Cast & Rules`) |
| `WALKGRID_UNWALKABLE_POSE` | `error` | 4 | The room `spawnPose` or an `entryPose` has no walkable `WalkGrid` cell within `1.5 m`, trapping the player on spawn or room entry. Move the pose onto walkable floor or widen the `WalkGrid`. | Room → `Anchors` tab |
| `WALKGRID_PATH_UNREACHABLE` | `error` | 4 | Raw `WalkGrid` geometry has no connected walkable path between `spawnPose` or an `entryPose` and a portal, hotspot, or `entryPose`. Connect the `WalkGrid` floor or reposition the anchor onto the walkable region. | Room → `Anchors` tab |
| `UNRESOLVABLE_HOSTILE_CHOKEPOINT` | `error` | 4 | A solid hostile seals a required `WalkGrid` path and cannot be defeated or pacified with reachable resources. Make the encounter winnable, add a `pacify-hostile` route, or give players room to pass. | Room → `Anchors` (or `Cast & Rules`) |
| `MATHEMATICALLY_IMPOSSIBLE_ENCOUNTER` | `error` | 5 | A mandatory hostile's stats/HP exceed the maximum possible damage/survivability achievable by the player with all reachable equipment and consumables. Lower enemy `combatStats` or place stronger reachable gear/healing earlier. | Room → `Cast & Rules` → Combatant |
| `OVERTUNED_MANDATORY_ENCOUNTER` | `warning` | 5 | A mandatory encounter is mathematically winnable only under near-perfect rolls or full resource exhaustion. Tune enemy `maxHp`/`might` or provide an additional consumable or parley route. | Room → `Cast & Rules` → Combatant |
| `UNREACHABLE_EQUIPMENT_REQUIREMENT` | `error` | 5 | An equippable item specifies `requiredTags` that the player can never obtain, making the gear unusable. Grant the tag or remove the unreachable requirement. | `Cast & Rules` → Item |
| `EQUIPPED_ITEM_CONSUMPTION_HAZARD` | `warning` | 5 | An equippable item is also consumed by a barter trade or prop transition, and the player can obtain only 1 copy (triggering `blockedEquippedOnly` unless unequipped first). Increase supply or use a separate quest token item. | `Cast & Rules` → Item |
| `UNREACHABLE_ATTITUDE_GATE` | `error` | 5 | A dialogue condition (`minAttitude` / `maxAttitude`) requires a quantized `trust`/`fear`/`admiration`/`familiarity` score outside the mathematically reachable `[min, max]` interval from all reachable attitude deltas & witness events. Lower the threshold or add reachable attitude-shifting choices. | `Cast & Rules` → Dialogue Node |
| `SCHEMA_NEWER_MINOR_VERSION` | `warning` | 1 | Project `schemaVersion` is a newer supported `1.<minor>.<patch>` (e.g. `1.1.0`) opened in a `1.0.x` reader. Unknown additive fields are preserved losslessly on save, and `solvable` stays unaffected — upgrade Charter Worlds to edit new minor-version features. | Project / World metadata |

---

## Commercial SPDX License Auditing (`--commercial-only` & `--strip-nc`)

Alongside reachability auditing, every export target (`.cwbundle.tgz`, standalone Web Player, and all 4 multi-engine targets) audits SPDX provenance across **anchors, splats, character standees, prop sprites, and voice stems**:

- **Commercial-Safe Licenses (`commercialUseAllowed: true`):** `CC0-1.0`, `MIT`, `Apache-2.0`, `BSD-3-Clause`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `UNSPECIFIED` (user-authored original art).
- **Non-Commercial Licenses (`commercialUseAllowed: false`):** `CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0` (e.g. local FlashWorld R&D outputs).

| Export Mode | CLI Flag / Query Param | Behavior When an NC Asset Exists |
| :--- | :--- | :--- |
| **Default (Local / R&D)** | *(none)* | Includes all assets and records provenance in manifests |
| **Strict Commercial Gate** | `--commercial-only` (`?commercialOnly=1`) | Fails cleanly with `NON_COMMERCIAL_ASSET` (CLI exit `1` / HTTP `409`) naming every offending room and asset |
| **Auto-Strip Non-Commercial** | `--commercial-only --strip-nc` (`?commercialOnly=1&stripNc=1`) | Omits NC assets cleanly from the exported archive and logs every stripped file in `omittedAssets[]` |
