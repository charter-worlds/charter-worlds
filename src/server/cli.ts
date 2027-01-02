#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/cli.ts
// CLI entrypoint for Charter Worlds Studio (127.0.0.1 loopback by default, $0 offline stub mode).

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { BlockoutError, readBlockoutFile } from './room-blockout.js';
import { fileURLToPath } from 'node:url';
import {
  CanonContractError,
} from '../shared/canon-contract.js';
import {
  SPDX_ASSET_LICENSES,
  inferAssetLicenseProvenance,
  type SpdxAssetLicense,
} from '../shared/schema.js';
import {
  BAKE_MAX_MAX_SPLATS,
  BAKE_MIN_MAX_SPLATS,
  BakeRunnerError,
  bakeRoomLocal,
  bakeTownLocal,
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
import { redactSecrets, type LogLevel } from './path-guard.js';
import { exportStaticPlayer, startPlayerServer } from './player-exporter.js';
import {
  INIT_GENRES,
  ProjectInitError,
  initCharterWorkspace,
  isInitGenreKey,
  type InitGenreKey,
} from './project-init.js';
import { ProjectStore } from './project-store.js';
import {
  StarterPackBridgeError,
  bridgeStarterPack,
  type BridgedSpriteSourceKind,
} from './starter-pack-bridge.js';
import {
  SpriteCodecError,
  sortDirectionalFramePaths,
  stitchTurnaroundFramesToPng,
  type StandeeSpriteKind,
} from './sprite-codec.js';
import { createStudioServer } from './studio-server.js';
import {
  importCanonBundle,
  inspectCanonInput,
} from './canon-bundle.js';
import {
  TarBundleError,
  auditProjectWorkspace,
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

export { redactSecrets, type LogLevel };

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
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>]
    [--name <title>] [--force] [--pretty] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only]
    [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>]
    (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>)
    | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>]
    [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds bridge-starter-pack <world-dir> [--anchors <file>] [--out <manifest.json>]
    [--placeholders-dir <dir>] [--project <project-id | init-dir | project.charter.json>]
    [--data-dir <dir>] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>]
    [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>]
    [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [bake-options] [colab-options]
    [--dry-run] [--force-collapse] [--json]
  charter-worlds bake --batch <room=dir> [--batch <room=dir>...] [bake-options] [colab-options]
    [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>]
    [voice-bake-options] [--json]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>]
    [--commercial-only] [--strip-nc] [--allow-unsolvable]
  charter-worlds export engine <project-id | init-dir> --target <godot|unity|ue5|gltf>
    [--out <dir>] [--zip <pack.zip>] [--blockout <plan.json>] [--commercial-only] [--strip-nc] [--allow-unsolvable]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz>
    [--commercial-only] [--strip-nc] [--allow-unsolvable]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]
  charter-worlds bundle inspect <file.cwbundle.tgz> [--json]
  charter-worlds canon import <file.cwcanon.tgz | world-manifest.json>
    [--data-dir <dir>] [--project-id <id>] [--overwrite] [--json]
  charter-worlds canon inspect <file.cwcanon.tgz | world-manifest.json> [--json]

Options:
  --port <n>               TCP port to listen on (default: 4310 Studio / 4315 play, or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  --json                   Emit machine-readable JSON output for audit, import-sprite, inspect colmap,
                           doctor --bake, bake (also silences stderr progress), bake-voices, and bundle inspect;
                           init emits JSON by default (pass --pretty for human-readable output)
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit

Init Options:
  --demo                   Scaffold the 3-room MIT interactive demo (cloister-chapel-demo; default: 1-room starter)
  --living                 With --demo, scaffold The Chapel Threshold Living RPG Showcase (standees, 2-frame props, combat, parley, quests, equipment)
  --town                   Scaffold a solvable 3-room starter town tailored to --genre
  --genre <name>           Curated starter genre: gothic (default) | frontier | scifi | noir
  --name <title>           Custom project display title (derives slug project ID)
  --pretty, --human        Print human-readable init summary with next commands instead of raw JSON
  --force                  Overwrite an existing project JSON inside <dir>

Audit & Sprite Import Options:
  --strict                 With audit, fail with exit 1 if any warning findings are present
  --room <id>              Target room ID for import-sprite (or bake)
  --occupant <id>          Target occupant ID in --room for import-sprite
  --hotspot <id>           Target interactable hotspot ID in --room for import-sprite
  --state <id>             Optional prop state ID when targeting --hotspot with import-sprite
  --sheet <file>           Single cutout or horizontal strip image (PNG/WebP/JPEG) for import-sprite
  --frames-dir <dir>       Directory of 1..8 directional (N,NE,E,SE,S,SW,W,NW) or prop frames to stitch
  --kind <kind>            Standee kind: cutout-1dir | turnaround-4dir | turnaround-8dir | prop-strip
  --frame-count <1..8>     Explicit frame count for prop-strip sheets
  --license <SPDX>         SPDX license for imported sprites (e.g. MIT, CC0-1.0, Apache-2.0)
  --attribution <text>     Optional provenance attribution string for imported sprites
  --generator <id>         Optional generator ID stamp (e.g. facet-turnaround)
  --manifest <batch.json>  Batch JSON file importing multiple sprites in one command

Local Apache-2.0 Bake & COLMAP Inspection Options ([bake-options], [colab-options]):
  --room <id>              Target room ID to attach the baked SH0 .spz v3 splat + WalkGrid
  --project <id>           Target project ID inside --data-dir (auto-detected if unique)
  --preset <name>          Local Brush preset: fast-5k (default, ~50s) | balanced-10k (~90s)
  --max-splats <n>         Cap baked Gaussians (1000..1000000): 60% COLMAP seed cap + Brush flag + SPZ clamp
  --timeout-s <sec>        Per-subprocess timeout ceiling in seconds for local ffmpeg/python/brush steps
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
  --batch <room=dir>       Repeatable room=framesDir pair for sequential local (or --colab sharded) town baking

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
  --blockout <plan.json>   Export authored collision grids and portal triggers for unbaked rooms
  --out <path>             Output file for bundle export or folder for export player/engine
  --zip <file.zip>         Output deterministic PKZIP archive for export player or export engine
  --commercial-only        Fail export or audit if any non-commercial (CC-BY-NC-SA-4.0 / NOASSERTION) asset is present
  --strip-nc               With --commercial-only, omit NC assets and record them in omittedAssets[]
  --allow-unsolvable       Allow exporting a draft world even if reachability auditing reports solvable=false
  --project-id <id>        Target project ID for bundle import (defaults to unique ID from bundle)
  --overwrite              Allow bundle import to replace an existing project with --project-id

Examples:
  charter-worlds init ./my-world --demo --living
  charter-worlds init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty
  charter-worlds audit ./my-world --commercial-only --json
  charter-worlds import-sprite ./my-world --room chapel-nave --occupant warden --frames-dir ./warden-8dir --license MIT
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
      allowUnsolvable: boolean;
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
  allowUnsolvable: boolean;
  dataDir: string;
}

export interface ExportEngineCliCommand {
  kind: 'export-engine';
  target: EngineExportTarget;
  blockoutFile?: string;
  projectId: string;
  outDir?: string;
  zipPath?: string;
  commercialOnly: boolean;
  stripNc: boolean;
  allowUnsolvable: boolean;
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
  town: boolean;
  genre?: InitGenreKey;
  name?: string;
  pretty: boolean;
  force: boolean;
  json: boolean;
}

export interface AuditCliCommand {
  kind: 'audit';
  projectTarget: string;
  dataDir: string;
  commercialOnly: boolean;
  strict: boolean;
  json: boolean;
}

