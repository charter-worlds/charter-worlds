// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/colab-bake.ts
// CLI-ONLY Google Colab Compute Units room/town baker (`charter-worlds bake --colab`).
// HARD ISOLATION: Imported EXCLUSIVELY by src/server/cli.ts — NEVER by studio-server.ts or src/player/!

import {
  COLAB_CARDS,
  ColabComputeError,
  ColabSessionManager,
  ColabShardPool,
  DEFAULT_CARD,
  isValidCard,
  parseCardChain,
  resolveCardShape,
  scrubColabSecrets,
  type CardShape,
  type ColabCard,
  type ColabExecutor,
} from '@mcptoolshop/colab-compute';
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { WalkGridData, WalkWorldProject } from '../shared/schema.js';
import { decodeSplatBytes } from '../shared/splat-codec.js';
import type { CaptureEnvelope } from '../shared/splat-math.js';
import { extractWalkGrid } from '../shared/walk-grid.js';
import {
  BAKE_ATTRIBUTION,
  BAKE_GENERATOR_ID,
  BAKE_LICENSE,
  BAKE_MAPANYTHING_MODEL_ID,
  BAKE_MAX_MAX_SPLATS,
  BAKE_MIN_MAX_SPLATS,
  BAKE_PRESETS,
  MAPANYTHING_APACHE_DRIVER_PY,
  validateBakeInput,
  type BakePresetName,
  type BakePresetSpec,
} from './bake-runner.js';
import { inspectColmapDir, type ColmapHealthReport } from './colmap-health.js';
import type { ProjectStore } from './project-store.js';
import {
  RAW_PLY_INGEST_MAX_BYTES,
  ingestSplatStream,
  type SplatIngestReport,
} from './splat-stream-ingest.js';

export const DEFAULT_COLAB_BAKE_CAP_CU = 5.0;
export const DEFAULT_COLAB_BAKE_WALL_MS = 3_600_000;
export const DEFAULT_COLAB_BAKE_MIN_BALANCE_CU = 1.0;

export class ColabBakeError extends Error {
  readonly code: string;
  readonly hint: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, hint: string, retryable = false) {
    super(scrubColabSecrets(message));
    this.name = 'ColabBakeError';
    this.code = code;
    this.hint = hint;
    this.retryable = retryable;
  }
}

export interface ColabBakeConfig {
  readonly cardChain: readonly ColabCard[];
  readonly shape: CardShape;
  readonly session: string;
  readonly workers: number;
  readonly capCu: number;
  readonly maxRateCuPerHr: number | null;
  readonly wallMs: number;
  readonly minBalanceCu: number;
  readonly stopOnExit: boolean;
  readonly colabBin?: string;
}

export interface ColabBakeConfigInput {
  readonly gpu?: string;
  readonly shape?: string;
  readonly session?: string;
  readonly workers?: number;
  readonly capCu?: number;
  readonly maxRateCuPerHr?: number | null;
  readonly wallMs?: number;
  readonly minBalanceCu?: number;
  readonly stopOnExit?: boolean;
  readonly colabBin?: string;
}

