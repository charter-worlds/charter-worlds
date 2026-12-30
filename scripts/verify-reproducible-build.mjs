// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/verify-reproducible-build.mjs
// Cross-platform deterministic build gate: archives HEAD into two distinct temp directories,
// builds both cleanly under UTC + SOURCE_DATE_EPOCH, and verifies byte-identical SHA-256 across
// every file in dist/ and every unpacked entry produced by `npm pack`.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { checkBundlePaths } from './check-bundle-paths.mjs';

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

const NPM_CLI_JS = resolveNpmCliJs();

function runNpm(args, cwd, env) {
  if (NPM_CLI_JS) {
    return execFileSync(process.execPath, [NPM_CLI_JS, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  return execFileSync('npm', args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function hashDirectoryTree(rootDir) {
  const hashes = new Map();
  const stack = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop();
    const entries = readdirSync(cur, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const relPosix = relative(rootDir, full).replace(/\\/g, '/');
        const bytes = readFileSync(full);
        checkBundlePaths(relPosix, bytes);
        const digest = createHash('sha256').update(bytes).digest('hex');
        hashes.set(relPosix, digest);
      }
    }
  }
  return new Map([...hashes.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function compareTrees(label, mapA, mapB) {
  const keysA = [...mapA.keys()];
  const keysB = [...mapB.keys()];
  const diffs = [];

  for (const key of keysA) {
    if (!mapB.has(key)) {
      diffs.push(`${label}: missing in build B -> ${key}`);
    } else if (mapA.get(key) !== mapB.get(key)) {
      diffs.push(
        `${label}: hash mismatch on ${key} (A=${mapA.get(key)} vs B=${mapB.get(key)})`,
      );
    }
  }
  for (const key of keysB) {
    if (!mapA.has(key)) {
      diffs.push(`${label}: extra in build B -> ${key}`);
    }
  }

  if (diffs.length > 0) {
    throw new Error(`Reproducible build check failed (${diffs.length} diffs):\n${diffs.join('\n')}`);
  }

  const treeHash = createHash('sha256');
  for (const [k, v] of mapA.entries()) {
    treeHash.update(`${v}  ${k}\n`, 'utf8');
  }
  return { count: mapA.size, treeSha256: treeHash.digest('hex') };
}

function findPackedTarball(dir) {
  const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz'));
  if (!tgz) {
    throw new Error(`No .tgz artifact produced by npm pack in ${dir}`);
  }
  return join(dir, tgz);
}

const CLI_USAGE = `Usage: node scripts/verify-reproducible-build.mjs [options]

Archives HEAD into two temporary directories, builds both cleanly under UTC +
SOURCE_DATE_EPOCH, and verifies byte-identical SHA-256 across dist/ and npm pack.

Options:
  --json      Emit pure JSON output (omit trailing REPRODUCIBLE_BUILD_OK line)
  -h, --help  Show this help message and exit`;

function parseCliArgs(argv) {
  const opts = { help: false, json: false };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    console.log(CLI_USAGE);
    return;
  }
  let opts;
  try {
    opts = parseCliArgs(rawArgs);
  } catch (err) {
    console.error(`[verify-reproducible-build] ${err instanceof Error ? err.message : String(err)}`);
    console.error(CLI_USAGE);
    process.exit(1);
  }

  const repoRoot = process.cwd();
  const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const sourceDateEpoch =
    process.env.SOURCE_DATE_EPOCH ||
    execFileSync('git', ['log', '-1', '--format=%ct', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  const tempRoot = mkdtempSync(join(tmpdir(), 'cw-repro-root-'));
  const archiveTar = join(tempRoot, 'head.tar');
  const dirA = mkdtempSync(join(tmpdir(), 'cw-repro-a-'));
  const dirB = mkdtempSync(join(tmpdir(), 'cw-repro-b-'));
  const unpackA = join(tempRoot, 'unpack-a');
  const unpackB = join(tempRoot, 'unpack-b');

  try {
    mkdirSync(unpackA, { recursive: true });
    mkdirSync(unpackB, { recursive: true });

    execFileSync('git', ['archive', '--format=tar', '-o', archiveTar, 'HEAD'], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    execFileSync('tar', ['-xf', archiveTar, '-C', dirA], { stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('tar', ['-xf', archiveTar, '-C', dirB], { stdio: ['ignore', 'pipe', 'pipe'] });

    const buildEnv = {
      ...process.env,
      SOURCE_DATE_EPOCH: sourceDateEpoch,
      TZ: 'UTC',
      LC_ALL: 'C',
    };
    delete buildEnv.NODE_ENV;

    const buildTargets = [
      { label: 'A', dir: dirA },
      { label: 'B', dir: dirB },
    ];
    for (const { label, dir } of buildTargets) {
      console.error(`[verify-reproducible-build] Build ${label}: running npm ci...`);
      runNpm(['ci', '--no-audit', '--no-fund'], dir, buildEnv);
      console.error(`[verify-reproducible-build] Build ${label}: running npm run build...`);
      runNpm(['run', 'build'], dir, buildEnv);
      console.error(`[verify-reproducible-build] Build ${label}: running npm pack...`);
      runNpm(['pack', '--silent'], dir, buildEnv);
    }

    const distA = hashDirectoryTree(join(dirA, 'dist'));
    const distB = hashDirectoryTree(join(dirB, 'dist'));
    const distResult = compareTrees('dist', distA, distB);

    const tgzA = findPackedTarball(dirA);
    const tgzB = findPackedTarball(dirB);
    execFileSync('tar', ['-xzf', tgzA, '-C', unpackA], { stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('tar', ['-xzf', tgzB, '-C', unpackB], { stdio: ['ignore', 'pipe', 'pipe'] });

    const packA = hashDirectoryTree(unpackA);
    const packB = hashDirectoryTree(unpackB);
    const packResult = compareTrees('npm-pack', packA, packB);

    console.log(
      JSON.stringify(
        {
          status: 'REPRODUCIBLE_BUILD_OK',
          commitSha,
          sourceDateEpoch,
          distFiles: distResult.count,
          distTreeSha256: distResult.treeSha256,
          packFiles: packResult.count,
          packTreeSha256: packResult.treeSha256,
        },
        null,
        2,
      ),
    );
    if (!opts.json) {
      console.log('REPRODUCIBLE_BUILD_OK');
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
}

main();
