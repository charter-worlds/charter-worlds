# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| `0.2.x` | Yes       |
| `< 0.2` | No        |

## Reporting a Vulnerability

Please report security vulnerabilities **privately** rather than opening a public issue:

- **GitHub Private Vulnerability Reporting:** [Submit a security advisory](https://github.com/charter-worlds/charter-worlds/security/advisories/new)
- **Email:** **64996768+mcp-tool-shop@users.noreply.github.com**

Include in your report:
- Description of the vulnerability and affected component
- Reproduction steps or proof of concept
- Affected version or commit SHA
- Potential security impact

### Response Timeline

| Action | Target |
|--------|--------|
| Acknowledge report | 48 hours |
| Assess severity & triage | 7 days |
| Release fix / advisory | 30 days |

## Security Architecture & Scope

Charter Worlds operates **local-first** on developer workstations:

- **Loopback-only binding:** The Studio Server (`src/server/studio-server.ts`) binds strictly to `127.0.0.1:4310` and enforces per-boot CSPRNG `X-Charter-Token` CSRF validation plus loopback `Origin` checks on HTTP mutations and `/api/stage` WebSocket upgrades.
- **Client/server boundary:** `tsconfig.client.json` excludes `src/server/**` and Node built-ins (`types: []`), preventing server secrets (`GEMINI_API_KEY` / `GOOGLE_API_KEY`) or process spawning (`node:child_process`) from entering the browser bundle (`dist/client`), enforced in CI.
- **Strict sidecar boundary:** `@ai-rpg-engine/sidecar` JSON-RPC calls over stdio validate every `submitAction` payload against a strict 5-key schema (`StrictSidecarSubmitActionParamsSchema`) and preserve `sha256:` content-pack manifests (`src/server/phase2-manifest.ts`).
- **Spend safety:** Optional premium cloud bursts (`genie-4`) require explicit opt-in and are bounded by persistent `SpendGuard` RPD, reserve, and dollar caps (`src/server/spend-guard.ts`).
- **Bounded 3DGS splat validation:** `/api/projects/:id/rooms/:roomId/splat` enforces a `96 MiB` payload limit (`SPLAT_MAX_BYTES`), `10M` Gaussian cap (`SPLAT_MAX_GAUSSIANS`), `3x` gzip decompression safety bound, `.ply`/`NGSP` magic-header validation, and `X-Charter-Token` CSRF verification.
- **Zero telemetry:** No usage analytics or telemetry are collected or transmitted.
