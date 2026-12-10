#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/cli.ts
// CLI entrypoint for Charter Worlds Studio (127.0.0.1 loopback by default, $0 offline stub mode).

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectStore } from './project-store.js';
import { createStudioServer } from './studio-server.js';
import { TarBundleError, exportProjectBundle, importProjectBundle } from './tar-bundle.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(THIS_DIR, '../..');

export type LogLevel = 'silent' | 'normal' | 'verbose' | 'debug';

export interface StructuredCliError {
  code: string;
  message: string;
  hint: string;
  retryable: boolean;
  exitCode: 1 | 2;
}

export class CliExitError extends Error {
  readonly structured: StructuredCliError;
  constructor(structured: StructuredCliError, cause?: unknown) {
    super(structured.message, cause ? { cause } : undefined);
    this.name = 'CliExitError';
    this.structured = structured;
  }
}

export interface CliOptions {
  help: boolean;
  version: boolean;
  host: string;
  port: number;
  dataDir: string;
  allowNonLoopback: boolean;
  logLevel: LogLevel;
  debug: boolean;
}

export function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function redactSecrets(input: string): string {
  let out = input.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]');
  for (const envKey of ['GEMINI_API_KEY', 'GOOGLE_API_KEY']) {
    const val = process.env[envKey];
    if (val && val.length >= 6) {
      out = out.split(val).join('[REDACTED]');
    }
  }
  return out;
}

export function loadDotEnvIfPresent(dataDir: string): void {
  const candidates = [resolve(dataDir, '.env'), resolve(process.cwd(), '.env')];
  for (const envPath of candidates) {
    if (!existsSync(envPath)) continue;
    for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim();
      if (!(key in process.env) || process.env[key] === '') {
        process.env[key] = val;
      }
    }
    break;
  }
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

export function printHelp(version: string): void {
  console.log(`charter-worlds v${version} — Walkable neural room & town authoring studio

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

Environment:
  CHARTER_STUDIO_PORT      Override default port (4310)
  CHARTER_STUDIO_HOST      Override default bind host (127.0.0.1)
  CHARTER_DATA_DIR         Override default local data directory (./data)
  GEMINI_API_KEY           Optional server-side key for opt-in genie-4 bursts`);
}

export type BundleCliCommand =
  | {
      kind: 'export';
      projectId: string;
      outPath: string;
      commercialOnly: boolean;
      stripNc: boolean;
      dataDir: string;
    }
  | {
      kind: 'import';
      inPath: string;
      projectId?: string;
      overwrite: boolean;
      dataDir: string;
    };

