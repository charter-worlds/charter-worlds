#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/cli.ts
// CLI entrypoint for Charter Worlds Studio (127.0.0.1 loopback by default, $0 offline stub mode).

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BAKE_MAX_MAX_SPLATS,
  BAKE_MIN_MAX_SPLATS,
  BakeRunnerError,
  bakeRoomLocal,
  isBakePreset,
  runBakeDoctor,
  type BakePresetName,
} from './bake-runner.js';
import {
  ColabBakeError,
  bakeRoomColab,
  bakeTownColab,
  normalizeColabBakeConfig,
  runColabBakeDoctor,
  type ColabBakeConfig,
  type ColabTownBakeItem,
} from './colab-bake.js';
import { ColmapHealthError, inspectColmapDir } from './colmap-health.js';
import { ColmapParseError } from './colmap-parser.js';
import {
  exportEnginePack,
  isEngineExportTarget,
  type EngineExportTarget,
} from './engine-exporter.js';
import { exportStaticPlayer, startPlayerServer } from './player-exporter.js';
import { ProjectInitError, initCharterWorkspace } from './project-init.js';
import { ProjectStore } from './project-store.js';
import { createStudioServer } from './studio-server.js';
import {
  TarBundleError,
  exportProjectBundle,
  importProjectBundle,
  inspectProjectBundle,
} from './tar-bundle.js';
import {
  VoiceBakeError,
  bakeProjectVoices,
  type VoiceBakeBackend,
  type VoiceBakeFormat,
} from './voice-baker.js';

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
  charter-worlds init <dir> [--demo] [--living] [--force] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>]
    [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>]
    [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [bake-options] [colab-options]
    [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>]
    [voice-bake-options] [--json]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>]
    [--commercial-only] [--strip-nc]
  charter-worlds export engine <project-id | init-dir> --target <godot|unity|ue5|gltf>
    [--out <dir>] [--zip <pack.zip>] [--commercial-only] [--strip-nc]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz>
    [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]
  charter-worlds bundle inspect <file.cwbundle.tgz> [--json]

Options:
  --port <n>               TCP port to listen on (default: 4310 Studio / 4315 play, or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  --json                   Emit machine-readable JSON output for inspect colmap, doctor --bake,
                           bake (also silences stderr progress), bake-voices, and bundle inspect;
                           init, bundle export/import, and export player/engine always emit JSON
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit

Init Options:
  --demo                   Scaffold the 3-room MIT interactive demo (cloister-chapel-demo; default: 1-room starter)
  --living                 With --demo, scaffold The Chapel Threshold Living RPG Showcase (standees, 2-frame props, combat, parley, quests, equipment)
  --force                  Overwrite an existing project JSON inside <dir>

Local Apache-2.0 Bake & COLMAP Inspection Options ([bake-options], [colab-options]):
  --room <id>              Target room ID to attach the baked SH0 .spz v3 splat + WalkGrid
  --project <id>           Target project ID inside --data-dir (auto-detected if unique)
  --preset <name>          Local Brush preset: fast-5k (default, ~50s) | balanced-10k (~90s)
  --max-splats <n>         Cap baked Gaussians (1000..1000000): 60% COLMAP seed cap + Brush flag + SPZ clamp
  --dry-run                Validate inputs & print planned Apache-2.0 MapAnything + Brush argv without running
  --force-collapse         Proceed with Brush even if inspect colmap flags OPPOSITE_VIEW_COLLAPSE
  --bake                   Run local Apache-2.0 bake toolchain checks (python, mapanything, brush, ffmpeg)
  --colab                  Run bake / doctor on Google Colab Compute Units via @mcptoolshop/colab-compute (defaults to T4 fp16)
  --colab-gpu <chain>      Colab GPU chain: T4 (default) | auto (T4,L4) | L4,T4 | A100 | G4
  --colab-shape <shape>    Colab VM memory shape: standard (default) | high-mem (auto-guarded on L4/G4)
  --colab-cap <cu>         Hard aggregate Colab Compute Unit cap (default: 5.0)
  --colab-max-rate <r>     Optional launch-time max CU/hr rate ceiling
  --colab-wall-s <sec>     Hard Colab wall-clock limit in seconds (default: 3600)
  --colab-workers <n>      Horizontal Colab worker count for --batch town baking (1-2 on T4, auto-degrades on 412)
  --colab-session <name>   Colab session name / prefix (default: cw-bake)
  --batch <room=dir>       Repeatable room=framesDir pair for sharded 2x T4 Colab town baking

Voice Bake Options ([voice-bake-options], ITU-R BS.1770-4 -18.0 LUFS / -1.0 dBTP, <= 512 KiB/stem):
  --backend <mode>         Synthesis backend: python (default, Kokoro) | http (loopback) | synthetic (offline PCM)
  --url <loopback-url>     Loopback http:// endpoint required for --backend http (redirects blocked)
  --voice <id>             Approved Kokoro voice ID (default: node voiceId or soundboard default)
  --speed <0.5..2.0>       Speech rate multiplier between 0.5 and 2.0 (default: 1.0)
  --voice-license <SPDX>   SPDX license for baked stems (default: Apache-2.0 for python/synthetic; NOASSERTION for http)
  --format <fmt>           Output format: auto (default: 80k 24kHz .mp3 via ffmpeg, else 16kHz .wav) | mp3 | wav
  --force                  Re-bake all dialogue nodes instead of reusing cached stems
  --dry-run                Validate inputs and print planned voice stems without synthesizing or writing

Bundle, Player & Engine Export Options:
  --target <engine>        Target engine for export engine: godot|unity|ue5|gltf
  --out <path>             Output file for bundle export or folder for export player/engine
  --zip <file.zip>         Output deterministic PKZIP archive for export player or export engine
  --commercial-only        Fail export if any non-commercial (CC-BY-NC-SA-4.0) asset is present
  --strip-nc               With --commercial-only, omit NC assets and record them in omittedAssets[]
  --project-id <id>        Target project ID for bundle import (defaults to unique ID from bundle)
  --overwrite              Allow bundle import to replace an existing project with --project-id

Examples:
  charter-worlds init ./my-world --demo --living
  charter-worlds play cloister-chapel-demo --data-dir ./my-world
  charter-worlds --data-dir ./my-world
  charter-worlds export player cloister-chapel-demo --data-dir ./my-world --out ./dist-player

Environment:
  CHARTER_STUDIO_PORT      Override default Studio port (4310)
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
    }
  | {
      kind: 'inspect';
      inPath: string;
      json: boolean;
    };