export interface ImportSpriteCliCommand {
  kind: 'import-sprite';
  projectTarget: string;
  dataDir: string;
  roomId?: string;
  occupantId?: string;
  hotspotId?: string;
  stateId?: string;
  sheetPath?: string;
  framesDir?: string;
  manifestPath?: string;
  spriteKind?: StandeeSpriteKind;
  frameCount?: number;
  license?: SpdxAssetLicense;
  attribution?: string;
  generatorId?: string;
  worldHeightMeters?: number;
  worldWidthMeters?: number;
  dryRun: boolean;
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
  timeoutMs?: number;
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
  let timeoutSRaw: string | undefined;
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
    } else if (!endOfOpts && arg === '--timeout-s') {
      timeoutSRaw = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--timeout-s=')) {
      timeoutSRaw = arg.slice('--timeout-s='.length).trim();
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

  let timeoutMs: number | undefined;
  if (timeoutSRaw !== undefined) {
    const parsedTimeout = Number(timeoutSRaw);
    if (!Number.isFinite(parsedTimeout) || parsedTimeout < 1 || parsedTimeout > 86_400) {
      throw new CliExitError({
        code: 'INPUT_INVALID_TIMEOUT',
        message: `Invalid --timeout-s value "${timeoutSRaw}". Expected a number of seconds between 1 and 86400.`,
        hint: 'Example: --timeout-s 1800',
        retryable: false,
        exitCode: 1,
      });
    }
    timeoutMs = Math.round(parsedTimeout * 1000);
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
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(colab ? { colab: true as const } : {}),
    ...(colabConfig ? { colabConfig } : {}),
    ...(batchRooms.length > 0 ? { batchRooms } : {}),
    dryRun,
    forceCollapse,
    json,
  };
}

export function parseAuditArgs(argv: readonly string[]): AuditCliCommand | null {
  if (argv[0] !== 'audit') return null;

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let commercialOnly = false;
  let strict = false;
  let json = false;
  const positionals: string[] = [];
  let endOfOpts = false;

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: 'Run "charter-worlds audit --help" to see audit flags.',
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
    } else if (!endOfOpts && arg === '--commercial-only') {
      commercialOnly = true;
    } else if (!endOfOpts && arg === '--strict') {
      strict = true;
    } else if (!endOfOpts && arg === '--json') {
      json = true;
    } else if (!endOfOpts && arg === '--debug') {
      // handled at top-level error formatting
    } else if (!endOfOpts && arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (!endOfOpts && arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown audit flag: ${arg}`,
        hint: 'Use "charter-worlds audit <project-id|init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]".',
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
      message: 'audit requires a <project-id | init-dir> target.',
      hint: 'Example: charter-worlds audit ./my-world --commercial-only --json',
      retryable: false,
      exitCode: 1,
    });
  }

  return {
    kind: 'audit',
    projectTarget,
    dataDir,
    commercialOnly,
    strict,
    json,
  };
}

const VALID_SPRITE_KINDS = new Set<StandeeSpriteKind>([
  'cutout-1dir',
  'turnaround-4dir',
  'turnaround-8dir',
  'prop-strip',
]);

function parseSpdxLicenseArg(raw: string, flagName: string): SpdxAssetLicense {
  const trimmed = raw.trim();
  if (!(SPDX_ASSET_LICENSES as readonly string[]).includes(trimmed)) {
    throw new CliExitError({
      code: 'INPUT_INVALID_LICENSE',
      message: `Unsupported ${flagName} "${trimmed}". Allowed: ${SPDX_ASSET_LICENSES.join(', ')}.`,
      hint: 'Example: --license MIT or --license CC0-1.0',
      retryable: false,
      exitCode: 1,
    });
  }
  return trimmed as SpdxAssetLicense;
}

export function parseImportSpriteArgs(argv: readonly string[]): ImportSpriteCliCommand | null {
  if (argv[0] !== 'import-sprite') return null;

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let roomId: string | undefined;
  let occupantId: string | undefined;
  let hotspotId: string | undefined;
  let stateId: string | undefined;
  let sheetPath: string | undefined;
  let framesDir: string | undefined;
  let manifestPath: string | undefined;
  let spriteKind: StandeeSpriteKind | undefined;
  let frameCount: number | undefined;
  let license: SpdxAssetLicense | undefined;
  let attribution: string | undefined;
  let generatorId: string | undefined;
  let worldHeightMeters: number | undefined;
  let worldWidthMeters: number | undefined;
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
        hint: 'Run "charter-worlds import-sprite --help" to see valid flags.',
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
    } else if (!endOfOpts && arg === '--json') {
      json = true;
    } else if (!endOfOpts && arg === '--debug') {
      // handled at top-level error formatting
    } else if (!endOfOpts && arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (!endOfOpts && arg === '--room') {
      roomId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--room=')) {
      roomId = arg.slice('--room='.length).trim();
    } else if (!endOfOpts && arg === '--occupant') {
      occupantId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--occupant=')) {
      occupantId = arg.slice('--occupant='.length).trim();
    } else if (!endOfOpts && arg === '--hotspot') {
      hotspotId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--hotspot=')) {
      hotspotId = arg.slice('--hotspot='.length).trim();
    } else if (!endOfOpts && arg === '--state') {
      stateId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--state=')) {
      stateId = arg.slice('--state='.length).trim();
    } else if (!endOfOpts && arg === '--sheet') {
      sheetPath = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--sheet=')) {
      sheetPath = resolve(arg.slice('--sheet='.length));
    } else if (!endOfOpts && arg === '--frames-dir') {
      framesDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--frames-dir=')) {
      framesDir = resolve(arg.slice('--frames-dir='.length));
    } else if (!endOfOpts && arg === '--manifest') {
      manifestPath = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--manifest=')) {
      manifestPath = resolve(arg.slice('--manifest='.length));
    } else if (!endOfOpts && arg === '--kind') {
      const k = takeVal(i, arg).trim() as StandeeSpriteKind;
      i++;
      if (!VALID_SPRITE_KINDS.has(k)) {
        throw new CliExitError({
          code: 'INPUT_INVALID_KIND',
          message: `Unsupported --kind "${k}". Expected cutout-1dir, turnaround-4dir, turnaround-8dir, or prop-strip.`,
          hint: 'Example: --kind turnaround-8dir',
          retryable: false,
          exitCode: 1,
        });
      }
      spriteKind = k;
    } else if (!endOfOpts && arg.startsWith('--kind=')) {
      const k = arg.slice('--kind='.length).trim() as StandeeSpriteKind;
      if (!VALID_SPRITE_KINDS.has(k)) {
        throw new CliExitError({
          code: 'INPUT_INVALID_KIND',
          message: `Unsupported --kind "${k}". Expected cutout-1dir, turnaround-4dir, turnaround-8dir, or prop-strip.`,
          hint: 'Example: --kind turnaround-8dir',
          retryable: false,
          exitCode: 1,
        });
      }
      spriteKind = k;
    } else if (!endOfOpts && arg === '--frame-count') {
      const n = Number(takeVal(i, arg));
      i++;
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        throw new CliExitError({
          code: 'INPUT_INVALID_FLAG',
          message: `Invalid --frame-count "${String(n)}". Expected an integer between 1 and 8.`,
          hint: 'Example: --frame-count 2',
          retryable: false,
          exitCode: 1,
        });
      }
      frameCount = n;
    } else if (!endOfOpts && arg.startsWith('--frame-count=')) {
      const n = Number(arg.slice('--frame-count='.length));
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        throw new CliExitError({
          code: 'INPUT_INVALID_FLAG',
          message: `Invalid --frame-count "${String(n)}". Expected an integer between 1 and 8.`,
          hint: 'Example: --frame-count 2',
          retryable: false,
          exitCode: 1,
        });
      }
      frameCount = n;
    } else if (!endOfOpts && arg === '--license') {
      license = parseSpdxLicenseArg(takeVal(i, arg), '--license');
      i++;
    } else if (!endOfOpts && arg.startsWith('--license=')) {
      license = parseSpdxLicenseArg(arg.slice('--license='.length), '--license');
    } else if (!endOfOpts && arg === '--attribution') {
      attribution = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--attribution=')) {
      attribution = arg.slice('--attribution='.length).trim();
    } else if (!endOfOpts && arg === '--generator') {
      generatorId = takeVal(i, arg).trim();
      i++;
    } else if (!endOfOpts && arg.startsWith('--generator=')) {
      generatorId = arg.slice('--generator='.length).trim();
    } else if (!endOfOpts && arg === '--world-height') {
      const n = Number(takeVal(i, arg));
      i++;
      if (!Number.isFinite(n) || n < 0.25 || n > 4.0) {
        throw new CliExitError({
          code: 'INPUT_INVALID_FLAG',
          message: `Invalid --world-height "${String(n)}". Expected 0.25..4.0 meters.`,
          hint: 'Example: --world-height 1.72',
          retryable: false,
          exitCode: 1,
        });
      }
      worldHeightMeters = n;
    } else if (!endOfOpts && arg.startsWith('--world-height=')) {
      const n = Number(arg.slice('--world-height='.length));
      if (!Number.isFinite(n) || n < 0.25 || n > 4.0) {
        throw new CliExitError({
          code: 'INPUT_INVALID_FLAG',
          message: `Invalid --world-height "${String(n)}". Expected 0.25..4.0 meters.`,
          hint: 'Example: --world-height 1.72',
          retryable: false,
          exitCode: 1,
        });
      }
      worldHeightMeters = n;
    } else if (!endOfOpts && arg === '--world-width') {
      const n = Number(takeVal(i, arg));
      i++;
      if (!Number.isFinite(n) || n < 0.15 || n > 1.6) {
        throw new CliExitError({
          code: 'INPUT_INVALID_FLAG',
          message: `Invalid --world-width "${String(n)}". Expected 0.15..1.6 meters.`,
          hint: 'Example: --world-width 0.72',
          retryable: false,
          exitCode: 1,
        });
      }
      worldWidthMeters = n;
    } else if (!endOfOpts && arg.startsWith('--world-width=')) {
      const n = Number(arg.slice('--world-width='.length));
      if (!Number.isFinite(n) || n < 0.15 || n > 1.6) {
        throw new CliExitError({
          code: 'INPUT_INVALID_FLAG',
          message: `Invalid --world-width "${String(n)}". Expected 0.15..1.6 meters.`,
          hint: 'Example: --world-width 0.72',
          retryable: false,
          exitCode: 1,
        });
      }
      worldWidthMeters = n;
    } else if (!endOfOpts && arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown import-sprite flag: ${arg}`,
        hint: 'Run "charter-worlds import-sprite --help" to see valid flags.',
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
      message: 'import-sprite requires a <project-id | init-dir> target.',
      hint: 'Example: charter-worlds import-sprite ./my-world --room chapel-nave --occupant warden --frames-dir ./frames',
      retryable: false,
      exitCode: 1,
    });
  }

  if (!manifestPath) {
    if (!roomId) {
      throw new CliExitError({
        code: 'INPUT_MISSING_ROOM',
        message: 'import-sprite requires --room <room-id> (or --manifest <batch.json>).',
        hint: 'Pass --room <room-id> and either --occupant <id> or --hotspot <id>.',
        retryable: false,
        exitCode: 1,
      });
    }
    if ((occupantId && hotspotId) || (!occupantId && !hotspotId)) {
      throw new CliExitError({
        code: 'INPUT_INVALID_TARGET',
        message: 'import-sprite requires exactly one of --occupant <id> or --hotspot <id>.',
        hint: 'Pass --occupant <id> for a character standee or --hotspot <id> [--state <id>] for a prop.',
        retryable: false,
        exitCode: 1,
      });
    }
    if (stateId && !hotspotId) {
      throw new CliExitError({
        code: 'INPUT_INVALID_FLAG',
        message: '--state may only be used alongside --hotspot <id>.',
        hint: 'Remove --state or target a prop with --hotspot <id>.',
        retryable: false,
        exitCode: 1,
      });
    }
    if ((sheetPath && framesDir) || (!sheetPath && !framesDir)) {
      throw new CliExitError({
        code: 'INPUT_INVALID_SOURCE',
        message: 'import-sprite requires exactly one of --sheet <file> or --frames-dir <dir>.',
        hint: 'Pass --sheet ./strip.png for a pre-stitched strip or --frames-dir ./frames for directional PNGs.',
        retryable: false,
        exitCode: 1,
      });
    }
  }

  return {
    kind: 'import-sprite',
    projectTarget,
    dataDir,
    ...(roomId ? { roomId } : {}),
    ...(occupantId ? { occupantId } : {}),
    ...(hotspotId ? { hotspotId } : {}),
    ...(stateId ? { stateId } : {}),
    ...(sheetPath ? { sheetPath } : {}),
    ...(framesDir ? { framesDir } : {}),
    ...(manifestPath ? { manifestPath } : {}),
    ...(spriteKind ? { spriteKind } : {}),
    ...(frameCount !== undefined ? { frameCount } : {}),
    ...(license ? { license } : {}),
    ...(attribution ? { attribution } : {}),
    ...(generatorId ? { generatorId } : {}),
    ...(worldHeightMeters !== undefined ? { worldHeightMeters } : {}),
    ...(worldWidthMeters !== undefined ? { worldWidthMeters } : {}),
    dryRun,
    json,
  };
}