export function parseBundleArgs(argv: readonly string[]): BundleCliCommand | null {
  if (argv[0] !== 'bundle') return null;
  const sub = argv[1];
  if (sub !== 'export' && sub !== 'import') {
    throw new CliExitError({
      code: 'INPUT_UNKNOWN_SUBCOMMAND',
      message: `Unknown bundle subcommand "${sub ?? ''}". Expected "export" or "import".`,
      hint: 'Use "charter-worlds bundle export <id> --out <file>" or "charter-worlds bundle import <file>".',
      retryable: false,
      exitCode: 1,
    });
  }

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let outPath = '';
  let commercialOnly = false;
  let stripNc = false;
  let projectId: string | undefined;
  let overwrite = false;
  const positionals: string[] = [];

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: 'Run "charter-worlds --help" to see bundle flags.',
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--commercial-only') {
      commercialOnly = true;
    } else if (arg === '--strip-nc') {
      stripNc = true;
    } else if (arg === '--overwrite') {
      overwrite = true;
    } else if (arg === '--debug') {
      // handled at top-level error formatting
    } else if (arg === '--out') {
      outPath = resolve(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--out=')) {
      outPath = resolve(arg.slice('--out='.length));
    } else if (arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (arg === '--project-id') {
      projectId = takeVal(i, arg);
      i++;
    } else if (arg.startsWith('--project-id=')) {
      projectId = arg.slice('--project-id='.length);
    } else if (arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown bundle flag: ${arg}`,
        hint: 'Run "charter-worlds --help" to see valid bundle flags.',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  if (sub === 'export') {
    const targetId = positionals[0];
    if (!targetId) {
      throw new CliExitError({
        code: 'INPUT_MISSING_PROJECT_ID',
        message: 'bundle export requires a <project-id> argument.',
        hint: 'Example: charter-worlds bundle export chapel-threshold --out chapel.cwbundle.tgz',
        retryable: false,
        exitCode: 1,
      });
    }
    if (!outPath) {
      throw new CliExitError({
        code: 'INPUT_MISSING_OUT',
        message: 'bundle export requires --out <file.cwbundle.tgz>.',
        hint: 'Example: charter-worlds bundle export chapel-threshold --out chapel.cwbundle.tgz',
        retryable: false,
        exitCode: 1,
      });
    }
    return {
      kind: 'export',
      projectId: targetId,
      outPath,
      commercialOnly,
      stripNc,
      dataDir,
    };
  }

  const inFile = positionals[0];
  if (!inFile) {
    throw new CliExitError({
      code: 'INPUT_MISSING_FILE',
      message: 'bundle import requires a <file.cwbundle.tgz> path.',
      hint: 'Example: charter-worlds bundle import chapel.cwbundle.tgz',
      retryable: false,
      exitCode: 1,
    });
  }
  return {
    kind: 'import',
    inPath: resolve(inFile),
    projectId,
    overwrite,
    dataDir,
  };
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  let help = false;
  let version = false;
  let host = process.env.CHARTER_STUDIO_HOST?.trim() || '127.0.0.1';
  const rawEnvPort = process.env.CHARTER_STUDIO_PORT?.trim() || '4310';
  let port = Number(rawEnvPort);
  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let allowNonLoopback = false;
  let logLevel: LogLevel = 'normal';
  let debug = false;

  const takeValue = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: `Run "charter-worlds --help" to see valid flags.`,
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-V') {
      version = true;
    } else if (arg === '--allow-non-loopback') {
      allowNonLoopback = true;
    } else if (arg === '--debug') {
      debug = true;
      logLevel = 'debug';
    } else if (arg === '--port') {
      const val = takeValue(i, arg);
      i++;
      port = Number(val);
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    } else if (arg === '--host') {
      host = takeValue(i, arg);
      i++;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    } else if (arg === '--data-dir') {
      dataDir = resolve(takeValue(i, arg));
      i++;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (arg === '--log-level') {
      const val = takeValue(i, arg) as LogLevel;
      i++;
      if (!['silent', 'normal', 'verbose', 'debug'].includes(val)) {
        throw new CliExitError({
          code: 'INPUT_INVALID_LOG_LEVEL',
          message: `Invalid log level "${val}".`,
          hint: 'Use one of: silent, normal, verbose, debug.',
          retryable: false,
          exitCode: 1,
        });
      }
      logLevel = val;
      if (val === 'debug') debug = true;
    } else {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown CLI argument: ${arg}`,
        hint: 'Run "charter-worlds --help" for usage.',
        retryable: false,
        exitCode: 1,
      });
    }
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliExitError({
      code: 'INPUT_INVALID_PORT',
      message: `Invalid port "${String(port)}".`,
      hint: 'Specify an integer port between 0 and 65535 (default 4310).',
      retryable: false,
      exitCode: 1,
    });
  }

  if (!help && !version && !isLoopbackHost(host) && !allowNonLoopback) {
    throw new CliExitError({
      code: 'PERM_NON_LOOPBACK_HOST',
      message: `Refusing to bind non-loopback host "${host}" without explicit opt-in.`,
      hint: 'Use --host 127.0.0.1 (default) or pass --allow-non-loopback if intentional.',
      retryable: false,
      exitCode: 1,
    });
  }

  return { help, version, host, port, dataDir, allowNonLoopback, logLevel, debug };
}