export interface ColabBakeDoctorReport {
  readonly ok: boolean;
  readonly cardChain: readonly ColabCard[];
  readonly primaryCard: ColabCard;
  readonly resolvedShape: CardShape;
  readonly recommendedDtype: 'fp16' | 'bf16' | 'fp32';
  readonly poolCeiling: number;
  readonly balanceCu: number | null;
  readonly rateCuPerHr: number | null;
  readonly activeAssignments: number | null;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface ColabBakeRoomOptions {
  readonly store: ProjectStore;
  readonly inputPath: string;
  readonly roomId: string;
  readonly projectId?: string;
  readonly preset?: BakePresetName;
  readonly maxSplats?: number;
  readonly dryRun?: boolean;
  readonly forceCollapse?: boolean;
  readonly colab: ColabBakeConfig;
  readonly onProgress?: (msg: string) => void;
  /** Test seam — inject a fake Colab CLI executor for zero-spend tests. */
  readonly _testExecutor?: ColabExecutor;
  /** Optional clock provider for deterministic budget tests. */
  readonly _testNow?: () => number;
}

export interface ColabBakeDryRunStep {
  readonly step: string;
  readonly where: 'local' | 'colab-vm';
  readonly detail: string;
}

export interface ColabBakeDryRunResult {
  readonly action: 'bake-colab';
  readonly dryRun: true;
  readonly projectId: string;
  readonly roomId: string;
  readonly inputKind: 'frames-dir' | 'video';
  readonly inputPath: string;
  readonly inputFrameCount: number;
  readonly preset: BakePresetSpec;
  readonly maxSplats?: number;
  readonly modelId: typeof BAKE_MAPANYTHING_MODEL_ID;
  readonly license: typeof BAKE_LICENSE;
  readonly commercialUseAllowed: true;
  readonly colab: {
    readonly cardChain: readonly ColabCard[];
    readonly primaryCard: ColabCard;
    readonly resolvedShape: CardShape;
    readonly recommendedDtype: 'fp16' | 'bf16' | 'fp32';
    readonly session: string;
    readonly workers: number;
    readonly capCu: number;
    readonly maxRateCuPerHr: number | null;
    readonly wallMs: number;
  };
  readonly plannedSteps: readonly ColabBakeDryRunStep[];
}

export interface ColabBakeSuccessResult {
  readonly action: 'bake-colab';
  readonly dryRun: false;
  readonly projectId: string;
  readonly roomId: string;
  readonly inputKind: 'frames-dir' | 'video';
  readonly frameCount: number;
  readonly preset: BakePresetSpec;
  readonly maxSplats?: number;
  readonly modelId: typeof BAKE_MAPANYTHING_MODEL_ID;
  readonly license: typeof BAKE_LICENSE;
  readonly commercialUseAllowed: true;
  readonly colab: {
    readonly session: string;
    readonly card: ColabCard;
    readonly shape: CardShape;
    readonly recommendedDtype: 'fp16' | 'bf16' | 'fp32';
    readonly estimatedCuSpent: number;
    readonly sessionStopped: boolean;
  };
  readonly colabHealth: ColmapHealthReport;
  readonly ingestReport: SplatIngestReport;
  readonly captureEnvelope: CaptureEnvelope;
  readonly walkGrid: WalkGridData;
  readonly splatRelativePath: string;
  readonly splatSha256: string;
  readonly splatByteLength: number;
  readonly gaussianCount?: number;
  readonly project: WalkWorldProject;
}

export type ColabBakeRoomResult = ColabBakeDryRunResult | ColabBakeSuccessResult;

export interface ColabTownBakeItem {
  readonly roomId: string;
  readonly inputPath: string;
}

export interface ColabTownBakeOptions {
  readonly store: ProjectStore;
  readonly projectId?: string;
  readonly rooms: readonly ColabTownBakeItem[];
  readonly preset?: BakePresetName;
  readonly maxSplats?: number;
  readonly dryRun?: boolean;
  readonly forceCollapse?: boolean;
  readonly colab: ColabBakeConfig;
  readonly onProgress?: (msg: string) => void;
  readonly _testExecutor?: ColabExecutor;
  readonly _testNow?: () => number;
}

export interface ColabTownBakeSummary {
  readonly action: 'bake-colab-town';
  readonly dryRun: boolean;
  readonly projectId: string;
  readonly requestedWorkers: number;
  readonly provisionedWorkers: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly estimatedCuSpent: number;
  readonly allSessionsStopped: boolean;
  readonly rooms: readonly {
    readonly roomId: string;
    readonly ok: boolean;
    readonly workerSession?: string;
    readonly card?: ColabCard;
    readonly splatRelativePath?: string;
    readonly gaussianCount?: number;
    readonly error?: string;
  }[];
}

export function normalizeColabBakeConfig(input: ColabBakeConfigInput = {}): ColabBakeConfig {
  const rawGpu = input.gpu?.trim();
  if (rawGpu && rawGpu.toUpperCase() !== 'AUTO') {
    const bad = rawGpu
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((t) => t.length === 0 || !isValidCard(t));
    if (bad.length > 0) {
      throw new ColabBakeError(
        'COLAB_INVALID_GPU',
        `Invalid --colab-gpu value "${rawGpu}".`,
        'Use T4 (default), auto (T4,L4), L4, A100, G4, V5E1, V6E1, CPU, or a comma fallback chain like L4,T4.',
      );
    }
  }
  const cardChain = parseCardChain(rawGpu);
  const primary = COLAB_CARDS[cardChain[0]!];

  const rawShape = (input.shape ?? 'standard').trim().toLowerCase();
  if (rawShape !== 'standard' && rawShape !== 'high-mem') {
    throw new ColabBakeError(
      'COLAB_INVALID_SHAPE',
      `Invalid --colab-shape "${input.shape ?? ''}". Expected "standard" or "high-mem".`,
      'Pass --colab-shape standard (default) or --colab-shape high-mem.',
    );
  }

  const session = (input.session ?? 'cw-bake').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(session)) {
    throw new ColabBakeError(
      'COLAB_INVALID_SESSION',
      `Invalid --colab-session "${session}".`,
      'Session names must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$ (no leading dash or whitespace).',
    );
  }

