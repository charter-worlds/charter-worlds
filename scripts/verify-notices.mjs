// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/verify-notices.mjs
// Offline, deterministic verification of parity between package.json, package-lock.json,
// the generated CycloneDX SBOM (scripts/generate-prod-sbom.mjs), and THIRD_PARTY_NOTICES.md.
// Uses zero network requests and never modifies committed files.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BUNDLED_CLIENT_PACKAGES = ['react', 'react-dom', 'scheduler'];
const EXTERNAL_CLI_TOOLS = ['pycolmap', 'ffmpeg'];

function normalizeComponentName(component) {
  return component.group ? `${component.group}/${component.name}` : String(component.name ?? '');
}

function extractComponentLicense(component) {
  const first = Array.isArray(component.licenses) ? component.licenses[0] : undefined;
  if (!first || typeof first !== 'object') return '';
  if (typeof first.expression === 'string' && first.expression.trim()) {
    return first.expression.trim();
  }
  if (first.license && typeof first.license === 'object') {
    if (typeof first.license.id === 'string' && first.license.id.trim()) {
      return first.license.id.trim();
    }
    if (typeof first.license.name === 'string' && first.license.name.trim()) {
      return first.license.name.trim();
    }
  }
  return '';
}

function stripCellFormatting(cell) {
  let text = cell.trim();
  // Unwrap markdown link: [`pkg`](https://...) -> `pkg`
  const linkMatch = /^\[([^\]]+)\]\([^)]+\)$/.exec(text);
  if (linkMatch) {
    text = linkMatch[1].trim();
  }
  // Unwrap surrounding backticks
  if (text.startsWith('`') && text.endsWith('`') && text.length >= 2) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function parseNoticeTables(markdown) {
  const entries = new Map();
  const lines = markdown.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
    const cells = trimmed
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 3) continue;
    // Skip header and separator rows
    if (cells[0] === 'Package' || cells[0] === 'Tool' || /^-+$/.test(cells[0])) continue;
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;

    // 4-column package tables: | Package | Version | License | Role/Notes |
    if (cells.length >= 4) {
      const pkgName = stripCellFormatting(cells[0]);
      const version = stripCellFormatting(cells[1]);
      const license = stripCellFormatting(cells[2]);
      if (pkgName && /^\d+\.\d+\.\d+/.test(version)) {
        entries.set(pkgName, { version, license });
      }
    }
  }

  return entries;
}

