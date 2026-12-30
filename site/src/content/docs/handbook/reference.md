---
title: CLI, Loopback HTTP/WS Server & TypeScript API Reference
description: Complete live-verified reference for every charter-worlds CLI subcommand and flag (including --colab-* and bake-voices), environment variables, exit and error codes, loopback Studio HTTP and /api/stage binary WS endpoints, and public TypeScript exports.
---

This reference mirrors live `dist/server/cli.js --help`, `src/server/studio-server.ts`, and the compiled `.d.ts` declarations across `.`, `./splat-codec`, `./canon-contract`, and `./server`.

---

## CLI Reference (`charter-worlds`)

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>] [--name <title>] [--force] [--pretty] [--human] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>] (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>) | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>] [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds bridge-starter-pack <world-dir> [--anchors <file>] [--out <manifest.json>] [--placeholders-dir <dir>] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--timeout-s <sec>] [--colab] [--colab-gpu <chain>] [--colab-shape <shape>] [--colab-cap <cu>] [--colab-max-rate <r>] [--colab-wall-s <sec>] [--colab-workers <n>] [--colab-session <name>] [--batch <roomId=framesDir>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc] [--allow-unsolvable]
  charter-worlds export engine <project-id | init-dir> --target <godot|unity|ue5|gltf> [--out <dir>] [--zip <pack.zip>] [--blockout <plan.json>] [--commercial-only] [--strip-nc] [--allow-unsolvable]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc] [--allow-unsolvable]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]
  charter-worlds bundle inspect <file.cwbundle.tgz> [--json]
  charter-worlds canon import <file.cwcanon.tgz | world-manifest.json> [--data-dir <dir>] [--project-id <id>] [--overwrite] [--json]
  charter-worlds canon inspect <file.cwcanon.tgz | world-manifest.json> [--json]
```

### Global & Studio Server Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--port <n>` | `4310` (Studio) / `4315` (`play`) | TCP listen port (or `$CHARTER_STUDIO_PORT`) |
| `--host <addr>` | `127.0.0.1` | Bind address (or `$CHARTER_STUDIO_HOST`) |
| `--allow-non-loopback` | off | Explicitly permit binding outside `127.0.0.1` / `localhost` / `::1` |
| `--data-dir <dir>` | `./data` | Workspace directory for worlds and spend ledger (or `$CHARTER_DATA_DIR`) |
| `--log-level <level>` | `normal` | `silent \| normal \| verbose \| debug` |
| `--debug` | off | Include redacted stack traces on fatal errors |
| `-V`, `--version` | — | Print package version and exit `0` |
| `-h`, `--help` | — | Print help message and exit `0` |

### `init`, `audit`, `import-sprite`, `inspect`, `doctor`, `bake`, `bake-voices`, `export`, and `bundle` Flags

| Subcommand Group | Flags |
| :--- | :--- |
| **`init`** | `--demo` (3-room MIT walkthrough), `--living` (with `--demo`, *The Chapel Threshold* Living Showcase), `--town` (solvable 3-room starter town), `--genre <gothic\|frontier\|scifi\|noir>`, `--name <title>`, `--pretty` / `--human` (human-readable summary), `--force`, `--json` |
| **`audit`** | `--data-dir <dir>`, `--commercial-only`, `--strict` (exit `1` on warnings), `--json` |
| **`import-sprite`** | `--data-dir <dir>`, `--room <id>`, `--occupant <id>`, `--hotspot <id>`, `--state <id>`, `--sheet <file>`, `--frames-dir <dir>`, `--manifest <batch.json>`, `--kind <cutout-1dir\|turnaround-4dir\|turnaround-8dir\|prop-strip>`, `--frame-count <1..8>`, `--license <SPDX>`, `--attribution <text>`, `--generator <id>`, `--dry-run`, `--json` |
| **`bridge-starter-pack`** | `--anchors <file>`, `--out <manifest.json>`, `--placeholders-dir <dir>`, `--json` |
| **`inspect colmap`** | `--json` |
| **`doctor`** | `--bake`, `--colab`, `--colab-gpu <T4\|auto\|L4,T4>`, `--colab-shape <standard\|high-mem>`, `--json` |
| **`bake` (Local)** | `--room <id>`, `--project <id>`, `--data-dir <dir>`, `--preset fast-5k\|balanced-10k`, `--max-splats <1000..1000000>`, `--timeout-s <sec>`, `--batch <roomId=framesDir>`, `--dry-run`, `--force-collapse`, `--json` |
| **`bake` (Colab)** | `--colab`, `--colab-gpu <chain>`, `--colab-shape <standard\|high-mem>`, `--colab-cap <cu>`, `--colab-max-rate <r>`, `--colab-wall-s <sec>`, `--colab-workers <n>`, `--colab-session <name>`, `--batch <roomId=framesDir>` |
| **`bake-voices`** | `--data-dir <dir>`, `--backend python\|http\|synthetic`, `--url <http://127.0.0.1:...>`, `--voice <id>`, `--speed <0.5..2.0>`, `--voice-license <SPDX>`, `--format auto\|mp3\|wav`, `--force`, `--dry-run`, `--json` |
| **`export player`** | `--out <dir>`, `--zip <itch.zip>`, `--commercial-only`, `--strip-nc`, `--allow-unsolvable` |
| **`export engine`** | `--target <godot\|unity\|ue5\|gltf>`, `--out <dir>`, `--zip <pack.zip>`, `--blockout <plan.json>`, `--commercial-only`, `--strip-nc`, `--allow-unsolvable` |
| **`bundle export\|import\|inspect`** | `--out <file.cwbundle.tgz>`, `--commercial-only`, `--strip-nc`, `--allow-unsolvable`, `--project-id <id>`, `--overwrite`, `--json` |

