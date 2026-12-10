---
title: CLI, Server & Protocol Reference
description: Complete CLI flags, exit codes, HTTP/3DGS splat endpoints, WebSocket frames, and TypeScript exports in Charter Worlds v0.2.0.
sidebar:
  order: 3
---

## CLI Reference (`charter-worlds`)

```text
Usage: charter-worlds [options]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Exit Codes & Error Shape

| Exit Code | Meaning | Example `code` |
|---|---|---|
| `0` | Clean exit / `--help` / `--version` | — |
| `1` | Invalid CLI input or blocked non-loopback bind | `INPUT_UNKNOWN_FLAG`, `INPUT_INVALID_PORT`, `PERM_NON_LOOPBACK_HOST` |
| `2` | Server startup or runtime error | `RUNTIME_START_FAILED` |

Fatal CLI errors write single-line JSON (`{ code, message, hint, retryable }`) to `stderr` with secrets redacted and stack traces omitted unless `--debug` is active.

## HTTP & WebSocket Endpoints

| Route | Method / Upgrade | Purpose |
|---|---|---|
| `/api/bootstrap` | `GET` | Session CSRF token, worker URL, spend summary, and upload limits (`96 MiB` splat cap) |
| `/api/health` | `GET` | Server readiness & spend summary |
| `/api/worker/probe` | `GET` | Non-disruptive `worker.hello` check for `:8090` |
| `/api/projects` | `GET`, `POST` | List or create/import studio projects |
| `/api/projects/:id/rooms/:roomId/anchor` | `POST`, `DELETE` | Upload/compress `<= 44 KB` canonical/variant JPEG anchors |
| `/api/projects/:id/rooms/:roomId/splat` | `GET`, `POST`, `DELETE` | Serve (`ETag` + `X-Splat-Format`), upload raw/base64 `.spz`/`.ply` (`<= 96 MiB`), or remove baked 3DGS room clouds |
| `/api/projects/:id/export/split` | `GET` | Export `@ai-rpg-engine/content-schema` `4.5.0` split pack + `sha256:` manifest |
| `/api/projects/:id/rpg/*` | `POST`, `GET` | Start/stop sidecar session, submit 5-key actions, advance tick, save state |
| `/api/stage` | `WebSocket` | Unified `0x01` JPEG + `0x02` PCM + JSON stage relay (`X-Charter-Token` gated) |

## Programmatic Package Exports

```ts
import {
  WalkWorldProjectSchema,
  StrictSidecarSubmitActionParamsSchema,
} from 'charter-worlds';
import {
  inspectSplatBytes,
  decodeSplatBytes,
  generateSyntheticChapelSplatPly,
  SPLAT_MAX_BYTES,
  SPLAT_MAX_GAUSSIANS,
} from 'charter-worlds/splat-codec';
import { createStudioServer } from 'charter-worlds/server';
```