export interface BridgeStarterPackCliCommand {
  readonly kind: 'bridge-starter-pack';
  readonly worldDir: string;
  readonly anchorsPath?: string;
  readonly outManifestPath: string;
  readonly placeholdersDir?: string;
  readonly projectTarget?: string;
  readonly dataDir: string;
  readonly json: boolean;
}

export function parseBridgeStarterPackArgs(
  argv: readonly string[],
): BridgeStarterPackCliCommand | null {
  if (argv[0] !== 'bridge-starter-pack') return null;

  let anchorsPath: string | undefined;
  let outManifestPath: string | undefined;
  let placeholdersDir: string | undefined;
  let projectTarget: string | undefined;
  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
  let json = false;
  const positionals: string[] = [];
  let endOfOpts = false;

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (next === undefined) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `${flag} requires a value.`,
        hint: 'Run "charter-worlds --help" to see valid bridge-starter-pack flags.',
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
      continue;
    }
    if (!endOfOpts && arg === '--json') {
      json = true;
    } else if (!endOfOpts && arg === '--anchors') {
      anchorsPath = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--anchors=')) {
      anchorsPath = resolve(arg.slice('--anchors='.length));
    } else if (!endOfOpts && arg === '--out') {
      outManifestPath = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--out=')) {
      outManifestPath = resolve(arg.slice('--out='.length));
    } else if (!endOfOpts && arg === '--placeholders-dir') {
      placeholdersDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--placeholders-dir=')) {
      placeholdersDir = resolve(arg.slice('--placeholders-dir='.length));
    } else if (!endOfOpts && arg === '--project') {
      projectTarget = takeVal(i, arg);
      i++;
    } else if (!endOfOpts && arg.startsWith('--project=')) {
      projectTarget = arg.slice('--project='.length);
    } else if (!endOfOpts && arg === '--data-dir') {
      dataDir = resolve(takeVal(i, arg));
      i++;
    } else if (!endOfOpts && arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length));
    } else if (!endOfOpts && arg.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_UNKNOWN_FLAG',
        message: `Unknown bridge-starter-pack flag: ${arg}`,
        hint: 'Run "charter-worlds --help" to see valid bridge-starter-pack flags.',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const rawWorldDir = positionals[0];
  if (!rawWorldDir) {
    throw new CliExitError({
      code: 'INPUT_MISSING_WORLD_DIR',
      message: 'bridge-starter-pack requires a <world-dir> path.',
      hint: 'Example: charter-worlds bridge-starter-pack ../hesperia --out ./hesperia-manifest.json',
      retryable: false,
      exitCode: 1,
    });
  }

  const worldDir = resolve(rawWorldDir);
  return {
    kind: 'bridge-starter-pack',
    worldDir,
    ...(anchorsPath ? { anchorsPath } : {}),
    outManifestPath: outManifestPath ?? resolve(process.cwd(), 'starter-pack-manifest.json'),
    ...(placeholdersDir ? { placeholdersDir } : {}),
    ...(projectTarget ? { projectTarget } : {}),
    dataDir,
    json,
  };
}