---

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CHARTER_STUDIO_PORT` | `4310` | Override default Studio TCP port |
| `CHARTER_STUDIO_HOST` | `127.0.0.1` | Override default bind address |
| `CHARTER_DATA_DIR` | `./data` | Override local worlds & ledger directory |
| `CHARTER_OS_WORKER_URL` | `ws://127.0.0.1:8090` | Optional local open-source world-model WebSocket worker URL |
| `AI_RPG_ENGINE_CLI_PATH` | auto-resolved | Optional explicit path to `@ai-rpg-engine/sidecar` stdio CLI |
| `GEMINI_API_KEY` | unset | Optional server-side key for opt-in `genie-4` cloud bursts (never sent to browser or child subprocesses) |
| `CHARTER_BAKE_PYTHON` / `CHARTER_BAKE_BRUSH` / `CHARTER_BAKE_FFMPEG` | `PATH` lookup | Optional explicit executable overrides for local `charter-worlds bake` |

---

### Sidecar pack selection

Set `AI_RPG_ENGINE_CLI_PATH` to the installed CLI's `dist/bin.js`. For a compiled RPG with its own player, Charter can launch the pack directly using stable `@ai-rpg-engine/cli` 4.x releases from 4.3.0 onward. It fills missing faction definitions in the session copy before hashing and leaves authored definitions intact. The Speak menu then limits targets to present members of the pack's dialogue speaker lists. This checks membership only. The engine decides whether the action can run.

An explicit `hostPackId`, a project without an RPG player, an older CLI, or an unrecognized wrapper keeps the starter overlay. Check `packIntake.dropped` on the session. When the engine reports a dropped dialogue registry, the bridge suppresses Speak and Talk. Tests against CLI 3.12.0 reproduce this limitation. Direct loading was verified with CLI 4.3.0.

## Exit Codes & Structured Error Codes

| Exit Code | Meaning | Representative Typed `code` Values |
| :---: | :--- | :--- |
| `0` | Clean completion | — |
| `1` | Input validation, license block, COLMAP collapse, overwrite refusal, or non-loopback host block | `INPUT_UNKNOWN_SUBCOMMAND`, `INPUT_UNKNOWN_FLAG`, `INPUT_INVALID_FLAG`, `INPUT_INVALID_PORT`, `INPUT_INVALID_LOG_LEVEL`, `INPUT_INVALID_ENGINE_TARGET`, `INPUT_INVALID_PRESET`, `INPUT_INVALID_MAX_SPLATS`, `INPUT_INVALID_BATCH`, `INPUT_MISSING_DIR`, `INPUT_MISSING_FILE`, `INPUT_MISSING_PATH`, `INPUT_MISSING_OUT`, `INPUT_MISSING_PROJECT`, `INPUT_MISSING_PROJECT_ID`, `INPUT_MISSING_ROOM`, `INPUT_MISSING_TARGET`, `INPUT_MISSING_VALUE`, `INPUT_FILE_NOT_FOUND`, `INVALID_VOICE_BACKEND`, `INVALID_VOICE_SPEED`, `INIT_TARGET_EXISTS`, `BAKE_COLMAP_COLLAPSE`, `NON_COMMERCIAL_ASSET`, `PERM_NON_LOOPBACK_HOST` |
| `2` | Server startup or subprocess runtime failure | `RUNTIME_START_FAILED`, `BAKE_SUBPROCESS_FAILED`, `VOICE_BACKEND_FAILED` |