export interface ExportPlayerCliCommand {
  kind: 'export-player';
  projectId: string;
  outDir?: string;
  zipPath?: string;
  commercialOnly: boolean;
  stripNc: boolean;
  dataDir: string;
}

export interface ExportEngineCliCommand {
  kind: 'export-engine';
  target: EngineExportTarget;
  projectId: string;
  outDir?: string;
  zipPath?: string;
  commercialOnly: boolean;
  stripNc: boolean;
  dataDir: string;
}

export type ExportCliCommand = ExportPlayerCliCommand | ExportEngineCliCommand;

export interface PlayCliCommand {
  kind: 'play';
  target: string;
  host: string;
  port: number;
  allowNonLoopback: boolean;
  dataDir: string;
  logLevel: LogLevel;
  debug: boolean;
}

export interface InitCliCommand {
  kind: 'init';
  targetDir: string;
  demo: boolean;
  living: boolean;
  force: boolean;
  json: boolean;
}

export interface InspectColmapCliCommand {
  kind: 'inspect-colmap';
  dirPath: string;
  json: boolean;
}

export interface DoctorBakeCliCommand {
  kind: 'doctor-bake';
  colab?: true;
  colabGpu?: string;
  colabShape?: string;
  json: boolean;
}

export interface BakeCliCommand {
  kind: 'bake';
  inputPath: string;
  roomId: string;
  projectId?: string;
  dataDir: string;
  preset: BakePresetName;
  maxSplats?: number;
  colab?: true;
  colabConfig?: ColabBakeConfig;
  batchRooms?: readonly ColabTownBakeItem[];
  dryRun: boolean;
  forceCollapse: boolean;
  json: boolean;
}

export interface BakeVoicesCliCommand {
  kind: 'bake-voices';
  projectTarget: string;
  dataDir: string;
  backend: VoiceBakeBackend;
  url?: string;
  voiceId?: string;
  speed?: number;
  voiceLicense?: string;
  format: VoiceBakeFormat;
  force: boolean;
  dryRun: boolean;
  json: boolean;
}