  const rawWorkers = input.workers ?? 1;
  if (!Number.isInteger(rawWorkers) || rawWorkers < 1) {
    throw new ColabBakeError(
      'COLAB_INVALID_WORKERS',
      `Invalid --colab-workers "${String(rawWorkers)}". Expected a positive integer.`,
      `Pass --colab-workers 1..${primary.poolCeiling} for ${primary.card}.`,
    );
  }
  const workers = Math.min(rawWorkers, Math.max(1, primary.poolCeiling));

  const capCu = input.capCu ?? DEFAULT_COLAB_BAKE_CAP_CU;
  if (!Number.isFinite(capCu) || capCu <= 0) {
    throw new ColabBakeError(
      'COLAB_INVALID_CAP',
      `Invalid --colab-cap "${String(capCu)}". Expected a positive CU limit.`,
      'Example: --colab-cap 5.0',
    );
  }

  const maxRateCuPerHr = input.maxRateCuPerHr ?? null;
  if (maxRateCuPerHr !== null && (!Number.isFinite(maxRateCuPerHr) || maxRateCuPerHr <= 0)) {
    throw new ColabBakeError(
      'COLAB_INVALID_MAX_RATE',
      `Invalid --colab-max-rate "${String(maxRateCuPerHr)}". Expected a positive CU/hr limit.`,
      'Example: --colab-max-rate 2.5',
    );
  }

  const wallMs = input.wallMs ?? DEFAULT_COLAB_BAKE_WALL_MS;
  if (!Number.isInteger(wallMs) || wallMs < 10_000) {
    throw new ColabBakeError(
      'COLAB_INVALID_WALL',
      `Invalid --colab-wall-s value (${Math.round(wallMs / 1000)}s). Expected >= 10s.`,
      'Example: --colab-wall-s 3600',
    );
  }

  const minBalanceCu = input.minBalanceCu ?? DEFAULT_COLAB_BAKE_MIN_BALANCE_CU;
  if (!Number.isFinite(minBalanceCu) || minBalanceCu < 0) {
    throw new ColabBakeError(
      'COLAB_INVALID_MIN_BALANCE',
      `Invalid --colab-min-balance "${String(minBalanceCu)}".`,
      'Pass a non-negative CU balance threshold.',
    );
  }

  return {
    cardChain,
    shape: rawShape,
    session,
    workers,
    capCu,
    maxRateCuPerHr,
    wallMs,
    minBalanceCu,
    stopOnExit: input.stopOnExit ?? true,
    ...(input.colabBin ? { colabBin: input.colabBin } : {}),
  };
}

function resolveTargetProject(store: ProjectStore, projectId?: string): WalkWorldProject {
  if (projectId) {
    const found = store.getProject(projectId);
    if (!found) {
      throw new ColabBakeError(
        'BAKE_PROJECT_NOT_FOUND',
        `Project "${projectId}" not found in worlds directory.`,
        'Verify --project and --data-dir, or run `charter-worlds init <dir>`.',
      );
    }
    return found;
  }
  const all = store.listProjects();
  if (all.length === 1) {
    const loaded = store.getProject(all[0]!.id);
    if (loaded) return loaded;
  }
  if (all.length === 0) {
    throw new ColabBakeError(
      'BAKE_NO_PROJECTS',
      'No Charter Worlds projects found in --data-dir.',
      'Run `charter-worlds init <dir>` first or pass --data-dir pointing to an existing project.',
    );
  }
  throw new ColabBakeError(
    'BAKE_AMBIGUOUS_PROJECT',
    `Multiple projects found (${all.map((p) => p.id).join(', ')}). Pass --project <id>.`,
    `Example: --project ${all[0]!.id}`,
  );
}

function normalizeMaxSplats(raw: number | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!Number.isInteger(raw) || raw < BAKE_MIN_MAX_SPLATS || raw > BAKE_MAX_MAX_SPLATS) {
    throw new ColabBakeError(
      'BAKE_INVALID_MAX_SPLATS',
      `Invalid --max-splats value "${String(raw)}". Expected integer in [${BAKE_MIN_MAX_SPLATS}, ${BAKE_MAX_MAX_SPLATS}].`,
      'Example: --max-splats 150000',
    );
  }
  return raw;
}

