// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/generate-prod-sbom.mjs
// Generates a complete, locked production CycloneDX SBOM from package.json + package-lock.json
// without npm 11 Arborist's `:not(.dev)` omission of shared prod+dev packages (e.g. ws, semver).
// Uses zero network calls, preserves exact committed SHA-512 integrity hashes, and cleans up in finally.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

function resolveNpmCliJs() {
  const fromEnv = process.env.npm_execpath;
  if (fromEnv && /\.[cm]?js$/i.test(fromEnv) && existsSync(fromEnv)) {
    return fromEnv;
  }
  const execDir = dirname(process.execPath);
  const candidates = [
    resolve(execDir, 'node_modules/npm/bin/npm-cli.js'),
    resolve(execDir, '../lib/node_modules/npm/bin/npm-cli.js'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function main() {
  const repoRoot = process.cwd();
  const pkgPath = resolve(repoRoot, 'package.json');
  const lockPath = resolve(repoRoot, 'package-lock.json');

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

  const prodPkg = { ...pkg };
  delete prodPkg.devDependencies;

  const prodPackages = {};
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (key === '') {
      const rootEntry = { ...entry };
      delete rootEntry.devDependencies;
      prodPackages[''] = rootEntry;
      continue;
    }
    if (entry && (entry.dev === true || entry.devOptional === true)) {
      continue;
    }
    prodPackages[key] = entry;
  }

  const prodLock = {
    ...lock,
    packages: prodPackages,
  };

  const tempDir = mkdtempSync(join(tmpdir(), 'cw-prod-sbom-'));
  try {
    writeFileSync(join(tempDir, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n', 'utf8');
    writeFileSync(
      join(tempDir, 'package-lock.json'),
      JSON.stringify(prodLock, null, 2) + '\n',
      'utf8',
    );

    const npmCliJs = resolveNpmCliJs();
    const sbomArgs = [
      'sbom',
      '--sbom-format=cyclonedx',
      '--omit=dev',
      '--omit=peer',
      '--package-lock-only',
    ];
    const sbomRaw = npmCliJs
      ? execFileSync(process.execPath, [npmCliJs, ...sbomArgs], {
          cwd: tempDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : execFileSync('npm', sbomArgs, {
          cwd: tempDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });

    // Validate JSON output before writing to stdout
    JSON.parse(sbomRaw);
    process.stdout.write(sbomRaw.endsWith('\n') ? sbomRaw : `${sbomRaw}\n`);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main();