export function parseInitArgs(argv: readonly string[]): InitCliCommand | null {
  if (argv[0] !== 'init') return null;

  let demo = false;
  let living = false;
  let town = false;
  let genre: InitGenreKey | undefined;
  let name: string | undefined;
  let pretty = false;
  let force = false;
  let json = false;
  const positionals: string[] = [];

  const takeVal = (idx: number, flag: string): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith('-')) {
      throw new CliExitError({
        code: 'INPUT_MISSING_VALUE',
        message: `Option "${flag}" requires a value.`,
        hint: 'Run "charter-worlds init --help" to see valid init flags.',
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--demo') {
      demo = true;
    } else if (arg === '--living') {
      living = true;
    } else if (arg === '--town') {
      town = true;
    } else if (arg === '--genre') {
      const raw = takeVal(i, arg).trim().toLowerCase();
      i++;
      if (!isInitGenreKey(raw)) {
        throw new CliExitError({
          code: 'INPUT_INVALID_GENRE',
          message: `Unsupported --genre "${raw}". Expected one of: ${INIT_GENRES.join(', ')}.`,
          hint: 'Example: charter-worlds init ./my-world --genre frontier --town',
          retryable: false,
          exitCode: 1,
        });
      }
      genre = raw;
    } else if (arg.startsWith('--genre=')) {
      const raw = arg.slice('--genre='.length).trim().toLowerCase();
      if (!isInitGenreKey(raw)) {
        throw new CliExitError({
          code: 'INPUT_INVALID_GENRE',
          message: `Unsupported --genre "${raw}". Expected one of: ${INIT_GENRES.join(', ')}.`,
          hint: 'Example: charter-worlds init ./my-world --genre frontier --town',
          retryable: false,
          exitCode: 1,
        });
      }
      genre = raw;
    } else if (arg === '--name') {
      name = takeVal(i, arg).trim();
      i++;
    } else if (arg.startsWith('--name=')) {
      name = arg.slice('--name='.length).trim();
    } else if (arg === '--pretty' || arg === '--human') {
      pretty = true;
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
        hint: 'Use "charter-worlds init <dir> [--demo] [--living] [--town] [--genre gothic|frontier|scifi|noir] [--name <title>] [--force] [--pretty] [--json]".',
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

  if (town && demo) {
    throw new CliExitError({
      code: 'INPUT_INVALID_FLAG',
      message: '--town cannot be combined with --demo.',
      hint: 'Use "--town [--genre <gothic|frontier|scifi|noir>]" or "--demo [--living]".',
      retryable: false,
      exitCode: 1,
    });
  }

  return {
    kind: 'init',
    targetDir: resolve(dirArg),
    demo,
    living,
    town,
    ...(genre ? { genre } : {}),
    ...(name ? { name } : {}),
    pretty: pretty && !json,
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

export type CanonCliCommand =
  | {
      readonly kind: 'inspect';
      readonly inPath: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'import';
      readonly inPath: string;
      readonly projectId?: string;
      readonly overwrite: boolean;
      readonly dataDir: string;
      readonly json: boolean;
    };

export function parseCanonArgs(argv: readonly string[]): CanonCliCommand | null {
  if (argv[0] !== 'canon') return null;
  const sub = argv[1];
  if (sub !== 'import' && sub !== 'inspect') {
    throw new CliExitError({
      code: 'INPUT_UNKNOWN_SUBCOMMAND',
      message: `Unknown canon subcommand "${sub ?? ''}". Expected "import" or "inspect".`,
      hint: 'Use "charter-worlds canon import|inspect <file.cwcanon.tgz | world-manifest.json>"',
      retryable: false,
      exitCode: 1,
    });
  }

  let dataDir = resolve(process.env.CHARTER_DATA_DIR?.trim() || resolve(process.cwd(), 'data'));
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
        hint: 'Run "charter-worlds --help" to see canon flags.',
        retryable: false,
        exitCode: 1,
      });
    }
    return next;
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--overwrite') {
      overwrite = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--debug') {
      // handled at top-level error formatting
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
        message: `Unknown canon flag: ${arg}`,
        hint: 'Run "charter-worlds --help" to see valid canon flags.',
        retryable: false,
        exitCode: 1,
      });
    } else {
      positionals.push(arg);
    }
  }

  const inFile = positionals[0];
  if (!inFile) {
    throw new CliExitError({
      code: 'INPUT_MISSING_FILE',
      message: `canon ${sub} requires a <file.cwcanon.tgz | world-manifest.json> path.`,
      hint: `Example: charter-worlds canon ${sub} hesperia.cwcanon.tgz`,
      retryable: false,
      exitCode: 1,
    });
  }

  if (sub === 'inspect') {
    return {
      kind: 'inspect',
      inPath: resolve(inFile),
      json,
    };
  }

  return {
    kind: 'import',
    inPath: resolve(inFile),
    projectId,
    overwrite,
    dataDir,
    json,
  };
}

function mapCanonErrorToCli(err: CanonContractError): CliExitError {
  const hint =
    err.code === 'CANON_UNSUPPORTED_MAJOR_VERSION'
      ? 'Upgrade charter-worlds to a version supporting this canon contract major version.'
      : err.code === 'CANON_SHA256_MISMATCH' || err.code === 'CANON_FILE_LIST_MISMATCH'
        ? 'Re-export the canon bundle from its source repository and verify file integrity.'
        : 'Validate the world-manifest.json against @charter-worlds/canon-contract v1.0.0.';
  return new CliExitError(
    {
      code: err.code,
      message: err.message,
      hint,
      retryable: false,
      exitCode: 1,
    },
    err,
  );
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
  let allowUnsolvable = false;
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
    } else if (arg === '--allow-unsolvable') {
      allowUnsolvable = true;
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
      allowUnsolvable,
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
  let blockoutFile: string | undefined;
  let commercialOnly = false;
  let stripNc = false;
  let allowUnsolvable = false;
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
    } else if (arg === '--allow-unsolvable') {
      allowUnsolvable = true;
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
    } else if (sub === 'engine' && (arg === '--blockout' || arg.startsWith('--blockout='))) {
      const value = arg === '--blockout' ? takeVal(i, arg) : arg.slice('--blockout='.length);
      if (arg === '--blockout') i++;
      if (blockoutFile || !value.trim()) {
        throw new CliExitError({
          code: 'INPUT_INVALID_BLOCKOUT', message: 'Supply one --blockout JSON file.',
          hint: 'Use --blockout ./rooms.json', retryable: false, exitCode: 1,
        });
      }
      blockoutFile = resolve(value);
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
      ...(blockoutFile ? { blockoutFile } : {}),
      projectId,
      outDir,
      zipPath,
      commercialOnly,
      stripNc,
      allowUnsolvable,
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
    allowUnsolvable,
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
  let hint = 'Verify the bundle file integrity and project ID.';
  if (err.code === 'NON_COMMERCIAL_ASSET') {
    hint = 'Pass --strip-nc alongside --commercial-only to omit non-commercial assets.';
  } else if (err.code === 'MISSING_ASSET') {
    hint =
      'Restore or re-bake the missing asset files on disk, or remove stale asset references before exporting.';
  } else if (err.code === 'UNSOLVABLE_WORLD') {
    hint =
      'Run "charter-worlds audit" to inspect and fix reachability errors, or pass --allow-unsolvable to export a draft anyway.';
  }
  return new CliExitError(
    {
      code: err.code,
      message: err.message,
      hint,
      retryable: false,
      exitCode: 1,
    },
    err,
  );
}