/** Non-billing preflight check (`colab usage` + `colab sessions` only — zero VM allocation). */
export async function runColabBakeDoctor(opts: {
  colab?: ColabBakeConfig;
  _testExecutor?: ColabExecutor;
} = {}): Promise<ColabBakeDoctorReport> {
  const cfg = opts.colab ?? normalizeColabBakeConfig();
  const primary = COLAB_CARDS[cfg.cardChain[0] ?? DEFAULT_CARD];
  const resolvedShape = resolveCardShape(primary.card, cfg.shape);
  const manager = new ColabSessionManager({
    executor: opts._testExecutor,
    colabBin: cfg.colabBin,
    minBalanceCu: cfg.minBalanceCu,
    maxRateCuPerHr: cfg.maxRateCuPerHr,
    capCu: cfg.capCu,
    wallMs: cfg.wallMs,
  });

  try {
    const [usage] = await Promise.all([manager.readUsage(15_000), manager.listSessions(15_000)]);
    const enoughBalance = usage.balanceCu === null || usage.balanceCu >= cfg.minBalanceCu;
    return {
      ok: enoughBalance,
      cardChain: cfg.cardChain,
      primaryCard: primary.card,
      resolvedShape,
      recommendedDtype: primary.recommendedDtype,
      poolCeiling: primary.poolCeiling,
      balanceCu: usage.balanceCu,
      rateCuPerHr: usage.rateCuPerHr,
      activeAssignments: usage.activeAssignments,
      ...(!enoughBalance
        ? {
            errorCode: 'INSUFFICIENT_BALANCE',
            errorMessage: `Balance ${usage.balanceCu?.toFixed(2)} CU is below minimum ${cfg.minBalanceCu} CU.`,
          }
        : {}),
    };
  } catch (err) {
    const ce = err instanceof ColabComputeError ? err : null;
    return {
      ok: false,
      cardChain: cfg.cardChain,
      primaryCard: primary.card,
      resolvedShape,
      recommendedDtype: primary.recommendedDtype,
      poolCeiling: primary.poolCeiling,
      balanceCu: null,
      rateCuPerHr: null,
      activeAssignments: null,
      errorCode: ce?.code ?? 'EXEC_FAILED',
      errorMessage: scrubColabSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

const REMOTE_COLAB_BAKE_PYTHON = [
  'import os, shutil, subprocess, sys, tarfile',
  'work = PAYLOAD["workDir"]',
  'os.makedirs(work, exist_ok=True)',
  'frames_dir = PAYLOAD.get("remoteFramesDir") or os.path.join(work, "images")',
  'os.makedirs(frames_dir, exist_ok=True)',
  'tar_path = PAYLOAD.get("remoteFramesTar")',
  'if tar_path and os.path.isfile(tar_path):',
  '    with tarfile.open(tar_path, "r") as tf:',
  '        for m in tf.getmembers():',
  '            if not m.isfile(): continue',
  '            base = os.path.basename(m.name)',
  '            if not base or base.startswith("."): continue',
  '            with tf.extractfile(m) as src, open(os.path.join(frames_dir, base), "wb") as dst:',
  '                shutil.copyfileobj(src, dst)',
  'elif not os.path.isdir(frames_dir) or not any(os.path.isfile(os.path.join(frames_dir, fn)) for fn in os.listdir(frames_dir)):',
  '    raise RuntimeError(f"No uploaded frames found in {frames_dir} and remoteFramesTar is absent")',
  'driver_path = os.path.join(work, "mapanything_driver.py")',
  'with open(driver_path, "w", encoding="utf-8") as f:',
  '    f.write(PAYLOAD["driverSource"])',
  'subprocess.check_call([sys.executable, driver_path, "--apache", "--frames-dir", frames_dir, "--output-dir", work, "--memory-efficient"])',
  'brush_out = os.path.join(work, "brush-out")',
  'os.makedirs(brush_out, exist_ok=True)',
  'brush_bin = shutil.which("brush") or shutil.which("brush_app")',
  'if not brush_bin:',
  '    raise RuntimeError("Brush CLI not installed inside Colab VM. Install brush_app before running remote 3DGS training.")',
  'brush_cmd = [brush_bin, work, "--total-steps", str(PAYLOAD["steps"]), "--sh-degree", "0", "--export-path", brush_out, "--export-name", "room.ply"]',
  'if PAYLOAD.get("maxSplats"):',
  '    brush_cmd.extend(["--max-splats", str(PAYLOAD["maxSplats"])])',
  'subprocess.check_call(brush_cmd)',
  'out_tar = PAYLOAD["remoteOutTar"]',
  'with tarfile.open(out_tar, "w") as out_tf:',
  '    ply = os.path.join(brush_out, "room.ply")',
  '    if not os.path.isfile(ply): raise RuntimeError("Missing room.ply from Brush")',
  '    out_tf.add(ply, arcname="room.ply")',
  '    sparse_dir = os.path.join(work, "sparse", "0")',
  '    if os.path.isdir(sparse_dir):',
  '        for fn in sorted(os.listdir(sparse_dir)):',
  '            fp = os.path.join(sparse_dir, fn)',
  '            if os.path.isfile(fp): out_tf.add(fp, arcname=f"sparse/0/{fn}")',
  'emit({"ok": True, "remoteOutTar": out_tar, "plyBytes": os.path.getsize(ply)})',
].join('\n');

function mapColabBakeError(err: unknown): ColabBakeError {
  if (err instanceof ColabBakeError) return err;
  if (err instanceof ColabComputeError) {
    return new ColabBakeError(err.code, err.message, err.hint, err.retryable);
  }
  return new ColabBakeError(
    'COLAB_BAKE_FAILED',
    err instanceof Error ? err.message : String(err),
    'Run `charter-worlds doctor --bake --colab --json` to verify Google Colab CLI login and CU balance.',
    false,
  );
}

/**
 * Execute a single room bake inside an already-provisioned Colab session (shared by
 * single-room `bakeRoomColab` and multi-room `bakeTownColab` 2× T4 sharding).
 */
async function executeRemoteBakeInSession(params: {
  manager: ColabSessionManager;
  sessionName: string;
  card: ColabCard;
  shape: CardShape;
  store: ProjectStore;
  project: WalkWorldProject;
  roomId: string;
  inputPath: string;
  preset: BakePresetSpec;
  maxSplats?: number;
  forceCollapse: boolean;
  onProgress?: (msg: string) => void;
}): Promise<Omit<ColabBakeSuccessResult, 'colab'> & { sessionName: string; card: ColabCard; shape: CardShape }> {
  const validated = validateBakeInput(params.inputPath);
  const workDir = mkdtempSync(join(tmpdir(), 'cw-colab-bake-'));
  const remoteBase = `/tmp/cw_bake_${params.roomId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const localFramesManifest = join(workDir, 'frames.json');
  const localOutPly = join(workDir, 'room.ply');
  const localSparseDir = join(workDir, 'sparse', '0');
  mkdirSync(localSparseDir, { recursive: true });

  try {
    if (validated.kind !== 'frames-dir') {
      throw new ColabBakeError(
        'COLAB_VIDEO_PREEXTRACT_REQUIRED',
        'Video inputs must be extracted to a frames directory before uploading to Colab.',
        'Extract 16–32 frames locally with ffmpeg (or run local `charter-worlds bake <video> --dry-run`) and pass the frames directory.',
      );
    }

    // Upload frame list manifest + frames to the Colab VM via safe colab-compute transfer API.
    const remoteFramesDir = `${remoteBase}/images`;
    writeFileSync(
      localFramesManifest,
      JSON.stringify({
        roomId: params.roomId,
        frameCount: validated.frameFiles.length,
        files: validated.frameFiles.map((f) => basename(f)),
      }),
      'utf8',
    );
    params.onProgress?.(
      `Uploading ${validated.frameFiles.length} frames for room "${params.roomId}" to Colab ${params.card} (${params.sessionName})...`,
    );
    await params.manager.uploadFile(params.sessionName, localFramesManifest, `${remoteBase}/frames.json`);
    for (let i = 0; i < validated.frameFiles.length; i++) {
      const f = validated.frameFiles[i]!;
      await params.manager.uploadFile(params.sessionName, f, `${remoteFramesDir}/${basename(f)}`);
    }

    params.onProgress?.(
      `Running Apache-2.0 MapAnything (${COLAB_CARDS[params.card].recommendedDtype}) + Brush (${params.preset.steps} steps, SH0) on ${params.sessionName}...`,
    );
    await params.manager.execPythonJson<{ ok: boolean; remoteOutTar?: string; plyBytes?: number }>(
      params.sessionName,
      REMOTE_COLAB_BAKE_PYTHON,
      {
        workDir: remoteBase,
        remoteFramesDir,
        remoteFramesTar: `${remoteBase}/frames.tar`,
        remoteOutTar: `${remoteBase}/out.tar`,
        driverSource: MAPANYTHING_APACHE_DRIVER_PY,
        steps: params.preset.steps,
        ...(params.maxSplats !== undefined ? { maxSplats: params.maxSplats } : {}),
      },
      { timeoutMs: 1_800_000 },
    );

    // Download baked room.ply + COLMAP sparse/0 files back for local verification & SH0 .spz ingest.
    // Prefer binary .bin files emitted by MAPANYTHING_APACHE_DRIVER_PY, falling back to .txt when absent.
    params.onProgress?.(`Downloading baked room.ply & COLMAP poses from ${params.sessionName}...`);
    await params.manager.downloadFile(params.sessionName, `${remoteBase}/brush-out/room.ply`, localOutPly);
    for (const baseName of ['cameras', 'images', 'points3D'] as const) {
      const binFile = `${baseName}.bin`;
      const localBin = join(localSparseDir, binFile);
      let hasBin = false;
      try {
        await params.manager.downloadFile(
          params.sessionName,
          `${remoteBase}/sparse/0/${binFile}`,
          localBin,
        );
        if (existsSync(localBin)) {
          const st = lstatSync(localBin);
          hasBin = !st.isSymbolicLink() && st.isFile() && st.size > 0;
        }
      } catch {
        // Binary COLMAP file absent on VM; fall back to text format below.
      }
      if (!hasBin) {
        const txtFile = `${baseName}.txt`;
        try {
          await params.manager.downloadFile(
            params.sessionName,
            `${remoteBase}/sparse/0/${txtFile}`,
            join(localSparseDir, txtFile),
          );
        } catch {
          // Optional sparse file when absent.
        }
      }
    }

    if (!existsSync(localOutPly)) {
      throw new ColabBakeError(
        'BAKE_MISSING_OUTPUT_PLY',
        `Downloaded Colab bake output is missing room.ply (${params.sessionName}).`,
        'Inspect Colab VM logs and ensure Brush finished cleanly.',
      );
    }
    const outStat = lstatSync(localOutPly);
    if (outStat.isSymbolicLink() || !outStat.isFile()) {
      throw new ColabBakeError(
        'BAKE_SYMLINK_REJECTED',
        'Downloaded room.ply must be a regular file.',
        'Check temporary work directory permissions.',
      );
    }

    const colabHealth = inspectColmapDir(workDir, { storedFormat: 'spz' });
    if (colabHealth.blocking && !params.forceCollapse) {
      const errSummary = colabHealth.findings
        .filter((f) => f.severity === 'error')
        .map((f) => `${f.code}: ${f.message}`)
        .join('; ');
      throw new ColabBakeError(
        'BAKE_COLMAP_COLLAPSE',
        `Aborted Colab bake ingest due to pose collapse (${errSummary}).`,
        'Re-capture with denser view overlap or pass --force-collapse to override.',
      );
    }

    const ingested = await ingestSplatStream(createReadStream(localOutPly), {
      compactMode: 'spz',
      maxSplats: params.maxSplats,
      declaredContentLength: outStat.size,
      plyStreamMaxBytes: RAW_PLY_INGEST_MAX_BYTES,
    });

    const saved = await params.store.saveRoomSplat({
      projectId: params.project.id,
      roomId: params.roomId,
      buffer: ingested.buffer,
      formatHint: 'spz',
      generatorId: BAKE_GENERATOR_ID,
      license: BAKE_LICENSE,
      commercialUseAllowed: true,
      attribution: BAKE_ATTRIBUTION,
      spawnPose: colabHealth.captureEnvelope.camera0Pose,
      transform: ingested.recommendedTransform,
    });

    const decodedCloud = await decodeSplatBytes(ingested.buffer, 'spz');
    const extractedGrid = extractWalkGrid(decodedCloud, {
      transform: ingested.recommendedTransform,
      spawnPose: colabHealth.captureEnvelope.camera0Pose,
      captureEnvelope: colabHealth.captureEnvelope,
    });

    const enrichedProject: WalkWorldProject = {
      ...saved.project,
      rooms: saved.project.rooms.map((r) =>
        r.id === params.roomId && r.neural.bakedSplat
          ? {
              ...r,
              neural: {
                ...r.neural,
                bakedSplat: {
                  ...r.neural.bakedSplat,
                  captureEnvelope: colabHealth.captureEnvelope,
                  walkGrid: extractedGrid.walkGrid,
                },
              },
            }
          : r,
      ),
    };
    const finalProject = params.store.saveProject(enrichedProject);

    return {
      action: 'bake-colab',
      dryRun: false,
      projectId: finalProject.id,
      roomId: params.roomId,
      inputKind: validated.kind,
      frameCount: validated.frameFiles.length,
      preset: params.preset,
      ...(params.maxSplats !== undefined ? { maxSplats: params.maxSplats } : {}),
      modelId: BAKE_MAPANYTHING_MODEL_ID,
      license: BAKE_LICENSE,
      commercialUseAllowed: true,
      sessionName: params.sessionName,
      card: params.card,
      shape: params.shape,
      colabHealth,
      ingestReport: ingested.ingestReport,
      captureEnvelope: colabHealth.captureEnvelope,
      walkGrid: extractedGrid.walkGrid,
      splatRelativePath: saved.splatRef.relativePath,
      splatSha256: saved.splatRef.sha256,
      splatByteLength: saved.splatRef.byteLength,
      gaussianCount: saved.splatRef.gaussianCount,
      project: finalProject,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Bake a single Charter Worlds room on Google Colab Compute Units (defaults to T4 fp16
 * with comma/auto capacity fallback and 3-stop-reason Cap/Wall guards).
 */
export async function bakeRoomColab(options: ColabBakeRoomOptions): Promise<ColabBakeRoomResult> {
  const preset = BAKE_PRESETS[options.preset ?? 'fast-5k'];
  const maxSplats = normalizeMaxSplats(options.maxSplats);
  const validated = validateBakeInput(options.inputPath);
  const project = resolveTargetProject(options.store, options.projectId);
  const targetRoom = project.rooms.find((r) => r.id === options.roomId);
  if (!targetRoom) {
    throw new ColabBakeError(
      'BAKE_ROOM_NOT_FOUND',
      `Room "${options.roomId}" not found in project "${project.id}".`,
      `Available rooms: ${project.rooms.map((r) => r.id).join(', ')}.`,
    );
  }

  const primary = COLAB_CARDS[options.colab.cardChain[0] ?? DEFAULT_CARD];
  const resolvedShape = resolveCardShape(primary.card, options.colab.shape);

  if (options.dryRun) {
    const plannedSteps: ColabBakeDryRunStep[] = [
      {
        step: 'preflight-usage',
        where: 'local',
        detail: `colab usage (minBalance=${options.colab.minBalanceCu} CU${options.colab.maxRateCuPerHr !== null ? `, maxRate=${options.colab.maxRateCuPerHr} CU/hr` : ''})`,
      },
      {
        step: 'provision-vm',
        where: 'colab-vm',
        detail: `colab new -s ${options.colab.session} chain=[${options.colab.cardChain.join(',')}] shape=${resolvedShape} cap=${options.colab.capCu} CU wall=${Math.round(options.colab.wallMs / 1000)}s`,
      },
      {
        step: 'upload-frames',
        where: 'colab-vm',
        detail: `upload ${validated.frameFiles.length} frame(s) from ${validated.absPath}`,
      },
      {
        step: 'map-anything-apache-and-brush',
        where: 'colab-vm',
        detail: `${BAKE_MAPANYTHING_MODEL_ID} (amp_dtype=${primary.recommendedDtype}) + pycolmap BA + Brush (${preset.name}: ${preset.steps} steps, SH0${maxSplats !== undefined ? `, maxSplats=${maxSplats}` : ''})`,
      },
      {
        step: 'local-colmap-health-and-spz-ingest',
        where: 'local',
        detail: 'download room.ply + sparse/0 -> inspectColmapDir -> streaming RUB SH0 .spz v3 + 10cm WalkGrid',
      },
      {
        step: 'stop-vm',
        where: 'colab-vm',
        detail: `colab stop -s ${options.colab.session} (guaranteed in finally)`,
      },
    ];

    return {
      action: 'bake-colab',
      dryRun: true,
      projectId: project.id,
      roomId: targetRoom.id,
      inputKind: validated.kind,
      inputPath: validated.absPath,
      inputFrameCount: validated.frameFiles.length,
      preset,
      ...(maxSplats !== undefined ? { maxSplats } : {}),
      modelId: BAKE_MAPANYTHING_MODEL_ID,
      license: BAKE_LICENSE,
      commercialUseAllowed: true,
      colab: {
        cardChain: options.colab.cardChain,
        primaryCard: primary.card,
        resolvedShape,
        recommendedDtype: primary.recommendedDtype,
        session: options.colab.session,
        workers: 1,
        capCu: options.colab.capCu,
        maxRateCuPerHr: options.colab.maxRateCuPerHr,
        wallMs: options.colab.wallMs,
      },
      plannedSteps,
    };
  }

  const manager = new ColabSessionManager({
    executor: options._testExecutor,
    colabBin: options.colab.colabBin,
    minBalanceCu: options.colab.minBalanceCu,
    maxRateCuPerHr: options.colab.maxRateCuPerHr,
    capCu: options.colab.capCu,
    wallMs: options.colab.wallMs,
    autoStart: true,
    stopOnExit: options.colab.stopOnExit,
    now: options._testNow,
  });

  try {
    const managed = await manager.ensureSession({
      session: options.colab.session,
      cardChain: options.colab.cardChain,
      shape: options.colab.shape,
    });
    const out = await executeRemoteBakeInSession({
      manager,
      sessionName: managed.name,
      card: managed.card,
      shape: managed.shape,
      store: options.store,
      project,
      roomId: targetRoom.id,
      inputPath: options.inputPath,
      preset,
      maxSplats,
      forceCollapse: Boolean(options.forceCollapse),
      onProgress: options.onProgress,
    });
    const estimatedCuSpent = manager.getEstimatedCuSpent();
    const stopRes = await manager.stopAllOwned();
    const { sessionName: _s, card, shape, ...rest } = out;
    void _s;
    return {
      ...rest,
      colab: {
        session: managed.name,
        card,
        shape,
        recommendedDtype: COLAB_CARDS[card].recommendedDtype,
        estimatedCuSpent,
        sessionStopped: stopRes.allStopped,
      },
    };
  } catch (err) {
    throw mapColabBakeError(err);
  } finally {
    await manager.stopAllOwned();
  }
}

/**
 * Horizontally shard multi-room town bakes across `1..N` Google Colab GPUs
 * (defaults to `2× T4` with `HTTP 412`/`503` automatic worker degradation) via
 * `ColabShardPool`, guaranteeing `stopAllOwned()` in `finally`.
 */
export async function bakeTownColab(options: ColabTownBakeOptions): Promise<ColabTownBakeSummary> {
  if (options.rooms.length === 0) {
    throw new ColabBakeError(
      'BAKE_EMPTY_TOWN_BATCH',
      'No rooms supplied for sharded Colab town bake.',
      'Provide at least one room input pair.',
    );
  }
  const preset = BAKE_PRESETS[options.preset ?? 'fast-5k'];
  const maxSplats = normalizeMaxSplats(options.maxSplats);
  const project = resolveTargetProject(options.store, options.projectId);

  for (const item of options.rooms) {
    if (!project.rooms.some((r) => r.id === item.roomId)) {
      throw new ColabBakeError(
        'BAKE_ROOM_NOT_FOUND',
        `Room "${item.roomId}" not found in project "${project.id}".`,
        `Available rooms: ${project.rooms.map((r) => r.id).join(', ')}.`,
      );
    }
    validateBakeInput(item.inputPath);
  }

  const requestedWorkers = Math.min(options.colab.workers, options.rooms.length);
  if (options.dryRun) {
    return {
      action: 'bake-colab-town',
      dryRun: true,
      projectId: project.id,
      requestedWorkers,
      provisionedWorkers: 0,
      succeeded: 0,
      failed: 0,
      estimatedCuSpent: 0,
      allSessionsStopped: true,
      rooms: options.rooms.map((r) => ({ roomId: r.roomId, ok: true })),
    };
  }

  const manager = new ColabSessionManager({
    executor: options._testExecutor,
    colabBin: options.colab.colabBin,
    minBalanceCu: options.colab.minBalanceCu,
    maxRateCuPerHr: options.colab.maxRateCuPerHr,
    capCu: options.colab.capCu,
    wallMs: options.colab.wallMs,
    autoStart: true,
    stopOnExit: options.colab.stopOnExit,
    now: options._testNow,
  });
  const pool = new ColabShardPool(manager);

  try {
    const summary = await pool.run(
      options.rooms.map((r) => ({ id: r.roomId, payload: r })),
      async (item, workerCtx) => {
        const currentProj = options.store.getProject(project.id) ?? project;
        return executeRemoteBakeInSession({
          manager,
          sessionName: workerCtx.session.name,
          card: workerCtx.session.card,
          shape: workerCtx.session.shape,
          store: options.store,
          project: currentProj,
          roomId: item.payload.roomId,
          inputPath: item.payload.inputPath,
          preset,
          maxSplats,
          forceCollapse: Boolean(options.forceCollapse),
          onProgress: options.onProgress,
        });
      },
      {
        sessionPrefix: options.colab.session,
        maxWorkers: requestedWorkers,
        cardChain: options.colab.cardChain,
        shape: options.colab.shape,
        autoDegradeWorkers: true,
        maxItemRetries: 1,
      },
    );

    return {
      action: 'bake-colab-town',
      dryRun: false,
      projectId: project.id,
      requestedWorkers: summary.requestedWorkers,
      provisionedWorkers: summary.provisionedWorkers,
      succeeded: summary.succeeded,
      failed: summary.failed,
      estimatedCuSpent: summary.estimatedCuSpent,
      allSessionsStopped: summary.allSessionsStopped,
      rooms: summary.outcomes.map((o) => ({
        roomId: o.id,
        ok: o.ok,
        workerSession: o.workerSession,
        card: o.card,
        splatRelativePath: o.value?.splatRelativePath,
        gaussianCount: o.value?.gaussianCount,
        ...(o.ok ? {} : { error: scrubColabSecrets(o.errorMessage ?? o.errorCode ?? 'Colab bake failed') }),
      })),
    };
  } catch (err) {
    throw mapColabBakeError(err);
  } finally {
    await manager.stopAllOwned();
  }
}
