// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/generate-prod-sbom.mjs
// Generates a complete, locked production CycloneDX SBOM from package.json + package-lock.json
// without npm 11 Arborist's `:not(.dev)` omission of shared prod+dev packages (e.g. ws, semver).
// Uses zero network calls, preserves exact committed SHA-512 integrity hashes, and cleans up in finally.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// Client UI packages declared in devDependencies (to keep `npm install charter-worlds` lean)
// that Vite bundles into published `dist/client/` (`vite.config.ts` `react-vendor` chunk).
const BUNDLED_CLIENT_DEPS = ['react', 'react-dom'];

function resolveLockEntryKey(lockPackages, parentKey, depName) {
  let cursor = parentKey;
  while (cursor) {
    const nestedKey = `${cursor}/node_modules/${depName}`;
    if (Object.prototype.hasOwnProperty.call(lockPackages, nestedKey)) {
      return nestedKey;
    }
    const idx = cursor.lastIndexOf('/node_modules/');
    cursor = idx === -1 ? '' : cursor.slice(0, idx);
  }
  const hoistedKey = `node_modules/${depName}`;
  return Object.prototype.hasOwnProperty.call(lockPackages, hoistedKey) ? hoistedKey : null;
}

function collectBundledClientLockKeys(lockPackages, directNames) {
  const collected = new Set();
  const queue = [];

  for (const name of directNames) {
    const key = resolveLockEntryKey(lockPackages, '', name);
    if (!key) {
      throw new Error(`Bundled client package "${name}" is missing from package-lock.json`);
    }
    if (!collected.has(key)) {
      collected.add(key);
      queue.push(key);
    }
  }

  while (queue.length > 0) {
    const currentKey = queue.shift();
    const entry = lockPackages[currentKey];
    if (!entry || typeof entry !== 'object') continue;
    const childDeps = {
      ...(entry.dependencies ?? {}),
      ...(entry.optionalDependencies ?? {}),
    };
    for (const depName of Object.keys(childDeps)) {
      const resolvedKey = resolveLockEntryKey(lockPackages, currentKey, depName);
      if (resolvedKey && !collected.has(resolvedKey)) {
        collected.add(resolvedKey);
        queue.push(resolvedKey);
      }
    }
  }

  return collected;
}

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
  const lockPackages = lock.packages ?? {};

  const bundledDirectSpecs = {};
  for (const depName of BUNDLED_CLIENT_DEPS) {
    const spec = pkg.devDependencies?.[depName] ?? pkg.dependencies?.[depName];
    if (!spec) {
      throw new Error(`Bundled client package "${depName}" is missing from package.json`);
    }
    bundledDirectSpecs[depName] = spec;
  }

  const bundledClientKeys = collectBundledClientLockKeys(lockPackages, BUNDLED_CLIENT_DEPS);

  const prodPkg = {
    ...pkg,
    dependencies: {
      ...(pkg.dependencies ?? {}),
      ...bundledDirectSpecs,
    },
  };
  delete prodPkg.devDependencies;
  delete prodPkg.peerDependencies;
  delete prodPkg.peerDependenciesMeta;

  const prodPackages = {};
  for (const [key, entry] of Object.entries(lockPackages)) {
    if (key === '') {
      const rootEntry = {
        ...entry,
        dependencies: {
          ...(entry.dependencies ?? {}),
          ...bundledDirectSpecs,
        },
      };
      delete rootEntry.devDependencies;
      delete rootEntry.peerDependencies;
      delete rootEntry.peerDependenciesMeta;
      prodPackages[''] = rootEntry;
      continue;
    }
    if (bundledClientKeys.has(key)) {
      const cloned = { ...entry };
      delete cloned.dev;
      delete cloned.devOptional;
      delete cloned.peer;
      prodPackages[key] = cloned;
      continue;
    }
    if (entry && (entry.dev === true || entry.devOptional === true || entry.peer === true)) {
      continue;
    }
    prodPackages[key] = entry;
  }

  const prodLock = {
    ...lock,
    packages: prodPackages,
  };

  const tempRoot = mkdtempSync(join(tmpdir(), 'cw-prod-sbom-'));
  const stageDirName = String(pkg.name || 'charter-worlds')
    .replace(/^@/, '')
    .replace(/[\\/]+/g, '-');
  const stageDir = join(tempRoot, stageDirName);

  try {
    mkdirSync(stageDir, { recursive: true });
    writeFileSync(join(stageDir, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n', 'utf8');
    writeFileSync(
      join(stageDir, 'package-lock.json'),
      JSON.stringify(prodLock, null, 2) + '\n',
      'utf8',
    );

    const npmCliJs = resolveNpmCliJs();
    const sbomArgs = [
      'sbom',
      '--sbom-format=cyclonedx',
      '--omit=dev',
      '--package-lock-only',
    ];
    const sbomRaw = npmCliJs
      ? execFileSync(process.execPath, [npmCliJs, ...sbomArgs], {
          cwd: stageDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : execFileSync('npm', sbomArgs, {
          cwd: stageDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });

    // Validate JSON output and normalize metadata.component.name to package.json name
    const sbom = JSON.parse(sbomRaw);
    if (sbom?.metadata?.component && typeof sbom.metadata.component === 'object') {
      sbom.metadata.component.name = pkg.name;
    }
    process.stdout.write(`${JSON.stringify(sbom, null, 2)}\n`);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
