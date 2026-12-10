---
title: Security & Threat Model
description: Trust boundaries, loopback CSRF/Origin controls, build-time secret isolation, and vulnerability reporting.
sidebar:
  order: 5
---

## Trust Boundaries & Local-First Scope

Charter Worlds runs as a **single-user local authoring server** on the developer's workstation.

### Data Touched vs. Not Touched

- **Data touched:** User-authored world JSON files, compressed JPEG anchors, uploaded `.spz`/`.ply` room splats, and local spend/session JSON state in `--data-dir` (default `./data`).
- **Optional outbound network:** Disabled by default (`Offline Stub` and loopback `ws://127.0.0.1:8090` workers perform zero external API calls). Outbound network egress occurs **only** when a user explicitly configures `GEMINI_API_KEY` / `GOOGLE_API_KEY` and triggers a `genie-4` cloud session.
- **No telemetry:** Charter Worlds never collects analytics, usage metrics, or crash reports.

## Enforced Controls

1. **Loopback Default & Explicit Opt-In (`--allow-non-loopback`):** `cli.ts` binds `127.0.0.1:4310` and refuses non-loopback `--host` values unless `--allow-non-loopback` is explicitly supplied (`PERM_NON_LOOPBACK_HOST`, exit `1`).
2. **Per-Boot CSPRNG CSRF + Loopback Origin Enforcement:** HTTP mutations (`POST`, `PUT`, `DELETE`) require the per-boot `X-Charter-Token` header; browser `/api/stage` WebSocket upgrades verify both token and loopback `Origin`.
3. **Compile-Time Secret Isolation:** `tsconfig.client.json` sets `"types": []` and excludes `src/server/**`. CI builds verify that no server secrets (`GEMINI_API_KEY`, `GOOGLE_API_KEY`) or `node:child_process` references appear in `dist/client`.
4. **Strict Sidecar Payload Validation:** `StrictSidecarSubmitActionParamsSchema` rejects unknown JSON-RPC keys before calling the stdio `@ai-rpg-engine/sidecar` child process, and exported packs carry canonical `sha256:` `manifest.json` digests.
5. **Bounded 3DGS Splat Validation (`96 MiB` / `10M` Gaussians):** `/api/projects/:id/rooms/:roomId/splat` enforces `SPLAT_MAX_BYTES` (`96 MiB`), `SPLAT_MAX_GAUSSIANS` (`10,000,000`), a `3x` gzip decompression safety bound in `splat-codec.ts`, `.ply`/`NGSP` magic-header checks, and `X-Charter-Token` CSRF validation.

## Reporting Security Issues

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) or email **64996768+mcp-tool-shop@users.noreply.github.com**. See [SECURITY.md](https://github.com/charter-worlds/charter-worlds/blob/main/SECURITY.md) for supported versions and response targets.
