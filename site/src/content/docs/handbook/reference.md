---
title: CLI, Server & Protocol Reference
description: Complete CLI flags, bundle export/import subcommands, HTTP/3DGS endpoints, WebSocket frames, and TypeScript exports in Charter Worlds v0.3.0.
sidebar:
  order: 3
---

## CLI Reference (`charter-worlds`)

```text
Usage:
  charter-worlds [options]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit

Bundle Subcommand Options:
  --out <file>             Output path for .cwbundle.tgz archive (required for bundle export)
  --commercial-only        Fail export if any non-commercial (CC-BY-NC-SA-4.0) asset is present
  --strip-nc               With --commercial-only, omit NC assets and record them in omittedAssets[]
  --project-id <id>        Target project ID for bundle import (defaults to unique ID from bundle)
  --overwrite              Allow bundle import to replace an existing project with --project-id
```

### Exit Codes & Error Shape

| Exit Code | Meaning | Example `code` |
|---|---|---|
| `0` | Clean exit / `--help` / `--version` / bundle export or import ok | — |
| `1` | Invalid CLI input, non-commercial asset rejection, or blocked non-loopback bind | `INPUT_UNKNOWN_FLAG`, `NON_COMMERCIAL_ASSET`, `PERM_NON_LOOPBACK_HOST` |
| `2` | Server startup or runtime error | `RUNTIME_START_FAILED` |

Fatal CLI errors write single-line JSON (`{ code, message, hint, retryable }`) to `stderr` with secrets redacted and stack traces omitted unless `--debug` is active.

## HTTP & WebSocket Endpoints

| Route | Method / Upgrade | Purpose |
|---|---|---|
| `/api/bootstrap` | `GET` | Session CSRF token, worker URL, spend summary, and upload limits (`96 MiB` splat cap) |
| `/api/health` | `GET` | Server readiness & spend summary |
| `/api/worker/probe` | `GET` | Non-disruptive `worker.hello` check for `:8090` |
| `/api/projects` | `GET`, `POST` | List or create/import studio projects |
| `/api/projects/:id/bundle` | `GET` | Export deterministic `.cwbundle.tgz` (`?commercialOnly=1&stripNc=1`; returns HTTP `409` if NC assets block `--commercial-only`) |
| `/api/projects/import-bundle` | `POST` | Import `.cwbundle.tgz` with `256 MiB` gzip-bomb cap, regular-file tar check, SHA-256 verification, and atomic commit (`X-Charter-Token` required) |
| `/api/projects/:id/rooms/:roomId/anchor` | `POST`, `DELETE` | Upload/compress `<= 44 KB` canonical/variant JPEG anchors |
| `/api/projects/:id/rooms/:roomId/splat` | `GET`, `POST`, `DELETE` | Serve (`ETag` + `X-Splat-Format`), upload raw/base64 `.spz`/`.ply` (`<= 96 MiB`), or remove baked 3DGS room clouds |
| `/api/projects/:id/export/split` | `GET` | Export `@ai-rpg-engine/content-schema` `4.5.0` split pack + `sha256:` manifest |
| `/api/projects/:id/rpg/*` | `POST`, `GET` | Start/stop sidecar session, submit 5-key actions, advance tick, save state |
| `/api/stage` | `WebSocket` | Unified `0x01` JPEG + `0x02` PCM + JSON stage relay (`X-Charter-Token` + loopback `Origin` gated) |

## Programmatic Package Exports

```ts
import {
  WalkWorldProjectSchema,
  BundleManifestSchema,
  SpdxAssetLicenseSchema,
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