Fatal CLI errors write a single-line JSON object (`{ "code", "message", "hint", "retryable" }`) to `stderr` with API keys redacted and stack traces suppressed unless `--debug` is set.

---

## Loopback Studio HTTP & Binary WebSocket Endpoints (`src/server/studio-server.ts`)

Every `/api/*` request enforces a loopback `Origin` guard; every mutating request (`POST`, `PUT`, `DELETE`) and `/api/stage` WebSocket upgrade additionally requires the per-boot CSPRNG `X-Charter-Token` verified with SHA-256 + `crypto.timingSafeEqual`.

### Core, Projects & Exports

| Route | Method | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `/api/health` | `GET`, `HEAD` | Loopback | Token-free readiness probe returning `{ ok, service, version, uptimeSec, genie4Configured, stage }` (player server also serves `GET /health`) |
| `/api/bootstrap` | `GET` | Loopback | Returns per-boot CSRF token, worker URL, spend summary, `stageWsPath: "/api/stage"`, and upload limits (`96 MiB` `.spz`, `256 MiB` streaming `.ply`) |
| `/api/worker/probe` | `GET` | Loopback | Non-disruptive `worker.hello` probe against `:8090` (returns RAM cache if worker is busy, zero CUDA perturbation) |
| `/api/projects` | `GET`, `POST` | CSRF on `POST` | List project summaries or create a new blank room/town project |
| `/api/projects/import-wf` | `POST` | CSRF | Import or 3-way re-import a `world-forge` `.wfproject.json` `ProjectBundle` or `WorldProject` (`422` on `.wfkit.json`, `409` on source mismatch or unconfirmed asset-room deletion) |
| `/api/projects/import-bundle` | `POST` | CSRF | Import `.cwbundle.tgz` (`128 MiB` compressed / `256 MiB` decompressed cap, regular files only, SHA-256 verified, atomic commit) |
| `/api/projects/:id` | `GET`, `PUT`, `DELETE` | CSRF on `PUT`/`DELETE` | Read, save (via `parseWalkWorldProject`), or delete a project |
| `/api/projects/:id/bundle` | `GET` | Loopback | Stream deterministic `.cwbundle.tgz` (`?commercialOnly=1&stripNc=1`; HTTP `409` on NC block) |
| `/api/projects/:id/export/split` | `GET` | Loopback | Export canonical `@ai-rpg-engine/content-schema` split pack + `sha256:` manifest |
| `/api/projects/:id/export/player.zip` | `GET` | Loopback | Stream deterministic itch.io-ready standalone Web Player `.zip` (`?commercialOnly=1&stripNc=1`) |
| `/api/projects/:id/export/engine.zip` | `GET` | Loopback | Stream deterministic multi-engine pack `.zip` from RAM (`?target=godot\|unity\|ue5\|gltf&commercialOnly=1&stripNc=1`; `400` on invalid target) |

### Room Media, 3DGS Splats, Sprites, Voices & COLMAP Poses

| Route | Method | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `/api/projects/:id/rooms/:roomId/anchor` | `POST` | CSRF | Upload/pin `<= 44 KB` canonical, architectural, or variant 16:9 JPEG room anchor |
| `/api/projects/:id/rooms/:roomId/anchor/:slot` | `DELETE` | CSRF | Remove a specific room anchor slot |
| `/api/projects/:id/anchors/:filename` | `GET` | Loopback | Serve declared project JPEG anchor files |
| `/api/projects/:id/rooms/:roomId/occupants/:occupantId/sprite` | `POST` | CSRF | Upload PNG/WebP/JPEG (`<= 4 MiB`), border-dilate straight RGBA, compress `<= 128 KiB` WebP (`?kind=cutout-1dir\|turnaround-4dir\|turnaround-8dir&license=<SPDX>`) |
| `/api/projects/:id/rooms/:roomId/hotspots/:interactableId/sprite` | `POST` | CSRF | Upload `1–8` frame `prop-strip` or `cutout-1dir` sprite (`widthPx % frameCount === 0`, `<= 128 KiB` dilated WebP) |
| `/api/projects/:id/sprites/:filename` | `GET` | Loopback | Serve allowlisted project `.webp` standee & prop sprites |
| `/api/projects/:id/voices` | `POST` | CSRF | Upload standalone pre-baked `.wav` (normalized to `-18 LUFS` / `<= 512 KiB`) or `.mp3` (`<= 512 KiB`) voice asset |
| `/api/projects/:id/dialogues/:dialogueId/nodes/:nodeId/voice` | `POST` | CSRF | Upload and link a `.wav`/`.mp3` voice stem directly to a dialogue node (`?voiceId=<id>&license=<SPDX>`) |
| `/api/projects/:id/voices/:filename` | `GET` | Loopback | Serve allowlisted project `.mp3`/`.wav` voice stems |
| `/api/projects/:id/rooms/:roomId/splat` | `GET`, `POST`, `DELETE` | CSRF on `POST`/`DELETE` | Serve (`ETag` + `X-Splat-Format`), upload `.spz` (`<= 96 MiB`) or stream-compact binary-LE `.ply` (`<= 256 MiB`, `?compact=auto\|spz\|keep-ply`, `429` busy / `408` timeout), or delete room splat |
| `/api/projects/:id/rooms/:roomId/import-poses` | `POST` | CSRF | Parse COLMAP `images.{bin,txt}` or `capture.json` (`<= 16 MiB`) and derive `captureEnvelope` + `camera0Pose` |