function main() {
  const repoRoot = process.cwd();
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(resolve(repoRoot, 'package-lock.json'), 'utf8'));
  const notices = readFileSync(resolve(repoRoot, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const lockPackages = lock.packages ?? {};

  const sbomRaw = execFileSync(
    process.execPath,
    [resolve(repoRoot, 'scripts/generate-prod-sbom.mjs')],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const sbom = JSON.parse(sbomRaw);
  const errors = [];

  // 1. Validate SBOM root component name
  const rootComponentName = sbom?.metadata?.component?.name;
  if (rootComponentName !== pkg.name) {
    errors.push(
      `SBOM metadata.component.name mismatch: expected "${pkg.name}", got "${String(rootComponentName)}"`,
    );
  }

  // Index SBOM components by package name
  const sbomComponents = new Map();
  const sbomLicenses = new Set();
  for (const component of sbom.components ?? []) {
    const name = normalizeComponentName(component);
    if (!name) continue;
    const license = extractComponentLicense(component);
    sbomComponents.set(name, {
      version: String(component.version ?? ''),
      license,
    });
    if (license) sbomLicenses.add(license);
  }

  // 2. Verify optional peer dependencies stay excluded from SBOM and documented in notices
  for (const peerName of Object.keys(pkg.peerDependencies ?? {})) {
    if (sbomComponents.has(peerName)) {
      errors.push(`Optional peer dependency "${peerName}" must not appear in the production SBOM`);
    }
    if (!notices.includes(`\`${peerName}\``)) {
      errors.push(`Optional peer dependency "${peerName}" is missing from THIRD_PARTY_NOTICES.md`);
    }
  }

  // Parse pinned package rows from THIRD_PARTY_NOTICES.md tables
  const noticeEntries = parseNoticeTables(notices);

  // Helper to assert a package is in lockfile, SBOM, and THIRD_PARTY_NOTICES.md with matching version & license
  function requireDocumentedPackage(pkgName, categoryLabel) {
    const lockEntry = lockPackages[`node_modules/${pkgName}`];
    if (!lockEntry) {
      errors.push(`${categoryLabel} "${pkgName}" is missing from package-lock.json`);
      return;
    }
    const expectedVersion = String(lockEntry.version ?? '');
    const expectedLicense = String(lockEntry.license ?? '');

    const sbomEntry = sbomComponents.get(pkgName);
    if (!sbomEntry) {
      errors.push(`${categoryLabel} "${pkgName}@${expectedVersion}" is missing from generated SBOM`);
    } else {
      if (sbomEntry.version !== expectedVersion) {
        errors.push(
          `SBOM version mismatch for "${pkgName}": expected "${expectedVersion}", got "${sbomEntry.version}"`,
        );
      }
      if (expectedLicense && sbomEntry.license !== expectedLicense) {
        errors.push(
          `SBOM license mismatch for "${pkgName}": expected "${expectedLicense}", got "${sbomEntry.license}"`,
        );
      }
    }

    const noticeEntry = noticeEntries.get(pkgName);
    if (!noticeEntry) {
      errors.push(
        `THIRD_PARTY_NOTICES.md is missing pinned table entry for ${categoryLabel} "${pkgName}" (expected version "${expectedVersion}", license "${expectedLicense}")`,
      );
      return;
    }
    if (noticeEntry.version !== expectedVersion) {
      errors.push(
        `THIRD_PARTY_NOTICES.md version drift for "${pkgName}": expected "${expectedVersion}", found "${noticeEntry.version}"`,
      );
    }
    if (expectedLicense && noticeEntry.license !== expectedLicense) {
      errors.push(
        `THIRD_PARTY_NOTICES.md license drift for "${pkgName}": expected "${expectedLicense}", found "${noticeEntry.license}"`,
      );
    }
  }

  // 3. Direct runtime dependencies (package.json "dependencies")
  for (const depName of Object.keys(pkg.dependencies ?? {})) {
    requireDocumentedPackage(depName, 'direct runtime dependency');
  }

  // 4. Bundled Studio client React packages (dist/client/)
  for (const clientPkg of BUNDLED_CLIENT_PACKAGES) {
    requireDocumentedPackage(clientPkg, 'bundled client package');
  }

  // 5. Compound LGPL-3.0-or-later packages & non-MIT/Apache-2.0/libvips-only transitive packages in SBOM
  const directAndBundledSet = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...BUNDLED_CLIENT_PACKAGES,
  ]);
  for (const [pkgName, info] of sbomComponents.entries()) {
    const isCompoundLgpl =
      info.license.includes('LGPL-3.0-or-later') && /\bAND\b/.test(info.license);
    if (isCompoundLgpl) {
      requireDocumentedPackage(pkgName, 'compound LGPL-3.0-or-later package');
      continue;
    }
    if (directAndBundledSet.has(pkgName)) continue;
    const isStandardTransitive =
      info.license === 'MIT' ||
      info.license === 'Apache-2.0' ||
      (info.license === 'LGPL-3.0-or-later' && pkgName.startsWith('@img/sharp-libvips-'));
    if (!isStandardTransitive) {
      requireDocumentedPackage(pkgName, `transitive (${info.license || 'unknown'}) package`);
    }
  }

  // 6. Verify every unique SPDX license category in SBOM is documented in THIRD_PARTY_NOTICES.md
  for (const license of [...sbomLicenses].sort()) {
    if (!notices.includes(`\`${license}\``)) {
      errors.push(
        `SPDX license category "${license}" present in generated SBOM is not documented in THIRD_PARTY_NOTICES.md`,
      );
    }
  }

  // 7. Verify no stale or mismatched version/license rows in THIRD_PARTY_NOTICES.md for any SBOM package
  for (const [pkgName, noticeEntry] of noticeEntries.entries()) {
    const sbomEntry = sbomComponents.get(pkgName);
    if (!sbomEntry) continue;
    if (noticeEntry.version !== sbomEntry.version) {
      errors.push(
        `THIRD_PARTY_NOTICES.md lists "${pkgName}@${noticeEntry.version}", but SBOM has "${sbomEntry.version}"`,
      );
    }
    if (sbomEntry.license && noticeEntry.license !== sbomEntry.license) {
      errors.push(
        `THIRD_PARTY_NOTICES.md lists "${pkgName}" with license "${noticeEntry.license}", but SBOM has "${sbomEntry.license}"`,
      );
    }
  }

  // 8. Verify external CLI tools are documented
  for (const tool of EXTERNAL_CLI_TOOLS) {
    if (!notices.includes(`\`${tool}\``)) {
      errors.push(`External CLI tool "${tool}" is missing from THIRD_PARTY_NOTICES.md`);
    }
  }

  if (errors.length > 0) {
    console.error('ERROR: Third-party notice verification failed:\n');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `OK: THIRD_PARTY_NOTICES.md matches package-lock.json and CycloneDX SBOM (${sbomComponents.size} components, ${sbomLicenses.size} license categories, root="${rootComponentName}").`,
  );
}

main();
