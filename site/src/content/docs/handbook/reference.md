---
title: CLI, Server & Protocol Reference
description: Complete CLI subcommands (including init --demo --living and bake-voices), Studio HTTP sprite/prop/voice/splat/RPG endpoints, WebSocket frames, and frozen cw_schema_version 1.0 TypeScript exports in Charter Worlds v0.12.0.
sidebar:
  order: 5
---

## CLI Reference (`charter-worlds`)

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--living] [--force] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--batch <room=dir>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
  charter-worlds export engine <project-id | init-dir> --target <godot|unity|ue5|gltf> [--out <dir>] [--zip <pack.zip>] [--commercial-only] [--strip-nc]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]
  charter-worlds bundle inspect <file.cwbundle.tgz> [--json]

Options:
  --port <n>               TCP port (default: 4310 Studio / 4315 play, or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit

Init Options:
  --demo                   Scaffold the 3-room MIT interactive demo (cloister-chapel-demo; default: 1-room starter)
  --living                 With --demo, scaffold The Chapel Threshold Living RPG Showcase (7 MIT WebP standees & 2-frame props, combat, parley, quests, equipment)
  --force                  Overwrite an existing project JSON inside <dir>
  --json                   Emit machine-readable JSON init summary (default output format)

Local Apache-2.0 Bake & COLMAP Inspection Options:
  --room <id>              Target room ID to attach the baked SH0 .spz v3 splat + WalkGrid
  --project <id>           Target project ID inside --data-dir (auto-detected if unique)
  --preset <name>          Local Brush preset: fast-5k (default, ~50s) | balanced-10k (~90s)
  --max-splats <n>         Cap output Gaussians (1000..1000000): 0.60x COLMAP seed cap + native Brush --max-splats + post-Brush clamp
  --dry-run                Validate inputs & print planned Apache-2.0 MapAnything + Brush argv without running
  --force-collapse         Proceed with Brush even if inspect colmap flags OPPOSITE_VIEW_COLLAPSE
  --bake                   Run local Apache-2.0 bake toolchain checks (python, mapanything, brush, ffmpeg)

Bundle, Player & Engine Export Options:
  --target <engine>        Target engine for export engine: godot|unity|ue5|gltf
  --out <path>             Output file for bundle export or folder for export player/engine
  --zip <file.zip>         Output deterministic PKZIP archive for export player or export engine
  --commercial-only        Fail export if any non-commercial (CC-BY-NC-SA-4.0) asset is present
  --strip-nc               With --commercial-only, omit NC assets and record them in omittedAssets[]
  --project-id <id>        Target project ID for bundle import (defaults to unique ID from bundle)
  --overwrite              Allow bundle import to replace an existing project with --project-id
  --json                   Emit machine-readable JSON for bundle inspect, inspect colmap, doctor, or bake
```

### Exit Codes & Error Shape

| Exit Code | Meaning | Example `code` |
|---|---|---|
| `0` | Clean exit / `--help` / `--version` / export, import, inspect, doctor, or bake ok | — |
| `1` | Invalid CLI input, invalid engine target, COLMAP collapse block, overwrite refusal, non-commercial rejection, or blocked non-loopback bind | `INPUT_UNKNOWN_FLAG`, `INPUT_INVALID_ENGINE_TARGET`, `BAKE_COLMAP_COLLAPSE`, `INIT_TARGET_EXISTS`, `NON_COMMERCIAL_ASSET`, `PERM_NON_LOOPBACK_HOST` |
| `2` | Server startup or subprocess/runtime error | `RUNTIME_START_FAILED`, `BAKE_SUBPROCESS_FAILED` |

Fatal CLI errors write single-line JSON (`{ code, message, hint, retryable }`) to `stderr` with secrets redacted and stack traces omitted unless `--debug` is active.

## HTTP & WebSocket Endpoints

| Route | Method / Upgrade | Purpose |
|---|---|---|
| `/api/bootstrap` | `GET` | Session CSRF token, worker URL, spend summary, and upload limits (`96 MiB` `.spz`, `256 MiB` streaming `.ply`) |
| `/api/health` | `GET` | Server readiness & spend summary |
| `/api/worker/probe` | `GET` | Non-disruptive `worker.hello` check for `:8090` |
| `/api/projects` | `GET`, `POST` | List or create/import studio projects |
| `/api/projects/:id/bundle` | `GET` | Export deterministic `.cwbundle.tgz` (`?commercialOnly=1&stripNc=1`; HTTP `409` on NC block) |
| `/api/projects/:id/export/player.zip` | `GET` | Stream deterministic itch.io-ready Web Player `.zip` (`?commercialOnly=1&stripNc=1`; HTTP `409` on NC block) |
| `/api/projects/:id/export/engine.zip` | `GET` | Stream deterministic multi-engine pack `.zip` purely from RAM (`?target=godot\|unity\|ue5\|gltf&commercialOnly=1&stripNc=1`; `400` on invalid target, `409` on NC block) |
| `/api/projects/import-bundle` | `POST` | Import `.cwbundle.tgz` with `256 MiB` gzip-bomb cap, regular-file tar check, SHA-256 verification, and atomic commit (`X-Charter-Token` required) |
| `/api/projects/:id/rooms/:roomId/anchor` | `POST`, `DELETE` | Upload/compress `<= 44 KB` canonical/variant JPEG anchors |
| `/api/projects/:id/rooms/:roomId/occupants/:occupantId/sprite` | `POST` | Upload PNG/WebP/JPEG (`<= 4 MiB`), border-dilate straight RGBA (`premultipliedAlpha: false`), and compress `<= 128 KiB` WebP standee (`?kind=cutout-1dir\|turnaround-4dir\|turnaround-8dir&license=<SPDX>`, `X-Charter-Token` required) |
| `/api/projects/:id/rooms/:roomId/hotspots/:interactableId/sprite` | `POST` | Upload `1–8` frame `prop-strip` or `cutout-1dir` PNG/WebP/JPEG (`<= 4 MiB`), enforce `widthPx % frameCount === 0` alignment and `<= 128 KiB` dilated WebP (`?kind=prop-strip&frameCount=<1..8>&stateId=<opt>&license=<SPDX>`, `X-Charter-Token` required) |
| `/api/projects/:id/sprites/:filename` | `GET` | Serve declared project occupant or hotspot prop standee `.webp` sprites (`image/webp`, strictly allowlisted against project `standeeVisual` refs) |
| `/api/projects/:id/dialogues/:dialogueId/nodes/:nodeId/voice` | `POST` | Upload pre-baked `.wav` (auto-normalized to `-18 LUFS` / `<= 512 KiB`) or `.mp3` (`<= 512 KiB`) voice stem and link to dialogue node (`?voiceId=<id>&license=<SPDX>`, `X-Charter-Token` required) |
| `/api/projects/:id/voices/:filename` | `GET` | Serve declared project voice `.mp3`/`.wav` stems (strictly allowlisted against `project.rpg.voiceStems[]`) |
| `/api/projects/:id/rooms/:roomId/splat` | `GET`, `POST`, `DELETE` | Serve (`ETag` + `X-Splat-Format`), upload `.spz` (`<= 96 MiB`) or stream-compact binary-LE `.ply` (`<= 256 MiB`, `?compact=auto\|spz\|keep-ply`, `429` busy / `408` timeout), or remove baked 3DGS clouds |
| `/api/projects/:id/rooms/:roomId/import-poses` | `POST` | Parse COLMAP `images.{bin,txt}` or `capture.json` (`<= 16 MiB`, `X-Charter-Token` required) and derive `captureEnvelope` + `camera0Pose` |
| `/api/projects/:id/export/split` | `GET` | Export `@ai-rpg-engine/content-schema` `4.5.0` split pack + `sha256:` manifest |
| `/api/projects/:id/rpg/*` | `POST`, `GET` | Start/stop sidecar session, submit 5-key actions, advance tick, save state |
| `/api/stage` | `WebSocket` | Unified `0x01` JPEG + `0x02` PCM + JSON stage relay (`X-Charter-Token` + loopback `Origin` gated) |

## Programmatic Package Exports

```ts
import {
  WalkWorldProjectSchema,
  SplatTransformSchema,
  SplatCropBoxSchema,
  CaptureEnvelopeSchema,
  SplatAtmosphereSchema,
  WalkGridDataSchema,
  WalkGridOverrideSchema,
  PortalAnchor3DSchema,
  HotspotAnchor3DSchema,
  OccupantAnchor3DSchema,
  StandeeVisualSchema,
  ProjectRpgConfigSchema,
  BundleManifestSchema,
  SpdxAssetLicenseSchema,
} from 'charter-worlds';
import {
  inspectSplatBytes,
  decodeSplatBytes,
  SPZ_FLAG_ANTIALIASED,
  SPLAT_MAX_BYTES,
  SPLAT_MAX_GAUSSIANS,
} from 'charter-worlds/splat-codec';
import { createStudioServer } from 'charter-worlds/server';
```