export function formatStructuredError(err: unknown, debug: boolean): { exitCode: number; payload: string } {
  const structured: StructuredCliError =
    err instanceof CliExitError
      ? err.structured
      : {
          code: 'RUNTIME_START_FAILED',
          message: err instanceof Error ? err.message : String(err),
          hint: 'Check port availability and directory permissions, or pass --debug for details.',
          retryable: true,
          exitCode: 2,
        };

  const out: Record<string, unknown> = {
    code: structured.code,
    message: redactSecrets(structured.message),
    hint: structured.hint,
    retryable: structured.retryable,
  };
  if (debug && err instanceof Error && err.stack) {
    out.stack = redactSecrets(err.stack);
  }
  return { exitCode: structured.exitCode, payload: JSON.stringify(out) };
}

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const version = readPackageVersion();
  if (argv[0] === 'bundle' && (argv[1] === '--help' || argv[1] === '-h')) {
    printHelp(version);
    return;
  }

  const bundleCmd = parseBundleArgs(argv);
  if (bundleCmd) {
    const store = new ProjectStore({ worldsDir: resolve(bundleCmd.dataDir, 'worlds') });
    try {
      if (bundleCmd.kind === 'export') {
        const exported = exportProjectBundle(store, bundleCmd.projectId, {
          commercialOnly: bundleCmd.commercialOnly,
          stripNc: bundleCmd.stripNc,
        });
        mkdirSync(dirname(bundleCmd.outPath), { recursive: true });
        writeFileSync(bundleCmd.outPath, exported.tgzBuffer);
        console.log(
          JSON.stringify({
            action: 'export',
            projectId: bundleCmd.projectId,
            outPath: bundleCmd.outPath,
            sha256: exported.sha256,
            byteLength: exported.tgzBuffer.byteLength,
            fileCount: exported.manifest.files.length,
            commercialOnly: exported.manifest.commercialOnly,
            omittedAssets: exported.manifest.omittedAssets,
          }),
        );
        return;
      }

      if (!existsSync(bundleCmd.inPath)) {
        throw new CliExitError({
          code: 'INPUT_FILE_NOT_FOUND',
          message: `Bundle file not found: ${bundleCmd.inPath}`,
          hint: 'Check the path to your .cwbundle.tgz file and retry.',
          retryable: false,
          exitCode: 1,
        });
      }
      const rawTgz = readFileSync(bundleCmd.inPath);
      const imported = importProjectBundle(store, rawTgz, {
        projectId: bundleCmd.projectId,
        overwrite: bundleCmd.overwrite,
      });
      console.log(
        JSON.stringify({
          action: 'import',
          projectId: imported.project.id,
          name: imported.project.name,
          roomCount: imported.project.rooms.length,
          fileCount: imported.manifest.files.length,
          commercialOnly: imported.manifest.commercialOnly,
          omittedAssets: imported.omittedAssets,
        }),
      );
      return;
    } catch (err) {
      if (err instanceof TarBundleError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint:
              err.code === 'NON_COMMERCIAL_ASSET'
                ? 'Pass --strip-nc alongside --commercial-only to omit non-commercial assets.'
                : 'Verify the bundle file integrity and project ID.',
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }
  }

  const opts = parseCliArgs(argv);

  if (opts.version) {
    console.log(version);
    return;
  }
  if (opts.help) {
    printHelp(version);
    return;
  }

  loadDotEnvIfPresent(opts.dataDir);

  const archAnchorCandidate = resolve(PACKAGE_ROOT, 'spike/evidence/chapel-nave.arch.jpg');
  const instance = await createStudioServer({
    host: opts.host,
    port: opts.port,
    worldsDir: resolve(opts.dataDir, 'worlds'),
    ledgerPath: resolve(opts.dataDir, 'spend-ledger.json'),
    activeRescuePath: resolve(opts.dataDir, 'active-genie4-session.json'),
    chapelFixturePath: resolve(PACKAGE_ROOT, 'spike/fixtures/chapel-threshold.json'),
    chapelPhase0AnchorPath: existsSync(archAnchorCandidate) ? archAnchorCandidate : undefined,
    staticClientDir: resolve(PACKAGE_ROOT, 'dist/client'),
  });

  if (opts.logLevel !== 'silent') {
    console.log(
      `[charter-worlds] v${version} Studio Server listening at ${instance.url} (ws=${instance.url.replace('http', 'ws')}/api/stage · default=stub $0.00/s)`,
    );
  }

  const shutdown = async (signal: string) => {
    if (opts.logLevel !== 'silent') {
      console.log(`\n[charter-worlds] Received ${signal}, shutting down cleanly...`);
    }
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

function isDirectCliInvocation(): boolean {
  if (typeof process.argv[1] !== 'string' || !process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  if (resolve(process.argv[1]) === resolve(selfPath)) return true;
  try {
    return realpathSync(process.argv[1]) === realpathSync(selfPath);
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  runCli().catch((err) => {
    const debugFlag = process.argv.includes('--debug');
    const formatted = formatStructuredError(err, debugFlag);
    console.error(`[charter-worlds] ${formatted.payload}`);
    process.exit(formatted.exitCode);
  });
}