function hasHelpFlagBeforeSeparator(argv: readonly string[]): boolean {
  for (const arg of argv) {
    if (arg === '--') break;
    if (arg === '--help' || arg === '-h') return true;
  }
  return false;
}

const SPRITE_INPUT_EXTS = new Set(['.png', '.webp', '.jpg', '.jpeg']);

interface SpriteImportManifestItem {
  room: string;
  occupant?: string;
  hotspot?: string;
  state?: string;
  sheet?: string;
  framesDir?: string;
  kind?: StandeeSpriteKind;
  frameCount?: number;
  license?: SpdxAssetLicense;
  attribution?: string;
  generator?: string;
  worldHeightMeters?: number;
  worldWidthMeters?: number;
  placeholder?: boolean;
  sourceKind?: BridgedSpriteSourceKind;
  sdlabRecordId?: string;
}

function readRegularSpriteFile(filePath: string): Buffer {
  if (!existsSync(filePath)) {
    throw new CliExitError({
      code: 'INPUT_FILE_NOT_FOUND',
      message: `Sprite file not found: ${filePath}`,
      hint: 'Verify the --sheet or --frames-dir file path and retry.',
      retryable: false,
      exitCode: 1,
    });
  }
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new CliExitError({
      code: 'INPUT_INVALID_SOURCE',
      message: `Refusing non-regular or symlink sprite file: ${filePath}`,
      hint: 'Provide regular PNG, WebP, or JPEG files (symlinks are disallowed).',
      retryable: false,
      exitCode: 1,
    });
  }
  return readFileSync(filePath);
}

