# Project Governance

**Charter Worlds** is an open-source project published under the [MIT License](LICENSE) and maintained by **MCP Tool Shop** (`charter-worlds/charter-worlds`).

---

## Roles & Decision-Making

| Role | Responsibility |
|---|---|
| **Maintainers** | Review pull requests, enforce security/reproducibility gates, triage issues and security advisories, and cut attested releases. |
| **Contributors** | Submit issues, bug reports, tests, fuzz cases, documentation improvements, and pull requests under the MIT License with DCO sign-off. |
| **Users / Evaluators** | Audit builds, verify Sigstore provenance and SBOMs, report regressions, and share workflow feedback. |

Decisions are made in the open through GitHub Issues and Pull Requests. Breaking schema, protocol, or CLI changes are proposed in an issue before implementation and follow [Semantic Versioning](https://semver.org/).

---

## Release & Review Standards

Every release merged to `main` must pass all automated gates in `.github/workflows/`:

1. **Static analysis & license hygiene:** `npm run lint` (ESLint flat config, zero errors) and `SPDX-License-Identifier: MIT` headers across `src/`, `scripts/`, and `test/`.
2. **Test, fuzz, and coverage bars:** `npm run verify`, `npm run test:coverage` (`>= 90%` statements/lines/functions, `>= 80%` branches across `src/{shared,server,adapters}/**/*.ts`), direct `fast-check` property-based fuzz suites (`250` runs/PR; `5,000` runs weekly in `fuzz.yml`), and real headless Chromium + `@axe-core/playwright` E2E verification (`0` CSP violations, `0` console/page errors, `0` WCAG 2.1 AA violations).
3. **Supply-chain & reproducibility:** `0` high/critical `npm audit` findings across root and `site/`, SHA-pinned GitHub Actions, CodeQL (`actions`, `javascript-typescript`, `python`), cross-platform deterministic build parity (`node scripts/verify-reproducible-build.mjs`), and Node 24 OIDC npm publishing with CycloneDX SBOM (`*.sbom.cdx.json`), `SHA256SUMS`, and Sigstore build provenance (`*.sigstore.json`).

---

## Honest Disclosure — OpenSSF Silver & Gold Maturity

We prefer transparent engineering status over box-checking:

- **Bus factor (currently `1`):** Charter Worlds is currently maintained by a single core organization (`MCP Tool Shop`). OpenSSF Gold criteria that require independent multi-organization governance — specifically `bus factor >= 2`, `2+` unassociated significant contributors, mandatory two-person code review by distinct maintainers, and an independent third-party security audit — are **not yet met** and are explicitly tracked as open milestones rather than claimed prematurely.
- **Path to multi-maintainer governance:** External contributors who land sustained, high-quality pull requests (starting from the starter specs in [CONTRIBUTING.md](CONTRIBUTING.md)) are eligible for triage and co-maintainer invitations. Once a second unassociated maintainer joins, branch protection will be upgraded to require two-person review on every pull request.

---

## Code of Conduct & Security

- Community participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Security disclosures follow [SECURITY.md](SECURITY.md) (private GitHub Security Advisories first).
