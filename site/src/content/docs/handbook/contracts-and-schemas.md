---
title: Frozen v1.0 Contracts, Schemas & SemVer Policy
description: All five frozen Charter Worlds 1.x contracts — forward-tolerant WalkWorldProject 1.x schema preservation, cw_schema_version 1.0 exports, byte-reproducible .cwbundle.tgz, closed .cwsave.json & CW1. envelopes, public TypeScript exports & CLI exit codes, and 4-runtime stateHash determinism.
---

Charter Worlds locks **five durable contracts** for the `1.x` release line so creators, engine integrators, and players can upgrade across `1.x` minor and patch releases without breaking saved projects, player save codes, or game-engine import scripts.

---

## The Five Frozen `1.x` Contracts

### 1. `WalkWorldProject` (`1.x` Forward-Tolerant Authoring Schema)

Defined in `src/shared/schema.ts` & `src/shared/living-schema.ts` and validated via `parseWalkWorldProject()`:

- **Accepted `schemaVersion` Range (`SUPPORTED_PROJECT_SCHEMA_VERSION_RE`):** Reads legacy `0.9.x`, `0.10.x`, `0.11.x`, `0.12.x` projects and **all `1.<minor>.<patch>`** projects (`CURRENT_PROJECT_SCHEMA_VERSION = "1.0.0"`). Opening a `1.<minor>.<patch>` project with `minor > 0` in a `1.0.x` reader emits a non-blocking `SCHEMA_NEWER_MINOR_VERSION` warning in Town Audit (`solvable` remains unaffected). Opening `>= 2.0.0` fails cleanly with an actionable upgrade message.
- **Lossless Prototype-Safe Unknown-Key Preservation:** Authored project records (`WalkWorldProjectSchema`, `RoomNodeSchema`, `RoomOccupantSchema`, `HotspotAnchor3DSchema`, `OccupantAnchor3DSchema`, `RpgItemDefinitionSchema`, `RpgQuestDefinitionSchema`, `ProjectRpgConfigSchema`) use `.passthrough().superRefine(validatePassthroughExtensionKeys)` paired with pre-parse `assertNoForbiddenObjectKeys()`:
  - Unknown future `1.x` additive fields round-trip **losslessly** through `ProjectStore` and `.cwbundle.tgz`!
  - Prototype-pollution keys (`__proto__`, `constructor`, `prototype`) are strictly rejected at **every depth**.
  - Unknown extension payloads are hard-capped at **`<= 65,536` bytes (`64 KiB`)** aggregate across the project (`PROJECT_UNKNOWN_KEYS_MAX_BYTES`) and **`<= 12` nesting depth** (`PROJECT_UNKNOWN_KEYS_MAX_DEPTH`).
- **Canonical `equipment` vs Legacy Item Fields:** For `1.x` equipment loadouts, `item.equipment` (`EquipmentSpecSchema`, strictly `.strict()` with `slot`, `rarity`, `statModifiers`, `resourceModifiers`, `requiredTags`) is the sole runtime-enforced equipment specification. Top-level legacy compatibility fields (`item.slot`, `item.rarity`, `item.statModifiers`, `item.resourceModifiers`, `item.grantedTags`, `item.grantedVerbs`) remain tolerated for `v0.10`–`v0.11` backward compatibility only and are not enforced as Phase 12 equipment specs.

### 2. Multi-Engine Asset Pack Contract (`cw_schema_version: "1.0"`)

- Frozen in `src/shared/glb-writer.ts` and `src/server/engine-exporter.ts` (see exact tables in [Multi-Engine Export Guide](../engine-exports/)).
- All `1.x` releases guarantee backward-compatible **additive-only** evolution of `room.collision.glb` `CW_*` node extras (snake_case combat keys on `CW_Occupant_*`) and `world.cw.json` (`formatVersion: 1`, `cwSchemaVersion: "1.0"`, camelCase keys).

### 3. Byte-Reproducible `.cwbundle.tgz` Archive Format

- Defined in `src/server/tar-bundle.ts` with strictly closed `BundleManifestSchema` (`.strict()`).
- Deterministic entry ordering (UTF-16 code-unit sort), zeroed timestamps (`mtime = 0`), fixed POSIX USTAR headers, regular-file-only tar entries (rejects symlinks, hardlinks, FIFOs, device nodes, and path traversal), per-file SHA-256 verification, and hard `128 MiB` compressed / `256 MiB` decompressed gzip-bomb caps.
- Exporting the same project twice produces byte-identical `.cwbundle.tgz` SHA-256 digests.

### 4. Strictly Closed `.cwsave.json` & `CW1.` Save Envelope

Defined in `src/shared/snapshot-codec.ts` (`SNAPSHOT_SCHEMA_VERSION = "1.0.0"`, `SNAPSHOT_KIND = "charter-worlds-rpg-save"`, `SNAPSHOT_CLIPBOARD_PREFIX = "CW1."`):