function readFramesDirBuffers(dirPath: string): { paths: string[]; buffers: Buffer[] } {
  if (!existsSync(dirPath)) {
    throw new CliExitError({
      code: 'INPUT_FILE_NOT_FOUND',
      message: `Sprite frames directory not found: ${dirPath}`,
      hint: 'Verify the --frames-dir path and retry.',
      retryable: false,
      exitCode: 1,
    });
  }
  const st = lstatSync(dirPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new CliExitError({
      code: 'INPUT_INVALID_SOURCE',
      message: `Refusing non-directory or symlink frames-dir: ${dirPath}`,
      hint: 'Provide a regular directory of PNG/WebP/JPEG turnaround frames.',
      retryable: false,
      exitCode: 1,
    });
  }
  const rawFiles: string[] = [];
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const est = lstatSync(full);
    if (est.isSymbolicLink()) {
      throw new CliExitError({
        code: 'INPUT_INVALID_SOURCE',
        message: `Refusing symlink inside frames-dir: ${entry}`,
        hint: 'Replace symlinks with regular PNG/WebP/JPEG frame files.',
        retryable: false,
        exitCode: 1,
      });
    }
    if (est.isFile() && SPRITE_INPUT_EXTS.has(extname(entry).toLowerCase())) {
      rawFiles.push(full);
    }
  }
  if (rawFiles.length === 0) {
    throw new CliExitError({
      code: 'INPUT_INVALID_SOURCE',
      message: `No PNG/WebP/JPEG frame images found inside ${dirPath}.`,
      hint: 'Populate --frames-dir with 1..8 directional or prop state images.',
      retryable: false,
      exitCode: 1,
    });
  }
  const ordered = sortDirectionalFramePaths(rawFiles);
  return { paths: ordered, buffers: ordered.map((p) => readFileSync(p)) };
}

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const version = readPackageVersion();
  if (hasHelpFlagBeforeSeparator(argv)) {
    printHelp(version);
    return;
  }

  const auditCmd = parseAuditArgs(argv);
  if (auditCmd) {
    const resolvedTarget = resolveExportPlayerTarget(auditCmd.projectTarget, auditCmd.dataDir);
    const store = new ProjectStore({ worldsDir: resolvedTarget.worldsDir });
    try {
      const report = auditProjectWorkspace(store, resolvedTarget.projectId, {
        commercialOnly: auditCmd.commercialOnly,
        strict: auditCmd.strict,
      });
      if (auditCmd.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        const lines = [
          `Audit: ${report.projectName} (${report.projectId}) — ${report.ok ? 'PASS' : 'FAIL'}`,
          `Rooms: ${report.roomCount} · Exits: ${report.exitCount} · Discoverables: ${report.discoverableCount} · Solvable: ${report.solvable ? 'yes' : 'NO'}`,
          `Findings: ${report.errorCount} error(s), ${report.warningCount} warning(s), ${report.infoCount} info`,
          `Assets checked: ${report.declaredAssetCount} · Missing: ${report.missingAssets.length} · Corrupt: ${report.corruptAssets.length} · Commercial-ready: ${report.commercialReady ? 'yes' : `NO (${report.nonCommercialAssets.length} NC)`}`,
        ];
        for (const miss of report.missingAssets) {
          lines.push(`  [MISSING] ${miss.path} (${miss.kind})`);
        }
        for (const corr of report.corruptAssets) {
          lines.push(`  [CORRUPT] ${corr.path}: ${corr.reason}`);
        }
        for (const nc of report.nonCommercialAssets) {
          lines.push(`  [NON-COMMERCIAL] ${nc.path} (${nc.license})`);
        }
        for (const f of report.findings.filter((item) => item.severity !== 'info')) {
          lines.push(`  [${f.severity.toUpperCase()}] ${f.code}: ${f.message}`);
        }
        console.log(lines.join('\n'));
      }
      if (!report.ok) {
        const reasons: string[] = [];
        if (!report.solvable || report.errorCount > 0) reasons.push(`${report.errorCount} audit error(s)`);
        if (report.missingAssets.length > 0) reasons.push(`${report.missingAssets.length} missing asset(s)`);
        if (report.corruptAssets.length > 0) reasons.push(`${report.corruptAssets.length} corrupt asset(s)`);
        if (auditCmd.commercialOnly && !report.commercialReady) {
          reasons.push(`${report.nonCommercialAssets.length} non-commercial asset(s)`);
        }
        if (auditCmd.strict && report.warningCount > 0) {
          reasons.push(`${report.warningCount} warning(s) under --strict`);
        }
        throw new CliExitError({
          code: 'AUDIT_FAILED',
          message: `Workspace audit failed for "${report.projectId}": ${reasons.join(', ') || 'not solvable'}.`,
          hint: 'Fix the reported reachability, integrity, or SPDX license findings and re-run `charter-worlds audit`.',
          retryable: false,
          exitCode: 1,
        });
      }
      return;
    } catch (err) {
      if (err instanceof TarBundleError) {
        throw mapTarBundleErrorToCli(err);
      }
      throw err;
    }
  }

  const bridgeCmd = parseBridgeStarterPackArgs(argv);
  if (bridgeCmd) {
    try {
      let targetProject: ReturnType<ProjectStore['getProject']> | undefined;
      let targetProjectJsonPath: string | undefined;
      if (bridgeCmd.projectTarget) {
        const candidatePath = resolve(bridgeCmd.projectTarget);
        if (existsSync(candidatePath) && statSync(candidatePath).isFile()) {
          targetProjectJsonPath = candidatePath;
        } else {
          const resolvedProj = resolveExportPlayerTarget(bridgeCmd.projectTarget, bridgeCmd.dataDir);
          const store = new ProjectStore({ worldsDir: resolvedProj.worldsDir });
          targetProject = store.getProject(resolvedProj.projectId);
          if (!targetProject) {
            throw new CliExitError({
              code: 'PROJECT_NOT_FOUND',
              message: `Project "${resolvedProj.projectId}" not found in "${resolvedProj.worldsDir}".`,
              hint: 'Pass a valid --project <project-id | init-dir | project.charter.json>.',
              retryable: false,
              exitCode: 1,
            });
          }
        }
      }
      const result = await bridgeStarterPack({
        worldDir: bridgeCmd.worldDir,
        anchorsPath: bridgeCmd.anchorsPath,
        outManifestPath: bridgeCmd.outManifestPath,
        placeholdersDir: bridgeCmd.placeholdersDir,
        ...(targetProject ? { project: targetProject } : {}),
        ...(targetProjectJsonPath ? { projectJsonPath: targetProjectJsonPath } : {}),
      });
      const payload = {
        action: 'bridge-starter-pack',
        worldId: result.manifest.worldId,
        worldTitle: result.manifest.worldTitle,
        manifestPath: result.manifestPath,
        placeholdersDir: result.placeholdersDir,
        summary: result.manifest.summary,
        sprites: result.manifest.sprites,
      };
      if (bridgeCmd.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        const s = result.manifest.summary;
        console.log(
          [
            `Bridged starter pack "${result.manifest.worldTitle}" (${result.manifest.worldId}):`,
            `  Manifest:     ${result.manifestPath}`,
            `  Total:        ${s.totalSprites} sprite(s) (${s.approvedPlateCount} approved plate(s), ${s.placeholderCount} placeholder(s))`,
            ...(s.hasPlaceholders ? [`  Placeholders: ${result.placeholdersDir}`] : []),
          ].join('\n'),
        );
      }
      return;
    } catch (err) {
      if (err instanceof StarterPackBridgeError) {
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

  const importSpriteCmd = parseImportSpriteArgs(argv);
  if (importSpriteCmd) {
    const resolvedTarget = resolveExportPlayerTarget(
      importSpriteCmd.projectTarget,
      importSpriteCmd.dataDir,
    );
    const store = new ProjectStore({ worldsDir: resolvedTarget.worldsDir });
    const project = store.getProject(resolvedTarget.projectId);
    if (!project) {
      throw new CliExitError({
        code: 'PROJECT_NOT_FOUND',
        message: `Project "${resolvedTarget.projectId}" not found in "${resolvedTarget.worldsDir}".`,
        hint: 'Pass a valid project ID + --data-dir or point directly to an initialized workspace directory.',
        retryable: false,
        exitCode: 1,
      });
    }

    const items: SpriteImportManifestItem[] = [];
    if (importSpriteCmd.manifestPath) {
      const manifestRaw = readRegularSpriteFile(importSpriteCmd.manifestPath);
      let parsed: unknown;
      try {
        parsed = JSON.parse(manifestRaw.toString('utf8'));
      } catch (err) {
        throw new CliExitError(
          {
            code: 'INPUT_INVALID_MANIFEST',
            message: `Invalid JSON in sprite manifest "${importSpriteCmd.manifestPath}".`,
            hint: 'Provide a JSON array of sprite entries or `{ "sprites": [...] }`.',
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { sprites?: unknown }).sprites)
          ? (parsed as { sprites: unknown[] }).sprites
          : null;
      if (!rawList || rawList.length === 0) {
        throw new CliExitError({
          code: 'INPUT_INVALID_MANIFEST',
          message: 'Sprite manifest must contain a non-empty array of sprite entries.',
          hint: 'Each entry requires room, occupant|hotspot, and sheet|framesDir.',
          retryable: false,
          exitCode: 1,
        });
      }
      const manifestDir = dirname(importSpriteCmd.manifestPath);
      for (const rawEntry of rawList) {
        const entry = rawEntry as Partial<SpriteImportManifestItem>;
        if (!entry.room || ((!entry.occupant && !entry.hotspot) || (entry.occupant && entry.hotspot))) {
          throw new CliExitError({
            code: 'INPUT_INVALID_MANIFEST',
            message: 'Each sprite manifest entry must specify "room" and exactly one of "occupant" or "hotspot".',
            hint: 'Fix the manifest JSON and retry.',
            retryable: false,
            exitCode: 1,
          });
        }
        if ((!entry.sheet && !entry.framesDir) || (entry.sheet && entry.framesDir)) {
          throw new CliExitError({
            code: 'INPUT_INVALID_MANIFEST',
            message: `Manifest entry for room "${entry.room}" must specify exactly one of "sheet" or "framesDir".`,
            hint: 'Fix the manifest JSON and retry.',
            retryable: false,
            exitCode: 1,
          });
        }
        const entryLicense =
          entry.license !== undefined
            ? parseSpdxLicenseArg(String(entry.license), 'manifest.license')
            : importSpriteCmd.license;
        items.push({
          room: entry.room,
          occupant: entry.occupant,
          hotspot: entry.hotspot,
          state: entry.state,
          sheet: entry.sheet ? resolve(manifestDir, entry.sheet) : undefined,
          framesDir: entry.framesDir ? resolve(manifestDir, entry.framesDir) : undefined,
          kind: entry.kind ?? importSpriteCmd.spriteKind,
          frameCount: entry.frameCount ?? importSpriteCmd.frameCount,
          license: entryLicense,
          attribution: entry.attribution ?? importSpriteCmd.attribution,
          generator: entry.generator ?? importSpriteCmd.generatorId,
          worldHeightMeters: entry.worldHeightMeters ?? importSpriteCmd.worldHeightMeters,
          worldWidthMeters: entry.worldWidthMeters ?? importSpriteCmd.worldWidthMeters,
          placeholder: typeof entry.placeholder === 'boolean' ? entry.placeholder : undefined,
          sourceKind:
            entry.sourceKind === 'approved-plate' || entry.sourceKind === 'placeholder'
              ? entry.sourceKind
              : undefined,
          sdlabRecordId:
            typeof entry.sdlabRecordId === 'string' && entry.sdlabRecordId.trim()
              ? entry.sdlabRecordId.trim()
              : undefined,
        });
      }
    } else {
      items.push({
        room: importSpriteCmd.roomId!,
        occupant: importSpriteCmd.occupantId,
        hotspot: importSpriteCmd.hotspotId,
        state: importSpriteCmd.stateId,
        sheet: importSpriteCmd.sheetPath,
        framesDir: importSpriteCmd.framesDir,
        kind: importSpriteCmd.spriteKind,
        frameCount: importSpriteCmd.frameCount,
        license: importSpriteCmd.license,
        attribution: importSpriteCmd.attribution,
        generator: importSpriteCmd.generatorId,
        worldHeightMeters: importSpriteCmd.worldHeightMeters,
        worldWidthMeters: importSpriteCmd.worldWidthMeters,
      });
    }

    const importedResults: Array<Record<string, unknown>> = [];
    try {
      for (const item of items) {
        const latestProj = store.getProject(resolvedTarget.projectId)!;
        const room = latestProj.rooms.find((r) => r.id === item.room);
        if (!room) {
          throw new CliExitError({
            code: 'ROOM_NOT_FOUND',
            message: `Room "${item.room}" not found in project "${resolvedTarget.projectId}".`,
            hint: `Available rooms: ${latestProj.rooms.map((r) => r.id).join(', ')}.`,
            retryable: false,
            exitCode: 1,
          });
        }
        if (!room.neural.bakedSplat) {
          throw new CliExitError({
            code: 'SPLAT_REQUIRED',
            message: `Room "${item.room}" has no baked 3DGS splat; bake or upload a splat before importing standee sprites.`,
            hint: 'Run `charter-worlds bake` or attach a splat first.',
            retryable: false,
            exitCode: 1,
          });
        }
        if (item.occupant && !room.occupants.some((o) => o.id === item.occupant)) {
          throw new CliExitError({
            code: 'OCCUPANT_NOT_FOUND',
            message: `Occupant "${item.occupant}" not found in room "${item.room}".`,
            hint: `Available occupants: ${room.occupants.map((o) => o.id).join(', ') || '(none)'}.`,
            retryable: false,
            exitCode: 1,
          });
        }
        if (item.hotspot && !room.interactables.some((ia) => ia.id === item.hotspot)) {
          throw new CliExitError({
            code: 'HOTSPOT_NOT_FOUND',
            message: `Hotspot "${item.hotspot}" not found in room "${item.room}".`,
            hint: `Available hotspots: ${room.interactables.map((ia) => ia.id).join(', ') || '(none)'}.`,
            retryable: false,
            exitCode: 1,
          });
        }

        let inputBuf: Buffer;
        let resolvedKind: StandeeSpriteKind | undefined = item.kind;
        let resolvedFrameCount: number | undefined = item.frameCount;
        let sourceFrames: string[] | undefined;

        if (item.framesDir) {
          const loaded = readFramesDirBuffers(item.framesDir);
          sourceFrames = loaded.paths;
          const stitched = await stitchTurnaroundFramesToPng(loaded.buffers, {
            kind: item.kind ?? (item.hotspot ? 'prop-strip' : undefined),
            frameCount: item.frameCount ?? loaded.buffers.length,
          });
          inputBuf = stitched.pngBuffer;
          resolvedKind = stitched.kind;
          resolvedFrameCount = stitched.frameCount;
        } else {
          inputBuf = readRegularSpriteFile(item.sheet!);
          if (!resolvedKind && item.hotspot) {
            resolvedKind = 'prop-strip';
          }
        }

        if (importSpriteCmd.dryRun) {
          importedResults.push({
            roomId: item.room,
            ...(item.occupant ? { occupantId: item.occupant } : {}),
            ...(item.hotspot ? { hotspotId: item.hotspot } : {}),
            ...(item.state ? { stateId: item.state } : {}),
            kind: resolvedKind ?? (item.hotspot ? 'prop-strip' : 'cutout-1dir'),
            frameCount: resolvedFrameCount ?? (resolvedKind === 'turnaround-8dir' ? 8 : resolvedKind === 'turnaround-4dir' ? 4 : 1),
            license:
              item.license ??
              inferAssetLicenseProvenance(item.generator ?? 'cli-import-sprite').license,
            ...(sourceFrames ? { orderedFrames: sourceFrames } : { sheetPath: item.sheet }),
            ...(item.placeholder !== undefined ? { placeholder: item.placeholder } : {}),
            ...(item.sourceKind ? { sourceKind: item.sourceKind } : {}),
            ...(item.sdlabRecordId ? { sdlabRecordId: item.sdlabRecordId } : {}),
            dryRun: true,
          });
          continue;
        }

        if (item.occupant) {
          const saved = await store.saveOccupantSprite({
            projectId: resolvedTarget.projectId,
            roomId: item.room,
            occupantId: item.occupant,
            buffer: inputBuf,
            kind: resolvedKind,
            license: item.license,
            attribution: item.attribution,
            generatorId: item.generator ?? 'cli-import-sprite',
            worldHeightMeters: item.worldHeightMeters,
            worldWidthMeters: item.worldWidthMeters,
          });
          importedResults.push({
            roomId: item.room,
            occupantId: item.occupant,
            relativePath: saved.standeeVisual.relativePath,
            kind: saved.standeeVisual.kind,
            frameCount: saved.standeeVisual.frameCount,
            widthPx: saved.standeeVisual.widthPx,
            heightPx: saved.standeeVisual.heightPx,
            byteLength: saved.standeeVisual.byteLength,
            sha256: saved.standeeVisual.sha256,
            qualityUsed: saved.qualityUsed,
            license: saved.standeeVisual.provenance?.license ?? 'UNSPECIFIED',
          });
        } else {
          const saved = await store.saveHotspotSprite({
            projectId: resolvedTarget.projectId,
            roomId: item.room,
            interactableId: item.hotspot!,
            stateId: item.state,
            buffer: inputBuf,
            kind: resolvedKind ?? 'prop-strip',
            frameCount: resolvedFrameCount,
            license: item.license,
            attribution: item.attribution,
            generatorId: item.generator ?? 'cli-import-sprite',
            worldHeightMeters: item.worldHeightMeters,
            worldWidthMeters: item.worldWidthMeters,
          });
          importedResults.push({
            roomId: item.room,
            hotspotId: item.hotspot,
            ...(item.state ? { stateId: item.state } : {}),
            relativePath: saved.standeeVisual.relativePath,
            kind: saved.standeeVisual.kind,
            frameCount: saved.standeeVisual.frameCount,
            widthPx: saved.standeeVisual.widthPx,
            heightPx: saved.standeeVisual.heightPx,
            byteLength: saved.standeeVisual.byteLength,
            sha256: saved.standeeVisual.sha256,
            qualityUsed: saved.qualityUsed,
            license: saved.standeeVisual.provenance?.license ?? 'UNSPECIFIED',
          });
        }
      }
    } catch (err) {
      if (err instanceof SpriteCodecError) {
        throw new CliExitError(
          {
            code: err.code,
            message: err.message,
            hint: 'Check sprite image dimensions, format, and frame count (1..8) and retry.',
            retryable: false,
            exitCode: 1,
          },
          err,
        );
      }
      throw err;
    }

    const payload = {
      action: 'import-sprite',
      projectId: resolvedTarget.projectId,
      dryRun: importSpriteCmd.dryRun,
      count: importedResults.length,
      imported: importedResults,
    };
    if (importSpriteCmd.json) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      const verb = importSpriteCmd.dryRun ? 'Dry-run validated' : 'Imported';
      const lines = [
        `${verb} ${importedResults.length} standee sprite(s) for "${resolvedTarget.projectId}":`,
        ...importedResults.map((r) => {
          const target = r.occupantId
            ? `${String(r.roomId)} / occupant:${String(r.occupantId)}`
            : `${String(r.roomId)} / hotspot:${String(r.hotspotId)}${r.stateId ? `[${String(r.stateId)}]` : ''}`;
          return r.dryRun
            ? `  - [DRY-RUN] ${target} (${String(r.kind)}, ${String(r.frameCount)} frame(s), ${String(r.license)})`
            : `  - ${target} -> ${String(r.relativePath)} (${String(r.widthPx)}x${String(r.heightPx)}, ${String(r.byteLength)} B, ${String(r.kind)}, ${String(r.license)})`;
        }),
      ];
      console.log(lines.join('\n'));
    }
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
          if (summary.failed > 0) {
            throw new CliExitError({
              code: 'BAKE_BATCH_PARTIAL_FAILURE',
              message: `Colab batch bake finished with ${summary.failed}/${summary.rooms.length} failed room(s).`,
              hint: 'Inspect failed room errors above and re-run for the remaining rooms.',
              retryable: true,
              exitCode: 1,
            });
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

      if (bakeCmd.batchRooms && bakeCmd.batchRooms.length > 0) {
        const summary = await bakeTownLocal({
          store,
          projectId: bakeCmd.projectId,
          rooms: bakeCmd.batchRooms,
          preset: bakeCmd.preset,
          maxSplats: bakeCmd.maxSplats,
          timeoutMs: bakeCmd.timeoutMs,
          dryRun: bakeCmd.dryRun,
          forceCollapse: bakeCmd.forceCollapse,
          onProgress: bakeCmd.json ? undefined : (msg) => console.error(`[bake:batch] ${msg}`),
        });
        if (bakeCmd.json) {
          console.log(JSON.stringify(summary, null, 2));
        } else {
          console.log(
            [
              `Local sequential town bake (${summary.dryRun ? 'DRY-RUN' : 'COMPLETE'} · project=${summary.projectId} · preset=${summary.preset.name})`,
              `Succeeded: ${summary.succeeded}/${summary.rooms.length} · Failed: ${summary.failed}`,
              ...summary.rooms.map((r) =>
                r.ok
                  ? `  - [OK] ${r.roomId}${r.splatRelativePath ? ` -> ${r.splatRelativePath} (${r.gaussianCount ?? 0} gaussians, ${r.walkGridCells ?? 0} cells)` : ' (dry-run)'}`
                  : `  - [FAIL] ${r.roomId}: ${r.errorCode ?? 'ERROR'} — ${r.error ?? 'unknown error'}`,
              ),
            ].join('\n'),
          );
        }
        if (summary.failed > 0) {
          throw new CliExitError({
            code: 'BAKE_BATCH_PARTIAL_FAILURE',
            message: `Local batch bake finished with ${summary.failed}/${summary.rooms.length} failed room(s).`,
            hint: 'Already-baked rooms were checkpointed atomically; inspect the failed rooms above and re-run.',
            retryable: true,
            exitCode: 1,
          });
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
        timeoutMs: bakeCmd.timeoutMs,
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
        town: initCmd.town,
        genre: initCmd.genre,
        name: initCmd.name,
        force: initCmd.force,
      });
      const nextCommands = {
        play: `charter-worlds play ${result.projectId} --data-dir "${result.targetDir}"`,
        studio: `charter-worlds --data-dir "${result.targetDir}"`,
        audit: `charter-worlds audit "${result.targetDir}" --commercial-only`,
        exportPlayer: `charter-worlds export player ${result.projectId} --data-dir "${result.targetDir}" --out ./dist-player`,
        ...(result.living
          ? {
              bakeVoices: `charter-worlds bake-voices ${result.projectId} --data-dir "${result.targetDir}" --backend python`,
            }
          : {}),
      };
      if (initCmd.pretty) {
        console.log(
          [
            `Initialized Charter Worlds workspace: ${result.projectName} (${result.projectId})`,
            `Mode: ${result.mode}${result.genre ? ` · Genre: ${result.genre}` : ''} · Rooms: ${result.roomCount} · Solvable: ${result.solvable ? 'yes' : 'no'}`,
            `Project JSON: ${result.projectJsonPath}`,
            'Next commands:',
            `  Studio: ${nextCommands.studio}`,
            `  Play:   ${nextCommands.play}`,
            `  Audit:  ${nextCommands.audit}`,
            `  Export: ${nextCommands.exportPlayer}`,
            ...(nextCommands.bakeVoices ? [`  Voices: ${nextCommands.bakeVoices}`] : []),
          ].join('\n'),
        );
      } else {
        console.log(
          JSON.stringify({
            ...result,
            nextCommands,
          }),
        );
      }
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

  const canonCmd = parseCanonArgs(argv);
  if (canonCmd) {
    try {
      if (!existsSync(canonCmd.inPath)) {
        throw new CliExitError({
          code: 'INPUT_FILE_NOT_FOUND',
          message: `Canon bundle or manifest file not found: ${canonCmd.inPath}`,
          hint: 'Check the path to your .cwcanon.tgz or world-manifest.json file and retry.',
          retryable: false,
          exitCode: 1,
        });
      }
      const rawBytes = readFileSync(canonCmd.inPath);
      if (canonCmd.kind === 'inspect') {
        const info = inspectCanonInput(rawBytes);
        if (canonCmd.json) {
          console.log(JSON.stringify({ action: 'canon-inspect', ...info }, null, 2));
        } else {
          console.log(
            [
              `Canon World: ${info.name} (${info.worldId}) · genre: ${info.genre}`,
              `Contract: ${info.contractName}@${info.contractVersion} · Canon: ${info.canonVersion}`,
              `Provenance: ${info.worldRepo} (${info.canonRef})`,
              `Entities: ${info.entityCount} · Assets: ${info.assetCount} · Bundled Files: ${info.bundledFileCount}`,
              `SHA-256: ${info.sha256}`,
              ...(info.warnings.length > 0
                ? [`Warnings: ${info.warnings.map((w) => `${w.code}: ${w.message}`).join('; ')}`]
                : []),
            ].join('\n'),
          );
        }
        return;
      }

      const store = new ProjectStore({ worldsDir: resolve(canonCmd.dataDir, 'worlds') });
      const imported = importCanonBundle(store, rawBytes, {
        projectId: canonCmd.projectId,
        overwrite: canonCmd.overwrite,
      });
      console.log(
        JSON.stringify(
          {
            action: 'canon-import',
            projectId: imported.project.id,
            name: imported.project.name,
            contractVersion: imported.manifest.contractVersion,
            worldRepo: imported.manifest.provenance.worldRepo,
            canonRef: imported.manifest.provenance.canonRef,
            roomCount: imported.project.rooms.length,
            entityCount: imported.manifest.entities.length,
            assetCount: imported.manifest.assets.length,
            contentPackHash: imported.contentPackHash,
            warnings: imported.warnings,
            fidelity: imported.report,
          },
          null,
          canonCmd.json ? 2 : undefined,
        ),
      );
      return;
    } catch (err) {
      if (err instanceof CanonContractError) {
        throw mapCanonErrorToCli(err);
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
          allowUnsolvable: bundleCmd.allowUnsolvable,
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
          ...(exportCmd.blockoutFile ? { blockout: readBlockoutFile(exportCmd.blockoutFile) } : {}),
          outDir: exportCmd.outDir,
          zipPath: exportCmd.zipPath,
          commercialOnly: exportCmd.commercialOnly,
          stripNc: exportCmd.stripNc,
          allowUnsolvable: exportCmd.allowUnsolvable,
        });
        console.log(
          JSON.stringify({
            action: 'export-engine',
            target: exported.target,
            projectId: exported.projectId,
            projectName: exported.projectName,
            fileCount: exported.fileCount,
            bakedRoomCount: exported.bakedRoomCount,
            ...(exportCmd.blockoutFile ? {
              blockoutRoomCount: exported.manifest.rooms.filter(r => r.collisionGlbFile && !r.splatFile).length,
              graphOnlyRoomIds: exported.manifest.rooms.filter(r => !r.collisionGlbFile).map(r => r.id),
            } : {}),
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
        allowUnsolvable: exportCmd.allowUnsolvable,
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
      if (err instanceof BlockoutError) {
        throw new CliExitError({
          code: 'INPUT_INVALID_BLOCKOUT', message: err.message, hint: 'Check the room plan against the project and its directed exits.',
          retryable: false, exitCode: 1,
        });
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
        allowNonLoopback: playCmd.allowNonLoopback,
        dataDir: playCmd.dataDir,
        logLevel: playCmd.logLevel,
        version,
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
    logLevel: opts.logLevel,
    version,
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