export function parseBakeVoicesArgs(argv: readonly string[]): BakeVoicesCliCommand | null {
  if (argv[0] !== 'bake-voices') return null;

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let backendRaw = 'python';
  let url: string | undefined;
  let voiceId: string | undefined;
  let speedRaw: string | undefined;
  let voiceLicense: string | undefined;
  let formatRaw = 'auto';
  let force = false;
  let dryRun = false;
  let json = false;
  const positionals: string[] = [];
  let endOfOpts = false;

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: 'Run "charter-worlds --help" to see bake-voices flags.',
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!endOfOpts && arg === '--') {
      endOfOpts = true;
    } else if (!endOfOpts && arg === '--dry-run') {
      dryRun = true;
    } else if (!endOfOpts && arg === '--force') {
      force = true;
    } else if (!endOfOpts && arg === '--json') {
      json = true;
    } else if (!endOfOpts && arg === '--debug') {
      // handled at top-level error formatting
    } else if (!endOfOpts && arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (!endOfOpts && arg === '--backend') {
      backendRaw = takeVal(i, arg).trim().toLowerCase();
      i++;
    } else if (!endOfOpts && arg.startsWith('--backend=')) {
      backendRaw = arg.slice('--backend='.length).trim().toLowerCase();
    } else if (!endOfOpts && arg === '--url') {
      url = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--url=')) {
      url = arg.slice('--url='.length).trim();
    } else if (!endOfOpts && arg === '--voice') {
      voiceId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--voice=')) {
      voiceId = arg.slice('--voice='.length).trim();
    } else if (!endOfOpts && arg === '--speed') {
      speedRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--speed=')) {
      speedRaw = arg.slice('--speed='.length).trim();
    } else if (!endOfOpts && arg === '--voice-license') {
      voiceLicense = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--voice-license=')) {
      voiceLicense = arg.slice('--voice-license='.length).trim();
    } else if (!endOfOpts && arg === '--format') {
      formatRaw = takeVal(i, arg).trim().toLowerCase();
      i++;
    } else if (!endOfOpts && arg.startsWith('--format=')) {
      formatRaw = arg.slice('--format='.length).trim().toLowerCase();
    } else if (!endOfOpts && arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown bake-voices flag: ${arg}`,
        hint: 'Use "charter-worlds bake-voices <project-id|init-dir> [--backend python|http|synthetic] [--url <loopback>] [--voice-license <SPDX>] [--dry-run] [--json]".',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const projectTarget = positionals[0];
  if (!projectTarget) {
    throw new CliExitError({
      code: 'INPUT_MISSING_PROJECT',
      message: 'bake-voices requires a <project-id | init-dir> target.',
      hint: 'Example: charter-worlds bake-voices cloister-chapel-demo --backend synthetic --json',
      retryable: false,
      exitCode: 1,
    });
  }

  if (backendRaw !== 'python' && backendRaw !== 'http' && backendRaw !== 'synthetic') {
    throw new CliExitError({
      code: 'INVALID_VOICE_BACKEND',
      message: `Unsupported --backend "${backendRaw}". Expected python, http, or synthetic.`,
      hint: 'Pass --backend python, --backend http, or --backend synthetic.',
      retryable: false,
      exitCode: 1,
    });
  }

  if (formatRaw !== 'auto' && formatRaw !== 'mp3' && formatRaw !== 'wav') {
    throw new CliExitError({
      code: 'INPUT_INVALID_FLAG',
      message: `Unsupported --format "${formatRaw}". Expected auto, mp3, or wav.`,
      hint: 'Pass --format auto, --format mp3, or --format wav.',
      retryable: false,
      exitCode: 1,
    });
  }

  let speed: number | undefined;
  if (speedRaw !== undefined) {
    const parsed = Number(speedRaw);
    if (!Number.isFinite(parsed) || parsed < 0.5 || parsed > 2.0) {
      throw new CliExitError({
        code: 'INVALID_VOICE_SPEED',
        message: `Invalid --speed "${speedRaw}" (expected a number between 0.5 and 2.0).`,
        hint: 'Example: --speed 1.0',
        retryable: false,
        exitCode: 1,
      });
    }
    speed = parsed;
  }

  return {
    kind: 'bake-voices',
    projectTarget,
    dataDir,
    backend: backendRaw,
    ...(url !== undefined ? { url } : {}),
    ...(voiceId !== undefined ? { voiceId } : {}),
    ...(speed !== undefined ? { speed } : {}),
    ...(voiceLicense !== undefined ? { voiceLicense } : {}),
    format: formatRaw,
    force,
    dryRun,
    json,
  };
}

export function parseInspectArgs(argv: readonly string[]): InspectColmapCliCommand | null {
  if (argv[0] !== 'inspect') return null;
  const sub = argv[1];
  if (sub !== 'colmap') {
    throw new CliExitError({
      code: 'INPUT_UNKNOWN_SUBCOMMAND',
      message: `Unknown inspect subcommand "${sub ?? ''}". Expected "colmap".`,
      hint: 'Example: charter-worlds inspect colmap ./sparse/0 --json',
      retryable: false,
      exitCode: 1,
    });
  }

  let json = false;
  const positionals: string[] = [];
  let endOfOpts = false;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!endOfOpts && arg === '--') {
      endOfOpts = true;
    } else if (!endOfOpts && arg === '--json') {
      json = true;
    } else if (!endOfOpts && arg === '--debug') {
      // handled at top-level error formatting
    } else if (!endOfOpts && arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown inspect colmap flag: ${arg}`,
        hint: 'Use "charter-worlds inspect colmap <dir> [--json]".',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const dirArg = positionals[0];
  if (!dirArg) {
    throw new CliExitError({
      code: 'INPUT_MISSING_DIR',
      message: 'inspect colmap requires a <dir> path.',
      hint: 'Example: charter-worlds inspect colmap ./sparse/0 --json',
      retryable: false,
      exitCode: 1,
    });
  }

  return {
    kind: 'inspect-colmap',
    dirPath: resolve(dirArg),
    json,
  };
}

export function parseDoctorArgs(argv: readonly string[]): DoctorBakeCliCommand | null {
  if (argv[0] !== 'doctor') return null;
  let json = false;
  let colab = false;
  let colabGpu: string | undefined;
  let colabShape: string | undefined;
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--bake') {
      // explicit bake mode
    } else if (arg === '--colab') {
      colab = true;
    } else if (arg === '--colab-gpu') {
      colabGpu = argv[++i];
    } else if (arg.startsWith('--colab-gpu=')) {
      colabGpu = arg.slice('--colab-gpu='.length);
    } else if (arg === '--colab-shape') {
      colabShape = argv[++i];
    } else if (arg.startsWith('--colab-shape=')) {
      colabShape = arg.slice('--colab-shape='.length);
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--debug') {
      // handled at top-level error formatting
    } else {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown doctor flag: ${arg}`,
        hint: 'Use "charter-worlds doctor --bake [--colab] [--json]".',
        retryable: false,
        exitCode: 1,
      });
    }
  }
  return {
    kind: 'doctor-bake',
    ...(colab ? { colab: true as const } : {}),
    ...(colabGpu ? { colabGpu } : {}),
    ...(colabShape ? { colabShape } : {}),
    json,
  };
}

export function parseBakeArgs(argv: readonly string[]): BakeCliCommand | null {
  if (argv[0] !== 'bake') return null;

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let roomId = '';
  let projectId: string | undefined;
  let presetRaw = 'fast-5k';
  let maxSplatsRaw: string | undefined;
  let dryRun = false;
  let forceCollapse = false;
  let json = false;
  let colab = false;
  let colabGpu: string | undefined;
  let colabShape: string | undefined;
  let colabCapRaw: string | undefined;
  let colabMaxRateRaw: string | undefined;
  let colabWallSRaw: string | undefined;
  let colabWorkersRaw: string | undefined;
  let colabSession: string | undefined;
  const batchRooms: ColabTownBakeItem[] = [];
  const positionals: string[] = [];
  let endOfOpts = false;

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: 'Run "charter-worlds --help" to see bake flags.',
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!endOfOpts && arg === '--') {
      endOfOpts = true;
    } else if (!endOfOpts && arg === '--dry-run') {
      dryRun = true;
    } else if (!endOfOpts && arg === '--force-collapse') {
      forceCollapse = true;
    } else if (!endOfOpts && arg === '--json') {
      json = true;
    } else if (!endOfOpts && arg === '--debug') {
      // handled at top-level error formatting
    } else if (!endOfOpts && arg === '--room') {
      roomId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--room=')) {
      roomId = arg.slice('--room='.length).trim();
    } else if (!endOfOpts && (arg === '--project' || arg === '--project-id')) {
      projectId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--project=')) {
      projectId = arg.slice('--project='.length).trim();
    } else if (!endOfOpts && arg.startsWith('--project-id=')) {
      projectId = arg.slice('--project-id='.length).trim();
    } else if (!endOfOpts && arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (!endOfOpts && arg === '--preset') {
      presetRaw = takeVal(i, arg).trim().toLowerCase();
      i++;
    } else if (!endOfOpts && arg.startsWith('--preset=')) {
      presetRaw = arg.slice('--preset='.length).trim().toLowerCase();
    } else if (!endOfOpts && arg === '--max-splats') {
      maxSplatsRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--max-splats=')) {
      maxSplatsRaw = arg.slice('--max-splats='.length).trim();
    } else if (!endOfOpts && arg === '--colab') {
      colab = true;
    } else if (!endOfOpts && arg === '--colab-gpu') {
      colab = true;
      colabGpu = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-gpu=')) {
      colab = true;
      colabGpu = arg.slice('--colab-gpu='.length).trim();
    } else if (!endOfOpts && arg === '--colab-shape') {
      colab = true;
      colabShape = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-shape=')) {
      colab = true;
      colabShape = arg.slice('--colab-shape='.length).trim();
    } else if (!endOfOpts && arg === '--colab-cap') {
      colab = true;
      colabCapRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-cap=')) {
      colab = true;
      colabCapRaw = arg.slice('--colab-cap='.length).trim();
    } else if (!endOfOpts && arg === '--colab-max-rate') {
      colab = true;
      colabMaxRateRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-max-rate=')) {
      colab = true;
      colabMaxRateRaw = arg.slice('--colab-max-rate='.length).trim();
    } else if (!endOfOpts && arg === '--colab-wall-s') {
      colab = true;
      colabWallSRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-wall-s=')) {
      colab = true;
      colabWallSRaw = arg.slice('--colab-wall-s='.length).trim();
    } else if (!endOfOpts && arg === '--colab-workers') {
      colab = true;
      colabWorkersRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-workers=')) {
      colab = true;
      colabWorkersRaw = arg.slice('--colab-workers='.length).trim();
    } else if (!endOfOpts && arg === '--colab-session') {
      colab = true;
      colabSession = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--colab-session=')) {
      colab = true;
      colabSession = arg.slice('--colab-session='.length).trim();
    } else if (!endOfOpts && (arg === '--batch' || arg.startsWith('--batch='))) {
      colab = true;
      const rawPair = arg === '--batch' ? takeVal(i++, arg).trim() : arg.slice('--batch='.length).trim();
      const eq = rawPair.indexOf('=');
      if (eq <= 0 || eq === rawPair.length - 1) {
        throw new CliExitError({
          code: 'INPUT_INVALID_BATCH',
          message: `Invalid --batch entry "${rawPair}". Expected <roomId>=<framesDir>.`,
          hint: 'Example: --batch courtyard=./frames/courtyard --batch nave=./frames/nave',
          retryable: false,
          exitCode: 1,
        });
      }
      batchRooms.push({
        roomId: rawPair.slice(0, eq).trim(),
        inputPath: rawPair.slice(eq + 1).trim(),
      });
    } else if (!endOfOpts && arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown bake flag: ${arg}`,
        hint: 'Use "charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--dry-run] [--json]".',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const inputPath = positionals[0] ?? '';
  if (batchRooms.length === 0) {
    if (!inputPath) {
      throw new CliExitError({
        code: 'INPUT_MISSING_PATH',
        message: 'bake requires a <framesDir|video> argument.',
        hint: 'Example: charter-worlds bake ./room-frames --room chapel-nave --preset fast-5k',
        retryable: false,
        exitCode: 1,
      });
    }
    if (!roomId) {
      throw new CliExitError({
        code: 'INPUT_MISSING_ROOM',
        message: 'bake requires --room <room-id>.',
        hint: 'Example: charter-worlds bake ./room-frames --room chapel-nave',
        retryable: false,
        exitCode: 1,
      });
    }
  }
  if (!isBakePreset(presetRaw)) {
    throw new CliExitError({
      code: 'INPUT_INVALID_PRESET',
      message: `Invalid bake preset "${presetRaw}". Expected "fast-5k" or "balanced-10k".`,
      hint: 'Use --preset fast-5k (default, ~50s) or --preset balanced-10k (~90s).',
      retryable: false,
      exitCode: 1,
    });
  }

  let maxSplats: number | undefined;
  if (maxSplatsRaw !== undefined) {
    if (!/^\d+$/.test(maxSplatsRaw)) {
      throw new CliExitError({
        code: 'INPUT_INVALID_MAX_SPLATS',
        message: `Invalid --max-splats value "${maxSplatsRaw}". Expected an integer between ${BAKE_MIN_MAX_SPLATS} and ${BAKE_MAX_MAX_SPLATS}.`,
        hint: 'Example: --max-splats 150000',
        retryable: false,
        exitCode: 1,
      });
    }
    const parsedMax = Number.parseInt(maxSplatsRaw, 10);
    if (!Number.isInteger(parsedMax) || parsedMax < BAKE_MIN_MAX_SPLATS || parsedMax > BAKE_MAX_MAX_SPLATS) {
      throw new CliExitError({
        code: 'INPUT_INVALID_MAX_SPLATS',
        message: `Invalid --max-splats value ${parsedMax}. Expected an integer between ${BAKE_MIN_MAX_SPLATS} and ${BAKE_MAX_MAX_SPLATS}.`,
        hint: 'Example: --max-splats 150000',
        retryable: false,
        exitCode: 1,
      });
    }
    maxSplats = parsedMax;
  }

  let colabConfig: ColabBakeConfig | undefined;
  if (colab) {
    try {
      colabConfig = normalizeColabBakeConfig({
        gpu: colabGpu,
        shape: colabShape,
        session: colabSession,
        workers:
          colabWorkersRaw !== undefined
            ? Number(colabWorkersRaw)
            : batchRooms.length > 1
              ? 2
              : 1,
        capCu: colabCapRaw !== undefined ? Number(colabCapRaw) : undefined,
        maxRateCuPerHr: colabMaxRateRaw !== undefined ? Number(colabMaxRateRaw) : undefined,
        wallMs: colabWallSRaw !== undefined ? Math.round(Number(colabWallSRaw) * 1000) : undefined,
      });
    } catch (err) {
      if (err instanceof ColabBakeError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint: err.hint,
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }
  }

  return {
    kind: 'bake',
    inputPath,
    roomId,
    projectId,
    dataDir,
    preset: presetRaw,
    ...(maxSplats !== undefined ? { maxSplats } : {}),
    ...(colab ? { colab: true as const } : {}),
    ...(colabConfig ? { colabConfig } : {}),
    ...(batchRooms.length > 0 ? { batchRooms } : {}),
    dryRun,
    forceCollapse,
    json,
  };
}

export function parseInitArgs(argv: readonly string[]): InitCliCommand | null {
  if (argv[0] !== 'init') return null;

  let demo = false;
  let living = false;
  let force = false;
  let json = false;
  const positionals: string[] = [];

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--demo') {
      demo = true;
    } else if (arg === '--living') {
      living = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--debug') {
      // handled at top-level error formatting
    } else if (arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown init flag: ${arg}`,
        hint: 'Use "charter-worlds init <dir> [--demo] [--living] [--force] [--json]".',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const dirArg = positionals[0];
  if (!dirArg) {
    throw new CliExitError({
      code: 'INPUT_MISSING_DIR',
      message: 'init requires a target <dir> argument.',
      hint: 'Example: charter-worlds init ./my-world --demo --living',
      retryable: false,
      exitCode: 1,
    });
  }

  if (living && !demo) {
    throw new CliExitError({
      code: 'INPUT_INVALID_FLAG',
      message: '--living requires --demo.',
      hint: 'Use "charter-worlds init <dir> --demo --living [--force] [--json]".',
      retryable: false,
      exitCode: 1,
    });
  }

  return {
    kind: 'init',
    targetDir: resolve(dirArg),
    demo,
    living,
    force,
    json,
  };
}

function resolveExportPlayerTarget(
  projectIdOrPath: string,
  dataDir: string,
): { worldsDir: string; projectId: string } {
  const candidateDir = resolve(projectIdOrPath);
  if (existsSync(candidateDir)) {
    try {
      if (statSync(candidateDir).isDirectory()) {
        const nestedWorlds = resolve(candidateDir, 'worlds');
        if (existsSync(nestedWorlds) && statSync(nestedWorlds).isDirectory()) {
          const worldIds = readdirSync(nestedWorlds, { withFileTypes: true })
            .filter(
              (d) =>
                d.isDirectory() && existsSync(resolve(nestedWorlds, d.name, 'project.charter.json')),
            )
            .map((d) => d.name)
            .sort();
          if (worldIds.length === 1) {
            return { worldsDir: nestedWorlds, projectId: worldIds[0]! };
          }
        }
      }
    } catch {
      // fall through to standard dataDir lookup
    }
  }
  return { worldsDir: resolve(dataDir, 'worlds'), projectId: projectIdOrPath };
}

export function parseBundleArgs(argv: readonly string[]): BundleCliCommand | null {
  if (argv[0] !== 'bundle') return null;
  const sub = argv[1];
  if (sub !== 'export' && sub !== 'import' && sub !== 'inspect') {
    throw new CliExitError({
      code: 'INPUT_UNKNOWN_SUBCOMMAND',
      message: `Unknown bundle subcommand "${sub ?? ''}". Expected "export", "import", or "inspect".`,
      hint: 'Use "charter-worlds bundle export|import|inspect ..."',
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
  let json = false;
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
    } else if (arg === '--json') {
      json = true;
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

  if (sub === 'inspect') {
    const inFile = positionals[0];
    if (!inFile) {
      throw new CliExitError({
        code: 'INPUT_MISSING_FILE',
        message: 'bundle inspect requires a <file.cwbundle.tgz> path.',
        hint: 'Example: charter-worlds bundle inspect chapel.cwbundle.tgz --json',
        retryable: false,
        exitCode: 1,
      });
    }
    return {
      kind: 'inspect',
      inPath: resolve(inFile),
      json,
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

export function parseExportArgs(argv: readonly string[]): ExportCliCommand | null {
  if (argv[0] !== 'export') return null;
  const sub = argv[1];
  if (sub !== 'player' && sub !== 'engine') {
    throw new CliExitError({
      code: 'INPUT_UNKNOWN_SUBCOMMAND',
      message: `Unknown export subcommand "${sub ?? ''}". Expected "player" or "engine".`,
      hint: 'Examples: charter-worlds export player <id> --out ./dist-world | charter-worlds export engine <id> --target godot --out ./godot-pack',
      retryable: false,
      exitCode: 1,
    });
  }

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let outDir: string | undefined;
  let zipPath: string | undefined;
  let targetRaw: string | undefined;
  let commercialOnly = false;
  let stripNc = false;
  const positionals: string[] = [];

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: `Run "charter-worlds --help" to see export ${sub} flags.`,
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
    } else if (arg === '--debug') {
      // handled at top-level error formatting
    } else if (arg === '--out') {
      outDir = resolve(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--out=')) {
      outDir = resolve(arg.slice('--out='.length));
    } else if (arg === '--zip') {
      zipPath = resolve(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--zip=')) {
      zipPath = resolve(arg.slice('--zip='.length));
    } else if (arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (sub === 'engine' && arg === '--target') {
      targetRaw = takeVal(i, arg).trim().toLowerCase();
      i++;
    } else if (sub === 'engine' && arg.startsWith('--target=')) {
      targetRaw = arg.slice('--target='.length).trim().toLowerCase();
    } else if (arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown export ${sub} flag: ${arg}`,
        hint: `Run "charter-worlds --help" to see valid export ${sub} flags.`,
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const projectId = positionals[0];
  if (!projectId) {
    throw new CliExitError({
      code: 'INPUT_MISSING_PROJECT_ID',
      message: `export ${sub} requires a <project-id> argument.`,
      hint:
        sub === 'engine'
          ? 'Example: charter-worlds export engine chapel-threshold --target godot --out ./godot-pack'
          : 'Example: charter-worlds export player chapel-threshold --out ./dist-world --zip ./chapel-itch.zip',
      retryable: false,
      exitCode: 1,
    });
  }
  if (!outDir && !zipPath) {
    throw new CliExitError({
      code: 'INPUT_MISSING_OUT',
      message: `export ${sub} requires at least one of --out <dir> or --zip <file.zip>.`,
      hint: 'Pass --out ./dist-pack and/or --zip ./pack.zip.',
      retryable: false,
      exitCode: 1,
    });
  }

  if (sub === 'engine') {
    if (!targetRaw || !isEngineExportTarget(targetRaw)) {
      throw new CliExitError({
        code: 'INPUT_INVALID_ENGINE_TARGET',
        message: `export engine requires --target <godot|unity|ue5|gltf> (received "${targetRaw ?? ''}").`,
        hint: 'Pass one of: --target godot, --target unity, --target ue5, or --target gltf.',
        retryable: false,
        exitCode: 1,
      });
    }
    return {
      kind: 'export-engine',
      target: targetRaw,
      projectId,
      outDir,
      zipPath,
      commercialOnly,
      stripNc,
      dataDir,
    };
  }

  return {
    kind: 'export-player',
    projectId,
    outDir,
    zipPath,
    commercialOnly,
    stripNc,
    dataDir,
  };
}

export function parsePlayArgs(argv: readonly string[]): PlayCliCommand | null {
  if (argv[0] !== 'play') return null;

  let host = process.env.CHARTER_STUDIO_HOST?.trim() || '127.0.0.1';
  let port = 4315;
  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let allowNonLoopback = false;
  let logLevel: LogLevel = 'normal';
  let debug = false;
  const positionals: string[] = [];

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: 'Run "charter-worlds --help" to see play flags.',
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--allow-non-loopback') {
      allowNonLoopback = true;
    } else if (arg === '--debug') {
      debug = true;
      logLevel = 'debug';
    } else if (arg === '--port') {
      port = Number(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    } else if (arg === '--host') {
      host = takeVal(i, arg);
      i++;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    } else if (arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (arg === '--log-level') {
      const val = takeVal(i, arg) as LogLevel;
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
    } else if (arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown play flag: ${arg}`,
        hint: 'Run "charter-worlds --help" to see valid play flags.',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const target = positionals[0];
  if (!target) {
    throw new CliExitError({
      code: 'INPUT_MISSING_TARGET',
      message: 'play requires a <bundle.cwbundle.tgz | project-id> argument.',
      hint: 'Example: charter-worlds play chapel.cwbundle.tgz',
      retryable: false,
      exitCode: 1,
    });
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliExitError({
      code: 'INPUT_INVALID_PORT',
      message: `Invalid port "${String(port)}".`,
      hint: 'Specify an integer port between 0 and 65535 (default 4315).',
      retryable: false,
      exitCode: 1,
    });
  }

  if (!isLoopbackHost(host) && !allowNonLoopback) {
    throw new CliExitError({
      code: 'PERM_NON_LOOPBACK_HOST',
      message: `Refusing to bind non-loopback host "${host}" without explicit opt-in.`,
      hint: 'Use --host 127.0.0.1 (default) or pass --allow-non-loopback if intentional.',
      retryable: false,
      exitCode: 1,
    });
  }

  return {
    kind: 'play',
    target,
    host,
    port,
    allowNonLoopback,
    dataDir,
    logLevel,
    debug,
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

function mapTarBundleErrorToCli(err: TarBundleError): CliExitError {
  return new CliExitError(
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

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const version = readPackageVersion();
  if (
    (argv[0] === 'init' ||
      argv[0] === 'bundle' ||
      argv[0] === 'export' ||
      argv[0] === 'play' ||
      argv[0] === 'inspect' ||
      argv[0] === 'doctor' ||
      argv[0] === 'bake') &&
    (argv[1] === '--help' || argv[1] === '-h')
  ) {
    printHelp(version);
    return;
  }

  const inspectCmd = parseInspectArgs(argv);
  if (inspectCmd) {
    try {
      const report = inspectColmapDir(inspectCmd.dirPath);
      if (inspectCmd.json) {
        console.log(JSON.stringify({ action: 'inspect-colmap', ...report }, null, 2));
      } else {
        const lines = [
          `COLMAP Pose-Health: ${report.status.toUpperCase()} (${report.blocking ? 'BLOCKING' : 'OK to bake'})`,
          `Directory: ${report.sparseDir ?? inspectCmd.dirPath}`,
          `Cameras: ${report.cameraCount} · Images: ${report.imageCount} · Sparse 3D Points: ${report.point3DCount}`,
          `Mode: ${report.mode} · Camera 0: ${report.camera0Name} · Yaw span: ${report.yawSpanDeg}°`,
          `Metrics: camSpan=${report.metrics.camSpan} m · coreExtent=${report.metrics.coreExtent ?? 'n/a'} m · parallax=${report.metrics.parallaxRatio ?? 'n/a'} · collapseRatio=${report.metrics.collapseRatio ?? 'n/a'}`,
        ];
        if (report.findings.length > 0) {
          lines.push('Findings:');
          for (const f of report.findings) {
            lines.push(`  [${f.severity.toUpperCase()}] ${f.code}: ${f.message} (${f.hint})`);
          }
        }
        console.log(lines.join('\n'));
      }
      return;
    } catch (err) {
      if (err instanceof ColmapHealthError || err instanceof ColmapParseError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint: 'Point inspect colmap to a directory containing COLMAP images.bin / images.txt (or sparse/0).',
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }
  }

  const doctorCmd = parseDoctorArgs(argv);
  if (doctorCmd) {
    if (doctorCmd.colab) {
      let colabCfg: ColabBakeConfig;
      try {
        colabCfg = normalizeColabBakeConfig({
          gpu: doctorCmd.colabGpu,
          shape: doctorCmd.colabShape,
        });
      } catch (err) {
        if (err instanceof ColabBakeError) {
          throw new CliExitError(
            { code: err.code, message: err.message, hint: err.hint, retryable: false, exitCode: 1 },
            err,
          );
        }
        throw err;
      }
      const report = await runColabBakeDoctor({ colab: colabCfg });
      if (doctorCmd.json) {
        console.log(JSON.stringify({ action: 'doctor-bake-colab', ...report }, null, 2));
      } else {
        console.log(
          [
            `Charter Worlds Colab Bake Doctor (${report.primaryCard} · dtype=${report.recommendedDtype} · poolCeiling=${report.poolCeiling})`,
            `Ready for Colab bake: ${report.ok ? 'YES' : 'NO'}`,
            `  GPU chain:   [${report.cardChain.join(', ')}] (shape: ${report.resolvedShape})`,
            `  Balance:     ${report.balanceCu !== null ? `${report.balanceCu.toFixed(2)} CU` : 'unknown'}`,
            `  Active VMs:  ${report.activeAssignments !== null ? String(report.activeAssignments) : 'unknown'}`,
            ...(report.errorMessage ? [`  Error:       ${report.errorMessage}`] : []),
          ].join('\n'),
        );
      }
      return;
    }

    const report = await runBakeDoctor();
    if (doctorCmd.json) {
      console.log(JSON.stringify({ action: 'doctor-bake', ...report }, null, 2));
    } else {
      const fmt = (ok: boolean) => (ok ? 'OK' : 'MISSING');
      const lines = [
        `Charter Worlds Local Bake Doctor (${report.commercialLicense} · ${report.modelId})`,
        `Ready for local GPU bake: ${report.ready ? 'YES' : 'NO'}`,
        `  python:     [${fmt(report.checks.python.found)}] ${report.checks.python.version ?? 'not found'}${report.checks.python.path ? ` (${report.checks.python.path})` : ''}`,
        `  mapanything:[${fmt(report.checks.mapAnythingApache.ready)}] ${report.checks.mapAnythingApache.note}`,
        `  brush:      [${fmt(report.checks.brush.found)}] ${report.checks.brush.version ?? 'not found'}${report.checks.brush.path ? ` (${report.checks.brush.path})` : ''}`,
        `  ffmpeg:     [${report.checks.ffmpeg.found ? 'OK' : 'OPTIONAL'}] ${report.checks.ffmpeg.version ?? report.checks.ffmpeg.note ?? 'not found'}`,
      ];
      if (report.recommendations.length > 0) {
        lines.push('Recommendations:');
        for (const rec of report.recommendations) {
          lines.push(`  - ${rec}`);
        }
      }
      console.log(lines.join('\n'));
    }
    return;
  }

  const bakeVoicesCmd = parseBakeVoicesArgs(argv);
  if (bakeVoicesCmd) {
    const resolvedTarget = resolveExportPlayerTarget(
      bakeVoicesCmd.projectTarget,
      bakeVoicesCmd.dataDir,
    );
    const store = new ProjectStore({ worldsDir: resolvedTarget.worldsDir });
    try {
      const result = await bakeProjectVoices(store, resolvedTarget.projectId, {
        backend: bakeVoicesCmd.backend,
        url: bakeVoicesCmd.url,
        voiceId: bakeVoicesCmd.voiceId,
        speed: bakeVoicesCmd.speed,
        voiceLicense: bakeVoicesCmd.voiceLicense,
        format: bakeVoicesCmd.format,
        force: bakeVoicesCmd.force,
        dryRun: bakeVoicesCmd.dryRun,
      });
      if (bakeVoicesCmd.json) {
        const { project: _proj, ...summary } = result;
        void _proj;
        console.log(JSON.stringify({ action: 'bake-voices', ...summary }, null, 2));
      } else if (result.dryRun) {
        console.log(
          [
            `Dry-run voice bake plan (${result.backend} · format=.${result.format} · target=-18 LUFS):`,
            `Project: ${result.projectId} · Nodes: ${result.totalNodes} (${result.cachedCount} cached, ${result.plannedCount} to bake)`,
            ...result.stems.map(
              (s) =>
                `  - [${s.status}] ${s.stemId} (${s.voiceId}@${s.speed}x · ${s.license}): "${s.captionText.slice(0, 72)}"`,
            ),
          ].join('\n'),
        );
      } else {
        console.log(
          [
            `Baked voices for "${result.projectId}" (${result.backend} · format=.${result.format} · -18 LUFS)`,
            `Nodes: ${result.totalNodes} · Baked: ${result.bakedCount} · Cached: ${result.cachedCount}`,
          ].join('\n'),
        );
      }
      return;
    } catch (err) {
      if (err instanceof VoiceBakeError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint: err.hint,
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }
  }

  const bakeCmd = parseBakeArgs(argv);
  if (bakeCmd) {
    const store = new ProjectStore({ worldsDir: resolve(bakeCmd.dataDir, 'worlds') });
    try {
      if (bakeCmd.colab && bakeCmd.colabConfig) {
        if (bakeCmd.batchRooms && bakeCmd.batchRooms.length > 0) {
          const summary = await bakeTownColab({
            store,
            projectId: bakeCmd.projectId,
            rooms: bakeCmd.batchRooms,
            preset: bakeCmd.preset,
            maxSplats: bakeCmd.maxSplats,
            dryRun: bakeCmd.dryRun,
            forceCollapse: bakeCmd.forceCollapse,
            colab: bakeCmd.colabConfig,
            onProgress: bakeCmd.json ? undefined : (msg) => console.error(`[bake:colab] ${msg}`),
          });
          if (bakeCmd.json) {
            console.log(JSON.stringify(summary, null, 2));
          } else {
            console.log(
              [
                `Colab sharded town bake (${summary.dryRun ? 'DRY-RUN' : 'COMPLETE'} · project=${summary.projectId})`,
                `Workers: ${summary.provisionedWorkers}/${summary.requestedWorkers} · Succeeded: ${summary.succeeded}/${summary.rooms.length} · Est. CU: ${summary.estimatedCuSpent.toFixed(3)} · Stopped: ${summary.allSessionsStopped}`,
              ].join('\n'),
            );
          }
          return;
        }

        const result = await bakeRoomColab({
          store,
          inputPath: bakeCmd.inputPath,
          roomId: bakeCmd.roomId,
          projectId: bakeCmd.projectId,
          preset: bakeCmd.preset,
          maxSplats: bakeCmd.maxSplats,
          dryRun: bakeCmd.dryRun,
          forceCollapse: bakeCmd.forceCollapse,
          colab: bakeCmd.colabConfig,
          onProgress: bakeCmd.json ? undefined : (msg) => console.error(`[bake:colab] ${msg}`),
        });
        if (bakeCmd.json) {
          if (result.dryRun) {
            console.log(JSON.stringify(result, null, 2));
          } else {
            const { project: _proj, ...summary } = result;
            void _proj;
            console.log(JSON.stringify(summary, null, 2));
          }
        } else if (result.dryRun) {
          console.log(
            [
              `Dry-run Colab bake plan (${result.license} · ${result.modelId} · ${result.colab.primaryCard} ${result.colab.recommendedDtype} · cap=${result.colab.capCu} CU):`,
              `Target: project=${result.projectId}, room=${result.roomId}, input=${result.inputKind} (${result.inputPath})`,
              ...result.plannedSteps.map((s, idx) => `  ${idx + 1}. [${s.where}] ${s.step}: ${s.detail}`),
            ].join('\n'),
          );
        } else {
          console.log(
            [
              `Colab-baked room "${result.roomId}" in project "${result.projectId}" (${result.colab.card} ${result.colab.recommendedDtype} · ${result.preset.name})`,
              `Stored Splat: ${result.splatRelativePath} (${(result.splatByteLength / 1024).toFixed(1)} KB, ${result.gaussianCount ?? 0} gaussians)`,
              `Est. CU: ${result.colab.estimatedCuSpent.toFixed(3)} · VM stopped: ${result.colab.sessionStopped}`,
            ].join('\n'),
          );
        }
        return;
      }

      const result = await bakeRoomLocal({
        store,
        inputPath: bakeCmd.inputPath,
        roomId: bakeCmd.roomId,
        projectId: bakeCmd.projectId,
        preset: bakeCmd.preset,
        maxSplats: bakeCmd.maxSplats,
        dryRun: bakeCmd.dryRun,
        forceCollapse: bakeCmd.forceCollapse,
        onProgress: bakeCmd.json ? undefined : (msg) => console.error(`[bake] ${msg}`),
      });
      if (bakeCmd.json) {
        if (result.dryRun) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          const { project: _proj, ...summary } = result;
          void _proj;
          console.log(JSON.stringify(summary, null, 2));
        }
      } else if (result.dryRun) {
        console.log(
          [
            `Dry-run bake plan (${result.license} · ${result.modelId} · preset=${result.preset.name} / ${result.preset.steps} steps):`,
            `Target: project=${result.projectId}, room=${result.roomId}, input=${result.inputKind} (${result.inputPath})`,
            ...result.plannedSteps.map(
              (s, idx) => `  ${idx + 1}. ${s.step}: ${s.executable ?? s.tool} ${s.argv.join(' ')}`,
            ),
          ].join('\n'),
        );
      } else {
        console.log(
          [
            `Baked room "${result.roomId}" in project "${result.projectId}" (${result.license} · ${result.preset.name})`,
            `Frames: ${result.frameCount} · COLMAP health: ${result.colmapHealth.status.toUpperCase()} (${result.captureEnvelope.mode})`,
            `Stored Splat: ${result.splatRelativePath} (${(result.splatByteLength / 1024).toFixed(1)} KB, ${result.gaussianCount ?? 0} gaussians, ${result.ingestReport.compressionRatio}x compaction)`,
            `WalkGrid: ${result.walkGrid.width}x${result.walkGrid.height} (${result.walkGrid.reachableCellCount} walkable cells)`,
          ].join('\n'),
        );
      }
      return;
    } catch (err) {
      if (err instanceof BakeRunnerError || err instanceof ColabBakeError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint: err.hint,
            retryable: err instanceof ColabBakeError ? err.retryable : false,
            exitCode: 1,
          },
          err,
        );
      }
      if (err instanceof ColmapHealthError || err instanceof ColmapParseError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint: 'Inspect the COLMAP output directory or run `charter-worlds inspect colmap <dir> --json`.',
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }
  }

  const initCmd = parseInitArgs(argv);
  if (initCmd) {
    try {
      const result = await initCharterWorkspace({
        targetDir: initCmd.targetDir,
        demo: initCmd.demo,
        living: initCmd.living,
        force: initCmd.force,
      });
      console.log(
        JSON.stringify({
          ...result,
          nextCommands: {
            play: `charter-worlds play ${result.projectId} --data-dir "${result.targetDir}"`,
            studio: `charter-worlds --data-dir "${result.targetDir}"`,
            exportPlayer: `charter-worlds export player ${result.projectId} --data-dir "${result.targetDir}" --out ./dist-player`,
            ...(result.living
              ? {
                  bakeVoices: `charter-worlds bake-voices ${result.projectId} --data-dir "${result.targetDir}" --backend python`,
                }
              : {}),
          },
        }),
      );
      return;
    } catch (err) {
      if (err instanceof ProjectInitError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint:
              err.code === 'INIT_TARGET_EXISTS'
                ? 'Pass --force to overwrite the existing Charter Worlds project.'
                : 'Inspect the target directory permissions and retry.',
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }
  }

  const bundleCmd = parseBundleArgs(argv);
  if (bundleCmd) {
    try {
      if (bundleCmd.kind === 'inspect') {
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
        const info = inspectProjectBundle(rawTgz);
        if (bundleCmd.json) {
          console.log(JSON.stringify({ action: 'inspect', ...info }, null, 2));
        } else {
          const ncSummary = info.commercialSafe
            ? 'Commercial-safe: yes (0 NC assets)'
            : `Commercial-safe: NO (${info.nonCommercialAssets.length} NC asset(s): ${info.nonCommercialAssets.map((a) => `${a.path} [${a.license}]`).join(', ')})`;
          const auditErrors = info.reachabilityAudit.findings.filter((f) => f.severity === 'error');
          const reachSummary = info.solvable
            ? `Reachability: solvable (${info.reachabilityAudit.reachableRoomIds.length}/${info.roomCount} rooms · ${info.discoverableCount} discoverables)`
            : `Reachability: SOFT-LOCK / ERROR (${auditErrors.map((f) => `${f.code}: ${f.message}`).join('; ')})`;
          console.log(
            [
              `Bundle: ${info.name} (${info.projectId}) · genre: ${info.genre}`,
              `Rooms: ${info.roomCount} · Exits: ${info.exitCount} · Baked 3DGS Splats: ${info.bakedSplatCount} · Anchors: ${info.anchorCount} · 3D Portals: ${info.portalAnchorCount} · 3D Hotspots: ${info.hotspotAnchorCount}`,
              `Files: ${info.fileCount} · Size: ${info.compressedBytes} B compressed / ${info.totalDecompressedBytes} B unpacked`,
              `SHA-256: ${info.sha256}`,
              ncSummary,
              reachSummary,
            ].join('\n'),
          );
        }
        return;
      }

      const store = new ProjectStore({ worldsDir: resolve(bundleCmd.dataDir, 'worlds') });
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
        throw mapTarBundleErrorToCli(err);
      }
      throw err;
    }
  }

  const exportCmd = parseExportArgs(argv);
  if (exportCmd) {
    const resolvedTarget = resolveExportPlayerTarget(exportCmd.projectId, exportCmd.dataDir);
    const store = new ProjectStore({ worldsDir: resolvedTarget.worldsDir });
    try {
      if (exportCmd.kind === 'export-engine') {
        const exported = exportEnginePack(store, resolvedTarget.projectId, {
          target: exportCmd.target,
          outDir: exportCmd.outDir,
          zipPath: exportCmd.zipPath,
          commercialOnly: exportCmd.commercialOnly,
          stripNc: exportCmd.stripNc,
        });
        console.log(
          JSON.stringify({
            action: 'export-engine',
            target: exported.target,
            projectId: exported.projectId,
            projectName: exported.projectName,
            fileCount: exported.fileCount,
            bakedRoomCount: exported.bakedRoomCount,
            outDir: exported.outDir,
            zipPath: exported.zipPath,
            zipSha256: exported.zipSha256,
            zipBytes: exported.zipBytes,
            commercialOnly: exported.manifest.commercialOnly,
            omittedAssets: exported.omittedAssets,
          }),
        );
        return;
      }

      const exported = exportStaticPlayer(store, resolvedTarget.projectId, {
        outDir: exportCmd.outDir,
        zipPath: exportCmd.zipPath,
        commercialOnly: exportCmd.commercialOnly,
        stripNc: exportCmd.stripNc,
      });
      console.log(
        JSON.stringify({
          action: 'export-player',
          projectId: exported.projectId,
          projectName: exported.projectName,
          fileCount: exported.fileCount,
          outDir: exported.outDir,
          zipPath: exported.zipPath,
          zipSha256: exported.zipSha256,
          zipBytes: exported.zipBytes,
          commercialOnly: exported.manifest.commercialOnly,
          omittedAssets: exported.omittedAssets,
        }),
      );
      return;
    } catch (err) {
      if (err instanceof TarBundleError) {
        throw mapTarBundleErrorToCli(err);
      }
      throw err;
    }
  }

  const playCmd = parsePlayArgs(argv);
  if (playCmd) {
    let instance;
    try {
      instance = await startPlayerServer({
        target: playCmd.target,
        host: playCmd.host,
        port: playCmd.port,
        dataDir: playCmd.dataDir,
      });
    } catch (err) {
      if (err instanceof TarBundleError) {
        throw mapTarBundleErrorToCli(err);
      }
      throw err;
    }

    if (playCmd.logLevel !== 'silent') {
      console.log(
        `[charter-worlds] v${version} Walkable Player serving "${instance.projectName}" (${instance.sourceKind}) at ${instance.url} (read-only · $0.00/s)`,
      );
    }

    const shutdownPlay = async (signal: string) => {
      if (playCmd.logLevel !== 'silent') {
        console.log(`\n[charter-worlds] Received ${signal}, shutting down player cleanly...`);
      }
      await instance.close();
      process.exit(0);
    };

    process.on('SIGINT', () => void shutdownPlay('SIGINT'));
    process.on('SIGTERM', () => void shutdownPlay('SIGTERM'));
    return;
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

  const instance = await createStudioServer({
    host: opts.host,
    port: opts.port,
    allowNonLoopback: opts.allowNonLoopback,
    worldsDir: resolve(opts.dataDir, 'worlds'),
    ledgerPath: resolve(opts.dataDir, 'spend-ledger.json'),
    activeRescuePath: resolve(opts.dataDir, 'active-genie4-session.json'),
    chapelFixturePath: resolve(PACKAGE_ROOT, 'fixtures/chapel-threshold.json'),
    staticClientDir: resolve(PACKAGE_ROOT, 'dist/client'),
    staticPlayerDir: resolve(PACKAGE_ROOT, 'dist/player'),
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