```json
{
  "schemaVersion": "1.0.0",
  "kind": "charter-worlds-rpg-save",
  "worldId": "cloister-chapel-demo",
  "contentPackHash": "1b9a0a5f0c35ff6a41873de2d3164a2ad95a58433ec0ee029a43e392d8b38ffb",
  "savedAt": "2026-12-13T00:00:00.000Z",
  "roomId": "crypt-threshold",
  "pose": {
    "position": [0, 1.65, 0],
    "yawDeg": 0,
    "pitchDeg": 0
  },
  "engineState": {},
  "stateHash": "c3476d44d86812678a092cc38241a94b",
  "propStates": {
    "cloister-courtyard:courtyard-brazier": "lit"
  },
  "inspectedHotspots": ["sealed-reliquary"]
}
```

Unlike authored `1.x` project files, untrusted runtime envelopes (`.cwsave.json`, `CW1.`, `.cwbundle.tgz` manifests, and Studio HTTP/WS payloads) are **strictly closed** — unknown keys are rejected, and `snapshot-codec.ts` enforces hard bounds:

| Envelope Limit | Hard Constant | Error Code on Violation |
| :--- | :---: | :--- |
| Max JSON payload | `512 KiB` (`524,288 B`) | `SNAPSHOT_TOO_LARGE` / `SNAPSHOT_DECOMPRESSED_LIMIT` |
| Max `CW1.` compressed bytes | `64 KiB` (`65,536 B`) | `SNAPSHOT_INVALID_CODE` |
| Max nesting depth | `16` | `SNAPSHOT_DEPTH_EXCEEDED` |
| Max keys/object · array length · total nodes | `512` · `2,048` · `16,384` | `SNAPSHOT_CARDINALITY_EXCEEDED` |
| Prototype-pollution keys (`__proto__`, `constructor`, `prototype`) | Forbidden | `SNAPSHOT_FORBIDDEN_KEY` |
| Hash mismatch / Pack mismatch / World mismatch | Strict verification | `SNAPSHOT_STATE_HASH_MISMATCH` / `SNAPSHOT_PACK_MISMATCH` / `SNAPSHOT_WORLD_MISMATCH` |

### 5. Public Package `exports`, `.d.ts` Hygiene & CLI Exit Codes

- `package.json` exposes four explicit `types`-first subpath entrypoints: `.`, `./server`, `./splat-codec`, and `./package.json`.
- Verified on every PR by a **clean-room `tsc --noEmit` gate** (`strict: true`, `skipLibCheck: false`, `moduleResolution: NodeNext`, zero optional peers installed) across both **Browser** (`types: []`, zero `@types/node`) and **NodeNext** consumers (`test/v1-public-types-and-contracts.test.ts`).
- CLI exit codes are frozen across `1.x`: `0` (success), `1` (invalid input / validation / license / safety refusal), `2` (runtime / subprocess startup error).

---

## `contentPackHash` & `stateHash` 4-Runtime Determinism

Charter Worlds locks **two cryptographic determinism invariants** verified continuously across **Node 22/24, Chromium V8, Firefox SpiderMonkey, and macOS WebKit JSC**:

1. **`contentPackHash` (64-char lowercase hex SHA-256):** Computed strictly over canonical compiled RPG content (`src/shared/rpg-compile.ts`). Guaranteed **invariant** across:
   - `charter-worlds` patch/minor version bumps (`1.0.0` → `1.0.1` never triggers spurious `SNAPSHOT_PACK_MISMATCH`),
   - Unknown preserved `1.x` additive project fields,
   - Host OS or locale (`String.prototype.localeCompare` is strictly banned across `src/` via source-guard test; all sorting uses deterministic UTF-16 code-unit order).
2. **`stateHash` (32-char lowercase hex canonical hash):**
   - **Live `CharterRpgSession.getStateHash()`** returns `@ai-rpg-engine/core`'s live 32-hex `WorldState` hash (identical across `CharterRpgSession` and `ActiveInProcessRpgSession`).
   - **Snapshot `snapshot.stateHash`** returns `computeCanonicalStateHash(engineState)` over serialized state.
   - **Why `stateHash` (Not Raw `CW1.` Base64 Bytes) Is Compared Cross-Browser:** Apple `libz` (WebKit) and SIMD `zlib` (Chromium V8 / Firefox SpiderMonkey / Node) legitimately produce slightly different compressed deflate streams for identical JSON. Every PR verifies **bidirectional `CW1.` cross-decode + exact 32-hex `stateHash` equality** across all 4 JS engines (`Node <-> Chromium <-> Firefox <-> WebKit`), locked against permanent golden `v0.9.0`–`v0.12.0` fixtures (`test/fixtures/compat/`).

---

## `1.x` SemVer Stability Policy

| Change Type | Allowed in `1.x.y` Patch? | Allowed in `1.y.0` Minor? | Requires `2.0.0` Major? |
| :--- | :---: | :---: | :---: |
| Bug fixes, security hardening, performance, docs | Yes | Yes | No |
| New optional fields on `WalkWorldProject` or `world.cw.json` (preserved by `1.0.0` readers) | No | Yes | No |
| New `TownAuditFindingCode` warning or CLI opt-in flag | No | Yes | No |
| Changing or removing a `CW_*` GLB extra, `world.cw.json` field, CLI exit code, or `.cwsave.json` / `CW1.` required field | No | No | **Yes** |
| Perturbing `contentPackHash` or `stateHash` for identical `1.x` worlds/actions | No | No | **Yes** |