### Studio RPG Play Mode & Live Stage WebSocket

| Route | Method / Upgrade | Auth | Purpose |
| :--- | :--- | :---: | :--- |
| `/api/projects/:id/rpg/start` | `POST` | CSRF | Start an in-process or sidecar Play Mode RPG session |
| `/api/projects/:id/rpg/state` | `GET` | Loopback | Inspect active RPG session vitals, inventory, quests, encounters, and `stateHash` |
| `/api/projects/:id/rpg/action` | `POST` | CSRF | Submit a strictly allowlisted RPG action (`verb`, `targetIds`, `toolId`, `parameters`, `actorId`) |
| `/api/projects/:id/rpg/advance` | `POST` | CSRF | Advance session tick |
| `/api/projects/:id/rpg/save` | `POST` | CSRF | Serialize deterministic RPG session snapshot |
| `/api/projects/:id/rpg/load` | `POST` | CSRF | Restore serialized RPG session snapshot |
| `/api/projects/:id/rpg/stop` | `POST` | CSRF | Cleanly dispose active RPG session scoped to `:id` |
| `/api/stage/cancel` | `POST` | CSRF (`X-Charter-Token` or keepalive JSON body) | `pagehide`-safe rapid cancellation of active live stage sessions with settlement & orphan-rescue telemetry |
| `/api/stage` | `WebSocket` | CSRF + Origin | Unified binary stage relay: `0x01` + JPEG video frame, `0x02` + 48 kHz Int16 PCM audio frame, and JSON control messages (`stage.start`, `stage.action`, `stage.input`, `stage.stop`) |

---

## Public TypeScript Package Exports

Charter Worlds ships strict, clean-room verified TypeScript declarations (`skipLibCheck: false`, zero `@types/node` required in browser bundles) across three code entrypoints plus `./package.json`:

```ts
// 1. Browser & Node shared schemas + helpers ('charter-worlds')
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  SUPPORTED_PROJECT_SCHEMA_VERSION_RE,
  parseWalkWorldProject,
  parseProjectSchemaVersion,
  isNewerSupportedProjectMinor,
  WalkWorldProjectSchema,
  SplatTransformSchema,
  SplatCropBoxSchema,
  CaptureEnvelopeSchema,
  SplatAtmosphereSchema,
  WalkGridDataSchema,
  WalkGridOverrideSchema,
  PortalAnchor3DSchema,
  HotspotAnchor3DSchema,
  BundleManifestSchema,
  SpdxAssetLicenseSchema,
  isLicenseCommerciallyPermissive,
  createBlankRoomProject,
  createStarterTownProject,
  buildPhase2SplitExport,
  slugifyId,
} from 'charter-worlds';

// 2. Pure browser & Node 3DGS codec ('charter-worlds/splat-codec')
import {
  SPLAT_MAX_BYTES,
  SPLAT_MAX_GAUSSIANS,
  SPZ_MAGIC,
  SPZ_FLAG_ANTIALIASED,
  parsePlyHeader,
  inspectSplatBytes,
  decodeSplatBytes,
  encodeSpzV3Uncompressed,
  type PlyPropertySpec,
  type ParsedPlyHeader,
  type DecodedSplatCloud,
} from 'charter-worlds/splat-codec';

// 3. Node loopback Studio server ('charter-worlds/server')
import {
  createStudioServer,
  type StudioServerOptions,
  type StudioServerInstance,
  type AnchorSlot,
  type ProjectStore,
  type ProjectSummary,
} from 'charter-worlds/server';
```
