// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/bake-runner.ts
// CLI-ONLY local Apache-2.0 room baker (`charter-worlds bake` + `charter-worlds doctor --bake`).
// HARD ISOLATION: Imported EXCLUSIVELY by src/server/cli.ts — NEVER by src/server/studio-server.ts!

import { execFile, spawn } from 'node:child_process';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { decodeSplatBytes } from '../shared/splat-codec.js';
import type { WalkGridData, WalkWorldProject } from '../shared/schema.js';
import type { CaptureEnvelope } from '../shared/splat-math.js';
import { extractWalkGrid } from '../shared/walk-grid.js';
import { inspectColmapDir, type ColmapHealthReport } from './colmap-health.js';
import {
  subsampleColmapPoints3DBin,
  subsampleColmapPoints3DTxt,
} from './colmap-parser.js';
import type { ProjectStore } from './project-store.js';
import {
  RAW_PLY_INGEST_MAX_BYTES,
  ingestSplatStream,
  type SplatIngestReport,
} from './splat-stream-ingest.js';

const execFileAsync = promisify(execFile);

export const BAKE_MAPANYTHING_MODEL_ID = 'facebook/map-anything-apache';
export const BAKE_GENERATOR_ID = 'map-anything-apache+brush-v0.3';
export const BAKE_LICENSE = 'Apache-2.0' as const;
export const BAKE_ATTRIBUTION = 'facebook/map-anything-apache (Apache-2.0) + Brush (Apache-2.0)';
export const BAKE_VIDEO_TARGET_FRAMES = 32;
export const BAKE_MIN_MAX_SPLATS = 1_000;
export const BAKE_MAX_MAX_SPLATS = 1_000_000;
export const BAKE_SEED_BUDGET_RATIO = 0.6;
export const DEFAULT_BAKE_FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;
export const DEFAULT_BAKE_PYTHON_TIMEOUT_MS = 30 * 60 * 1000;
export const DEFAULT_BAKE_BRUSH_TIMEOUT_MS = 30 * 60 * 1000;

export type BakePresetName = 'fast-5k' | 'balanced-10k';

export interface BakePresetSpec {
  readonly name: BakePresetName;
  readonly steps: number;
  readonly shDegree: 0;
  readonly approxSecondsRtx5090: number;
  readonly benchmarkPsnrDb: number;
}

export const BAKE_PRESETS: Readonly<Record<BakePresetName, BakePresetSpec>> = Object.freeze({
  'fast-5k': Object.freeze({
    name: 'fast-5k',
    steps: 5_000,
    shDegree: 0,
    approxSecondsRtx5090: 50,
    benchmarkPsnrDb: 28.32,
  }),
  'balanced-10k': Object.freeze({
    name: 'balanced-10k',
    steps: 10_000,
    shDegree: 0,
    approxSecondsRtx5090: 90,
    benchmarkPsnrDb: 28.49,
  }),
});

export function isBakePreset(value: string): value is BakePresetName {
  return value === 'fast-5k' || value === 'balanced-10k';
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm']);

export type BakeToolKind = 'python' | 'brush' | 'ffmpeg';

const ALLOWED_TOOL_BASENAMES: Readonly<Record<BakeToolKind, readonly string[]>> = Object.freeze({
  python: ['python', 'python3', 'python.exe'],
  brush: ['brush', 'brush_app', 'brush.exe', 'brush_app.exe'],
  ffmpeg: ['ffmpeg', 'ffmpeg.exe'],
});

const ALLOWED_REALPATH_BASENAME_RE: Readonly<Record<BakeToolKind, RegExp>> = Object.freeze({
  // Allows /usr/bin/python3 -> /usr/bin/python3.12 while strictly rejecting node, bash, sh, cmd, powershell, etc.
  python: /^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i,
  brush: /^(?:brush|brush_app)(?:\.exe)?$/i,
  ffmpeg: /^ffmpeg(?:\.exe)?$/i,
});

const ALLOWED_CHILD_ENV_KEYS = [
  'SYSTEMROOT',
  'SystemRoot',
  'WINDIR',
  'PATHEXT',
  'PATH',
  'TEMP',
  'TMP',
  'LOCALAPPDATA',
  'APPDATA',
  'USERPROFILE',
  'HOME',
  'CUDA_PATH',
  'CUDA_VISIBLE_DEVICES',
  'VK_ICD_FILENAMES',
  'HF_HOME',
  'TORCH_HOME',
  'XDG_CACHE_HOME',
] as const;

/** Static constant Python script driving MapAnything Apache-2.0 (+ optional BSD-3 pycolmap BA refinement) via sys.argv only. */
export const MAPANYTHING_APACHE_DRIVER_PY = [
  'import argparse, os, shutil, struct, sys, tempfile',
  'import numpy as np',
  'from PIL import Image, ImageOps',
  'p = argparse.ArgumentParser()',
  'p.add_argument("--apache", action="store_true", required=True)',
  'p.add_argument("--frames-dir", required=True)',
  'p.add_argument("--output-dir", required=True)',
  'p.add_argument("--memory-efficient", action="store_true", default=True)',
  'args = p.parse_args()',
  'if not args.apache:',
  '    raise SystemExit("Only Apache-2.0 facebook/map-anything-apache is permitted.")',
  'import torch',
  'from mapanything.models import MapAnything',
  'from mapanything.utils.image import load_images',
  'def _r2q(R):',
  '    Rxx, Ryx, Rzx, Rxy, Ryy, Rzy, Rxz, Ryz, Rzz = R.astype(np.float64).flat',
  '    K = np.array([[Rxx-Ryy-Rzz,0,0,0],[Ryx+Rxy,Ryy-Rxx-Rzz,0,0],[Rzx+Rxz,Rzy+Ryz,Rzz-Rxx-Ryy,0],[Ryz-Rzy,Rzx-Rxz,Rxy-Ryx,Rxx+Ryy+Rzz]]) / 3.0',
  '    ev, ec = np.linalg.eigh(K)',
  '    q = ec[[3, 0, 1, 2], int(np.argmax(ev))]',
  '    return -q if q[0] < 0 else q',
  'device = "cuda" if torch.cuda.is_available() else "cpu"',
  'if device == "cuda":',
  '    try: torch.cuda.set_per_process_memory_fraction(0.86, 0)',
  '    except Exception: pass',
  'exts = (".jpg", ".jpeg", ".png", ".webp")',
  'names = [f for f in sorted(os.listdir(args.frames_dir)) if f.lower().endswith(exts)]',
  'orig_sizes = []',
  'for n in names:',
  '    with Image.open(os.path.join(args.frames_dir, n)) as im:',
  '        im = ImageOps.exif_transpose(im)',
  '        orig_sizes.append(im.size)',
  'model = MapAnything.from_pretrained("facebook/map-anything-apache").to(device)',
  'views = load_images(args.frames_dir)',
  'if len(views) != len(names):',
  '    raise SystemExit(f"View count mismatch: loaded {len(views)} vs {len(names)} files")',
  'amp_dtype = "bf16" if (device == "cuda" and torch.cuda.is_bf16_supported()) else "fp16"',
  'preds = model.infer(views, apply_mask=True, mask_edges=True, memory_efficient_inference=True, use_amp=(device == "cuda"), amp_dtype=amp_dtype)',
  'sparse = os.path.join(args.output_dir, "sparse", "0")',
  'os.makedirs(sparse, exist_ok=True)',
  'ba_ok = False',
  'uniform_size = len(set(orig_sizes)) == 1 and len(names) >= 4',
  'if uniform_size:',
  '    try:',
  '        import pycolmap',
  '        w1, h1 = orig_sizes[0]',
  '        h2, w2 = preds[0]["pts3d"][0].shape[:2]',
  '        sc = max(float(w2) / float(w1), float(h2) / float(h1))',
  '        f_med = float(np.median([0.5 * (float(pr["intrinsics"][0][0,0]) + float(pr["intrinsics"][0][1,1])) / sc for pr in preds]))',
  '        ba_tmp = tempfile.mkdtemp(prefix="cw_ba_")',
  '        try:',
  '            db = os.path.join(ba_tmp, "db.sqlite")',
  '            tri_out = os.path.join(ba_tmp, "tri")',
  '            os.makedirs(tri_out, exist_ok=True)',
  '            ro = pycolmap.ImageReaderOptions()',
  '            ro.camera_model = "SIMPLE_PINHOLE"',
  '            ro.camera_params = f"{f_med},{w1/2.0},{h1/2.0}"',
  '            pycolmap.extract_features(db, args.frames_dir, camera_mode=pycolmap.CameraMode.SINGLE, reader_options=ro, device=pycolmap.Device.cpu)',
  '            pycolmap.match_exhaustive(db, device=pycolmap.Device.cpu)',
  '            with pycolmap.Database.open(db) as database:',
  '                db_cams = database.read_all_cameras()',
  '                db_imgs = {im.name: im for im in database.read_all_images()}',
  '            cam = db_cams[0]',
  '            recon = pycolmap.Reconstruction()',
  '            recon.add_camera(cam)',
  '            rig = pycolmap.Rig(rig_id=cam.camera_id)',
  '            rig.add_ref_sensor(pycolmap.sensor_t(pycolmap.SensorType.CAMERA, cam.camera_id))',
  '            recon.add_rig(rig)',
  '            for pr, nm in zip(preds, names):',
  '                db_im = db_imgs[nm]',
  '                c2w = pr["camera_poses"][0].float().cpu().numpy().astype(np.float64)',
  '                w2c = np.linalg.inv(c2w)',
  '                cfw = pycolmap.Rigid3d(pycolmap.Rotation3d(w2c[:3,:3]), w2c[:3,3])',
  '                fr = pycolmap.Frame(frame_id=db_im.image_id, rig_id=rig.rig_id, rig_from_world=cfw)',
  '                fr.add_data_id(pycolmap.data_t(pycolmap.sensor_t(pycolmap.SensorType.CAMERA, cam.camera_id), db_im.image_id))',
  '                recon.add_frame(fr)',
  '                recon.add_image(pycolmap.Image(image_id=db_im.image_id, name=nm, camera_id=cam.camera_id, frame_id=fr.frame_id))',
  '            tri_opts = pycolmap.IncrementalPipelineOptions()',
  '            tri_opts.ba_refine_focal_length = True',
  '            tri_opts.ba_refine_principal_point = False',
  '            tri_opts.ba_refine_extra_params = False',
  '            tri_opts.triangulation.re_max_angle_error = 6.0',
  '            ba_opts = pycolmap.BundleAdjustmentOptions()',
  '            ba_opts.refine_focal_length = True',
  '            ba_opts.refine_principal_point = False',
  '            ba_opts.refine_extra_params = False',
  '            ref = pycolmap.triangulate_points(recon, db, args.frames_dir, tri_out, clear_points=True, options=tri_opts, refine_intrinsics=True)',
  '            pycolmap.bundle_adjustment(ref, ba_opts)',
  '            ref = pycolmap.triangulate_points(ref, db, args.frames_dir, tri_out, clear_points=False, options=tri_opts, refine_intrinsics=True)',
  '            pycolmap.bundle_adjustment(ref, ba_opts)',
  '            if len(ref.images) == len(names) and len(ref.points3D) >= 500:',
  '                ref.write_binary(sparse)',
  '                ba_ok = True',
  '        finally:',
  '            shutil.rmtree(ba_tmp, ignore_errors=True)',
  '    except Exception as exc:',
  '        sys.stderr.write(f"[charter-bake] pycolmap BA skipped ({exc}); using raw MapAnything poses.\\n")',
  'if not ba_ok:',
  '    all_pts, all_rgb = [], []',
  '    cams, imgs = [], []',
  '    for i, (pred, name, (w1, h1)) in enumerate(zip(preds, names, orig_sizes)):',
  '        pts = pred["pts3d"][0].float().cpu().numpy()',
  '        h2, w2 = pts.shape[:2]',
  '        mask = pred["mask"][0].squeeze(-1).cpu().numpy().astype(bool)',
  '        dz = pred["depth_z"][0].squeeze(-1).float().cpu().numpy()',
  '        ok = mask & (dz > 0) & np.isfinite(pts).all(axis=-1)',
  '        rgb = np.clip(pred["img_no_norm"][0].float().cpu().numpy() * 255.0, 0, 255).astype(np.uint8)',
  '        all_pts.append(pts[ok])',
  '        all_rgb.append(rgb[ok])',
  '        K = pred["intrinsics"][0].float().cpu().numpy()',
  '        sc = max(float(w2) / float(w1), float(h2) / float(h1))',
  '        mx, my = 0.5 * (w1 * sc - w2), 0.5 * (h1 * sc - h2)',
  '        fx, fy = float(K[0, 0]) / sc, float(K[1, 1]) / sc',
  '        cx, cy = (float(K[0, 2]) + 0.5 + mx) / sc, (float(K[1, 2]) + 0.5 + my) / sc',
  '        cams.append((i + 1, 1, int(w1), int(h1), fx, fy, cx, cy))',
  '        c2w = pred["camera_poses"][0].float().cpu().numpy().astype(np.float64)',
  '        w2c = np.linalg.inv(c2w)',
  '        q = _r2q(w2c[:3, :3])',
  '        t = w2c[:3, 3]',
  '        imgs.append((i + 1, q, t, i + 1, name))',
  '    with open(os.path.join(sparse, "cameras.bin"), "wb") as f:',
  '        f.write(struct.pack("<Q", len(cams)))',
  '        for cid, mid, w, h, fx, fy, cx, cy in cams:',
  '            f.write(struct.pack("<IiQQ4d", cid, mid, w, h, fx, fy, cx, cy))',
  '    with open(os.path.join(sparse, "images.bin"), "wb") as f:',
  '        f.write(struct.pack("<Q", len(imgs)))',
  '        for iid, q, t, cid, name in imgs:',
  '            f.write(struct.pack("<I4d3dI", iid, q[0], q[1], q[2], q[3], t[0], t[1], t[2], cid))',
  '            f.write(name.encode("utf-8") + b"\\x00")',
  '            f.write(struct.pack("<Q", 0))',
  '    pts_cat = np.concatenate(all_pts, axis=0) if all_pts else np.zeros((0, 3), np.float32)',
  '    rgb_cat = np.concatenate(all_rgb, axis=0) if all_rgb else np.zeros((0, 3), np.uint8)',
  '    max_pts = 250000',
  '    if len(pts_cat) > max_pts:',
  '        idx = np.linspace(0, len(pts_cat) - 1, max_pts, dtype=np.int64)',
  '        pts_cat, rgb_cat = pts_cat[idx], rgb_cat[idx]',
  '    with open(os.path.join(sparse, "points3D.bin"), "wb") as f:',
  '        f.write(struct.pack("<Q", len(pts_cat)))',
  '        for pid, (xyz, c) in enumerate(zip(pts_cat, rgb_cat), start=1):',
  '            f.write(struct.pack("<Q3d3BdQ", pid, float(xyz[0]), float(xyz[1]), float(xyz[2]), int(c[0]), int(c[1]), int(c[2]), 0.0, 0))',
].join('\n');

export type BakeErrorCode =
  | 'BAKE_INVALID_INPUT_NAME'
  | 'BAKE_INVALID_MAX_SPLATS'
  | 'BAKE_INVALID_TIMEOUT'
  | 'BAKE_INPUT_NOT_FOUND'
  | 'BAKE_SYMLINK_REJECTED'
  | 'BAKE_UNSUPPORTED_INPUT'
  | 'BAKE_INSUFFICIENT_FRAMES'
  | 'BAKE_BINARY_NOT_ALLOWED'
  | 'BAKE_MISSING_PYTHON'
  | 'BAKE_MISSING_BRUSH'
  | 'BAKE_MISSING_FFMPEG'
  | 'BAKE_PROJECT_NOT_FOUND'
  | 'BAKE_ROOM_NOT_FOUND'
  | 'BAKE_COLMAP_COLLAPSE'
  | 'BAKE_SUBPROCESS_FAILED'
  | 'BAKE_SUBPROCESS_TIMEOUT'
  | 'BAKE_MISSING_OUTPUT_PLY';

export class BakeRunnerError extends Error {
  readonly code: BakeErrorCode;
  readonly hint: string;
  readonly colmapHealth?: ColmapHealthReport;

  constructor(
    code: BakeErrorCode,
    message: string,
    hint: string,
    colmapHealth?: ColmapHealthReport,
  ) {
    super(message);
    this.name = 'BakeRunnerError';
    this.code = code;
    this.hint = hint;
    this.colmapHealth = colmapHealth;
  }
}

export interface SubprocessInvocation {
  readonly tool: BakeToolKind;
  readonly executable: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly watchOutputPath?: string;
  readonly timeoutMs?: number;
}

export interface SubprocessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut?: boolean;
}

/** Internal test-only hook for injecting fake binaries without weakening production allowlists. */
export type BakeSubprocessExecutor = (
  invocation: SubprocessInvocation,
) => Promise<SubprocessResult>;

/**
 * Builds a strictly stripped child process environment preserving OS/GPU/cache variables
 * and PYTHONNOUSERSITE=1 while excluding HF_TOKEN, HUGGING_FACE_HUB_TOKEN, and all cloud/git/npm secrets.
 */
export function buildSanitizedChildEnv(
  sourceEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const key of ALLOWED_CHILD_ENV_KEYS) {
    const val = sourceEnv[key];
    if (typeof val === 'string' && val.length > 0) {
      clean[key] = val;
    }
  }
  clean.PYTHONNOUSERSITE = '1';
  clean.PYTHONUTF8 = '1';
  return clean;
}

/**
 * Strictly validates an executable binary path via realpathSync + statSync().isFile() + tool basename allowlist.
 * NEVER permits node/node.exe or arbitrary interpreters in production CLI.
 */
export function validateAllowedBinaryPath(kind: BakeToolKind, candidatePath: string): string {
  const trimmed = candidatePath.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new BakeRunnerError(
      'BAKE_BINARY_NOT_ALLOWED',
      `Invalid ${kind} executable path.`,
      `Install ${kind} on PATH or point to a valid ${ALLOWED_TOOL_BASENAMES[kind].join(' / ')} binary.`,
    );
  }

  const inputBase = basename(trimmed).toLowerCase();
  const allowedInputNames = ALLOWED_TOOL_BASENAMES[kind];
  if (!allowedInputNames.includes(inputBase)) {
    throw new BakeRunnerError(
      'BAKE_BINARY_NOT_ALLOWED',
      `Refusing non-allowlisted ${kind} binary "${inputBase}".`,
      `Allowed ${kind} basenames: ${allowedInputNames.join(', ')}.`,
    );
  }

  let real: string;
  try {
    real = realpathSync(trimmed);
  } catch {
    throw new BakeRunnerError(
      'BAKE_BINARY_NOT_ALLOWED',
      `Executable for ${kind} does not exist: ${trimmed}`,
      `Ensure ${kind} is installed and accessible on PATH.`,
    );
  }

  let st;
  try {
    st = statSync(real);
  } catch {
    throw new BakeRunnerError(
      'BAKE_BINARY_NOT_ALLOWED',
      `Cannot stat resolved ${kind} binary: ${real}`,
      `Ensure ${kind} is a regular executable file.`,
    );
  }

  if (!st.isFile()) {
    throw new BakeRunnerError(
      'BAKE_BINARY_NOT_ALLOWED',
      `Resolved ${kind} path is not a regular file: ${real}`,
      `Point to a regular executable binary for ${kind}.`,
    );
  }

  const realBase = basename(real);
  if (!ALLOWED_REALPATH_BASENAME_RE[kind].test(realBase)) {
    throw new BakeRunnerError(
      'BAKE_BINARY_NOT_ALLOWED',
      `Resolved ${kind} binary basename "${realBase}" failed strict allowlist check.`,
      `Allowed ${kind} binaries: ${allowedInputNames.join(', ')}.`,
    );
  }

  return real;
}

/** Resolves an allowlisted tool binary from explicit override, env override, or PATH scan. */
export function resolveAllowedBinary(
  kind: BakeToolKind,
  opts?: {
    overridePath?: string;
    env?: Readonly<Record<string, string | undefined>>;
  },
): string | null {
  const env = opts?.env ?? process.env;
  const envKey =
    kind === 'python'
      ? 'CHARTER_BAKE_PYTHON'
      : kind === 'brush'
        ? 'CHARTER_BAKE_BRUSH'
        : 'CHARTER_BAKE_FFMPEG';

  const explicit = opts?.overridePath?.trim() || env[envKey]?.trim();
  if (explicit) {
    return validateAllowedBinaryPath(kind, explicit);
  }

  const pathEnv = env.PATH ?? env.Path ?? '';
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of ALLOWED_TOOL_BASENAMES[kind]) {
      const candidate = join(dir, name);
      if (!existsSync(candidate)) continue;
      try {
        return validateAllowedBinaryPath(kind, candidate);
      } catch {
        // Keep scanning PATH if an entry was a directory or non-allowlisted target
      }
    }
  }

  return null;
}

function rejectDashPrefixedBasename(rawInput: string): void {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new BakeRunnerError(
      'BAKE_INVALID_INPUT_NAME',
      'Missing input frames directory or video file path.',
      'Pass a folder of PNG/JPEG frames or an .mp4/.mov/.mkv/.webm video.',
    );
  }
  const base = basename(trimmed);
  if (trimmed.startsWith('-') || base.startsWith('-')) {
    throw new BakeRunnerError(
      'BAKE_INVALID_INPUT_NAME',
      `Refusing dash-prefixed input path "${base}" to prevent subprocess argument injection.`,
      'Rename the folder or video file so its filename does not begin with "-".',
    );
  }
}

export interface ValidatedBakeInput {
  readonly kind: 'frames-dir' | 'video';
  readonly absPath: string;
  readonly frameFiles: readonly string[];
}

/** Validates <framesDir|video> input path, rejecting dash prefixes and symlinks. */
export function validateBakeInput(rawInput: string): ValidatedBakeInput {
  rejectDashPrefixedBasename(rawInput);
  const absPath = resolve(rawInput);
  if (!existsSync(absPath)) {
    throw new BakeRunnerError(
      'BAKE_INPUT_NOT_FOUND',
      `Bake input path not found: ${absPath}`,
      'Check the frames directory or video path and retry.',
    );
  }

  const st = lstatSync(absPath);
  if (st.isSymbolicLink()) {
    throw new BakeRunnerError(
      'BAKE_SYMLINK_REJECTED',
      `Refusing symlink bake input: ${absPath}`,
      'Pass a real directory or regular video file (symlinks are disallowed).',
    );
  }

  if (st.isDirectory()) {
    const entries = readdirSync(absPath).sort();
    const frameFiles: string[] = [];
    for (const entry of entries) {
      if (entry.startsWith('-')) {
        throw new BakeRunnerError(
          'BAKE_INVALID_INPUT_NAME',
          `Refusing dash-prefixed file inside frames directory: "${entry}"`,
          'Rename files so no filename begins with "-".',
        );
      }
      const fullPath = join(absPath, entry);
      const est = lstatSync(fullPath);
      if (est.isSymbolicLink()) {
        throw new BakeRunnerError(
          'BAKE_SYMLINK_REJECTED',
          `Refusing symlink inside frames directory: "${entry}"`,
          'Replace symlinks with regular PNG/JPEG/WebP image files.',
        );
      }
      if (!est.isFile()) continue;
      const ext = extname(entry).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        frameFiles.push(fullPath);
      }
    }
    if (frameFiles.length < 2) {
      throw new BakeRunnerError(
        'BAKE_INSUFFICIENT_FRAMES',
        `Expected at least 2 PNG/JPEG/WebP frames in ${absPath}, found ${frameFiles.length}.`,
        'Provide 16-32 sharp overlapping room images (PNG/JPEG/WebP) or a short room walkthrough video.',
      );
    }
    return { kind: 'frames-dir', absPath, frameFiles };
  }

  if (st.isFile()) {
    const ext = extname(absPath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) {
      throw new BakeRunnerError(
        'BAKE_UNSUPPORTED_INPUT',
        `Unsupported bake input file extension "${ext || '(none)'}".`,
        'Pass a directory of PNG/JPEG/WebP frames or an .mp4, .mov, .mkv, or .webm video.',
      );
    }
    return { kind: 'video', absPath, frameFiles: [] };
  }

  throw new BakeRunnerError(
    'BAKE_UNSUPPORTED_INPUT',
    `Bake input must be a regular directory or video file: ${absPath}`,
    'Pass a directory of frames or a regular video file.',
  );
}

function defaultTimeoutMsForTool(tool: BakeToolKind): number {
  if (tool === 'ffmpeg') return DEFAULT_BAKE_FFMPEG_TIMEOUT_MS;
  if (tool === 'python') return DEFAULT_BAKE_PYTHON_TIMEOUT_MS;
  return DEFAULT_BAKE_BRUSH_TIMEOUT_MS;
}

/**
 * Default production subprocess executor using execFile/spawn with `{ shell: false }`.
 * Enforces per-subprocess timeout guards and cleanly terminates hung child processes.
 * When `watchOutputPath` is set (Brush `.ply`), polls `fs.stat` for progress ONLY and
 * resolves strictly after child `'close'` fires — eliminating Windows EBUSY partial-write races.
 */
async function defaultSubprocessExecutor(
  invocation: SubprocessInvocation,
  onProgress?: (msg: string) => void,
): Promise<SubprocessResult> {
  const effectiveTimeoutMs =
    invocation.timeoutMs !== undefined && invocation.timeoutMs > 0
      ? invocation.timeoutMs
      : defaultTimeoutMsForTool(invocation.tool);

  if (!invocation.watchOutputPath) {
    try {
      const { stdout, stderr } = await execFileAsync(
        invocation.executable,
        [...invocation.argv],
        {
          cwd: invocation.cwd,
          env: { ...invocation.env },
          shell: false,
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
          timeout: effectiveTimeoutMs,
          killSignal: 'SIGKILL',
        },
      );
      return { exitCode: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
    } catch (err) {
      const e = err as {
        code?: number | string;
        killed?: boolean;
        signal?: string | null;
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      const timedOut = Boolean(e.killed || e.signal === 'SIGKILL' || e.signal === 'SIGTERM');
      return {
        exitCode: timedOut ? 124 : typeof e.code === 'number' ? e.code : 1,
        stdout: String(e.stdout ?? ''),
        stderr: String(e.stderr ?? e.message ?? ''),
        ...(timedOut ? { timedOut: true } : {}),
      };
    }
  }

  return new Promise<SubprocessResult>((resolveProc) => {
    const child = spawn(invocation.executable, [...invocation.argv], {
      cwd: invocation.cwd,
      env: { ...invocation.env },
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let lastBytes = -1;
    let settled = false;
    let timedOut = false;
    let hardKillTimer: ReturnType<typeof setTimeout> | null = null;
    const watchPath = invocation.watchOutputPath!;

    const cleanupTimers = () => {
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      if (hardKillTimer) {
        clearTimeout(hardKillTimer);
        hardKillTimer = null;
      }
    };

    const finish = (result: SubprocessResult) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      resolveProc(result);
    };

    const pollTimer = setInterval(() => {
      try {
        if (!existsSync(watchPath)) return;
        const st = statSync(watchPath);
        if (st.isFile() && st.size !== lastBytes) {
          lastBytes = st.size;
          onProgress?.(
            `Brush output growing (${(st.size / (1024 * 1024)).toFixed(2)} MiB written; awaiting process close)...`,
          );
        }
      } catch {
        // Non-fatal progress stat failure while child is writing
      }
    }, 500);

    const timeoutTimer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      hardKillTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        finish({
          exitCode: 124,
          stdout,
          stderr: `${stderr}\nSubprocess "${invocation.tool}" timed out after ${Math.round(effectiveTimeoutMs / 1000)}s.`.trim(),
          timedOut: true,
        });
      }, 1500);
      hardKillTimer.unref();
    }, effectiveTimeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 65_536) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 65_536) stderr += chunk.toString('utf8');
    });

    child.once('error', (err) => {
      finish({
        exitCode: timedOut ? 124 : 1,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        ...(timedOut ? { timedOut: true } : {}),
      });
    });

    // Strictly resolve on 'close' (never before child finishes flushing & closing output handles)
    child.once('close', (code) => {
      finish({
        exitCode: timedOut ? 124 : typeof code === 'number' ? code : 1,
        stdout,
        stderr: timedOut
          ? `${stderr}\nSubprocess "${invocation.tool}" timed out after ${Math.round(effectiveTimeoutMs / 1000)}s.`.trim()
          : stderr,
        ...(timedOut ? { timedOut: true } : {}),
      });
    });
  });
}

export interface BakeDoctorToolStatus {
  readonly found: boolean;
  readonly path: string | null;
  readonly version: string | null;
  readonly required: boolean;
  readonly note?: string;
}

export interface BakeDoctorReport {
  readonly ready: boolean;
  readonly commercialLicense: typeof BAKE_LICENSE;
  readonly modelId: typeof BAKE_MAPANYTHING_MODEL_ID;
  readonly presets: Readonly<Record<BakePresetName, BakePresetSpec>>;
  readonly checks: {
    readonly python: BakeDoctorToolStatus;
    readonly mapAnythingApache: {
      readonly ready: boolean;
      readonly cudaAvailable: boolean | null;
      readonly note: string;
    };
    readonly brush: BakeDoctorToolStatus;
    readonly ffmpeg: BakeDoctorToolStatus;
  };
  readonly recommendations: readonly string[];
}

export interface BakeDoctorOptions {
  readonly pythonPath?: string;
  readonly brushPath?: string;
  readonly ffmpegPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly _testSubprocessRunner?: BakeSubprocessExecutor;
}

/** Checks local Apache-2.0 baking prerequisites (`python`, `mapanything`, `brush`, optional `ffmpeg`). */
export async function runBakeDoctor(opts?: BakeDoctorOptions): Promise<BakeDoctorReport> {
  const cleanEnv = buildSanitizedChildEnv(opts?.env ?? process.env);
  const runSub = opts?._testSubprocessRunner ?? defaultSubprocessExecutor;
  const recommendations: string[] = [];

  const safeResolve = (kind: BakeToolKind, override?: string): { path: string | null; error?: string } => {
    try {
      return { path: resolveAllowedBinary(kind, { overridePath: override, env: opts?.env }) };
    } catch (err) {
      return { path: null, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const pyRes = safeResolve('python', opts?.pythonPath);
  let pyVersion: string | null = null;
  let mapAnythingReady = false;
  let cudaAvailable: boolean | null = null;
  let mapAnythingNote = 'Python not found on PATH.';

  if (pyRes.path) {
    const ver = await runSub({
      tool: 'python',
      executable: pyRes.path,
      argv: ['--version'],
      cwd: process.cwd(),
      env: cleanEnv,
    });
    if (ver.exitCode === 0) {
      pyVersion = (ver.stdout || ver.stderr).trim().split(/\r?\n/)[0] ?? null;
    }

    const probe = await runSub({
      tool: 'python',
      executable: pyRes.path,
      argv: [
        '-c',
        'import json, importlib.util; has_ma = importlib.util.find_spec("mapanything") is not None; has_t = importlib.util.find_spec("torch") is not None; cuda = False\nif has_t:\n import torch; cuda = bool(torch.cuda.is_available())\nprint(json.dumps({"mapanything": has_ma, "cuda": cuda}))',
      ],
      cwd: process.cwd(),
      env: cleanEnv,
    });
    if (probe.exitCode === 0) {
      try {
        const parsed = JSON.parse(probe.stdout.trim()) as { mapanything?: boolean; cuda?: boolean };
        mapAnythingReady = Boolean(parsed.mapanything);
        cudaAvailable = typeof parsed.cuda === 'boolean' ? parsed.cuda : null;
        mapAnythingNote = mapAnythingReady
          ? `mapanything installed (CUDA: ${cudaAvailable ? 'yes' : 'no'}).`
          : 'Python found, but "mapanything" package is not installed in this environment.';
      } catch {
        mapAnythingNote = 'Could not parse mapanything availability probe output.';
      }
    } else {
      mapAnythingNote = 'Could not import mapanything in the detected Python environment.';
    }
  } else {
    recommendations.push(
      pyRes.error ?? 'Install Python 3.10+ with PyTorch + facebook/map-anything-apache (Apache-2.0).',
    );
  }
  if (pyRes.path && !mapAnythingReady) {
    recommendations.push(
      'Install MapAnything Apache-2.0 (`facebook/map-anything-apache`) in your Python environment or set CHARTER_BAKE_PYTHON.',
    );
  }

  const brushRes = safeResolve('brush', opts?.brushPath);
  let brushVersion: string | null = null;
  if (brushRes.path) {
    const ver = await runSub({
      tool: 'brush',
      executable: brushRes.path,
      argv: ['--version'],
      cwd: process.cwd(),
      env: cleanEnv,
    });
    if (ver.exitCode === 0) {
      brushVersion = (ver.stdout || ver.stderr).trim().split(/\r?\n/)[0] ?? 'detected';
    } else {
      brushVersion = 'detected';
    }
  } else {
    recommendations.push(
      brushRes.error ??
        'Install Brush v0.3+ (`brush` or `brush_app` on PATH, or set CHARTER_BAKE_BRUSH) for local Apache-2.0 3DGS optimization.',
    );
  }

  const ffmpegRes = safeResolve('ffmpeg', opts?.ffmpegPath);
  let ffmpegVersion: string | null = null;
  if (ffmpegRes.path) {
    const ver = await runSub({
      tool: 'ffmpeg',
      executable: ffmpegRes.path,
      argv: ['-version'],
      cwd: process.cwd(),
      env: cleanEnv,
    });
    if (ver.exitCode === 0) {
      ffmpegVersion = (ver.stdout || ver.stderr).trim().split(/\r?\n/)[0] ?? 'detected';
    }
  } else {
    recommendations.push(
      'Optional: install `ffmpeg` on PATH to bake directly from .mp4/.mov/.mkv/.webm videos (frames folders work without ffmpeg).',
    );
  }

  return {
    ready: Boolean(pyRes.path && mapAnythingReady && brushRes.path),
    commercialLicense: BAKE_LICENSE,
    modelId: BAKE_MAPANYTHING_MODEL_ID,
    presets: BAKE_PRESETS,
    checks: {
      python: {
        found: Boolean(pyRes.path),
        path: pyRes.path,
        version: pyVersion,
        required: true,
        ...(pyRes.error ? { note: pyRes.error } : {}),
      },
      mapAnythingApache: {
        ready: mapAnythingReady,
        cudaAvailable,
        note: mapAnythingNote,
      },
      brush: {
        found: Boolean(brushRes.path),
        path: brushRes.path,
        version: brushVersion,
        required: true,
        ...(brushRes.error ? { note: brushRes.error } : {}),
      },
      ffmpeg: {
        found: Boolean(ffmpegRes.path),
        path: ffmpegRes.path,
        version: ffmpegVersion,
        required: false,
        note: ffmpegRes.path
          ? 'Video input (.mp4/.mov/.mkv/.webm) enabled.'
          : 'Not found; video input unavailable (image frame folders still work).',
      },
    },
    recommendations,
  };
}

export interface BakeDryRunStep {
  readonly step: string;
  readonly tool: BakeToolKind | 'builtin';
  readonly executable: string | null;
  readonly argv: readonly string[];
}

export interface BakeRoomDryRunResult {
  readonly action: 'bake';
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
  readonly memoryEfficientInference: true;
  readonly forceCollapse: boolean;
  readonly plannedSteps: readonly BakeDryRunStep[];
}

export interface BakeRoomSuccessResult {
  readonly action: 'bake';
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
  readonly colmapHealth: ColmapHealthReport;
  readonly ingestReport: SplatIngestReport;
  readonly captureEnvelope: CaptureEnvelope;
  readonly walkGrid: WalkGridData;
  readonly splatRelativePath: string;
  readonly splatSha256: string;
  readonly splatByteLength: number;
  readonly gaussianCount?: number;
  readonly seedSubsample?: {
    readonly originalCount: number;
    readonly keptCount: number;
    readonly targetSeedCap: number;
    readonly subsampled: boolean;
  };
  readonly postBrushClamped?: boolean;
  readonly project: WalkWorldProject;
}

export type BakeRoomResult = BakeRoomDryRunResult | BakeRoomSuccessResult;

export interface BakeRoomOptions {
  readonly store: ProjectStore;
  readonly inputPath: string;
  readonly roomId: string;
  readonly projectId?: string;
  readonly preset?: BakePresetName;
  readonly maxSplats?: number;
  readonly timeoutMs?: number;
  readonly dryRun?: boolean;
  readonly forceCollapse?: boolean;
  readonly pythonPath?: string;
  readonly brushPath?: string;
  readonly ffmpegPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly onProgress?: (msg: string) => void;
  /** Internal test-only subprocess injector (never exposed via CLI flags or env). */
  readonly _testSubprocessRunner?: BakeSubprocessExecutor;
}

function buildFfmpegExtractArgv(videoAbsPath: string, outDir: string, fps: number): string[] {
  const safeFps = Math.max(0.25, Math.min(30, fps));
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    videoAbsPath,
    '-vf',
    `fps=${safeFps.toFixed(3)},scale=min(1280\\,iw):-2`,
    '-frames:v',
    String(BAKE_VIDEO_TARGET_FRAMES),
    join(outDir, 'frame_%04d.png'),
  ];
}

function buildMapAnythingArgv(framesDir: string, colmapWorkspaceDir: string): string[] {
  return [
    '-c',
    MAPANYTHING_APACHE_DRIVER_PY,
    '--apache',
    '--frames-dir',
    framesDir,
    '--output-dir',
    colmapWorkspaceDir,
    '--memory-efficient',
  ];
}

function normalizeBakeMaxSplats(raw: number | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!Number.isInteger(raw) || raw < BAKE_MIN_MAX_SPLATS || raw > BAKE_MAX_MAX_SPLATS) {
    throw new BakeRunnerError(
      'BAKE_INVALID_MAX_SPLATS',
      `Invalid --max-splats value "${String(raw)}". Expected integer in [${BAKE_MIN_MAX_SPLATS}, ${BAKE_MAX_MAX_SPLATS}].`,
      `Pass a positive integer between ${BAKE_MIN_MAX_SPLATS.toLocaleString()} and ${BAKE_MAX_MAX_SPLATS.toLocaleString()} (e.g. --max-splats 150000).`,
    );
  }
  return raw;
}

/**
 * Atomically subsamples COLMAP `sparse/0/points3D.bin` (or `.txt` fallback) down to `<= targetSeedCap`
 * before Brush starts, leaving ~40% MCMC split budget on Brush v0.3.0 builds predating brush#435.
 */
function subsampleColmapSeedPointsAtomic(
  sparseDir: string,
  targetSeedCap: number,
): { originalCount: number; keptCount: number; targetSeedCap: number; subsampled: boolean } | null {
  const binPath = join(sparseDir, 'points3D.bin');
  if (existsSync(binPath)) {
    const st = lstatSync(binPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new BakeRunnerError(
        'BAKE_SYMLINK_REJECTED',
        'COLMAP points3D.bin must be a regular file (not a symlink).',
        'Check MapAnything COLMAP export workspace permissions.',
      );
    }
    const raw = readFileSync(binPath);
    const res = subsampleColmapPoints3DBin(raw, targetSeedCap);
    if (res.subsampled) {
      const tmpPath = `${binPath}.tmp`;
      writeFileSync(tmpPath, res.buffer);
      renameSync(tmpPath, binPath);
    }
    return {
      originalCount: res.originalCount,
      keptCount: res.keptCount,
      targetSeedCap,
      subsampled: res.subsampled,
    };
  }

  const txtPath = join(sparseDir, 'points3D.txt');
  if (existsSync(txtPath)) {
    const st = lstatSync(txtPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new BakeRunnerError(
        'BAKE_SYMLINK_REJECTED',
        'COLMAP points3D.txt must be a regular file (not a symlink).',
        'Check MapAnything COLMAP export workspace permissions.',
      );
    }
    const raw = readFileSync(txtPath, 'utf8');
    const res = subsampleColmapPoints3DTxt(raw, targetSeedCap);
    if (res.subsampled) {
      const tmpPath = `${txtPath}.tmp`;
      writeFileSync(tmpPath, res.text, 'utf8');
      renameSync(tmpPath, txtPath);
    }
    return {
      originalCount: res.originalCount,
      keptCount: res.keptCount,
      targetSeedCap,
      subsampled: res.subsampled,
    };
  }

  return null;
}

export function buildBrushArgv(
  colmapWorkspaceDir: string,
  brushOutDir: string,
  preset: BakePresetSpec,
  maxSplats?: number,
): string[] {
  const argv = [
    colmapWorkspaceDir,
    '--total-steps',
    String(preset.steps),
    '--sh-degree',
    String(preset.shDegree),
    '--export-every',
    String(preset.steps),
    '--export-path',
    brushOutDir,
    '--export-name',
    'room.ply',
  ];
  if (maxSplats !== undefined) {
    argv.push('--max-splats', String(maxSplats));
  }
  return argv;
}

function parseFfmpegDurationSeconds(stderrText: string): number | null {
  const m = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderrText);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const total = h * 3600 + min * 60 + sec;
  return Number.isFinite(total) && total > 0 ? total : null;
}

function resolveTargetProject(store: ProjectStore, requestedProjectId?: string): WalkWorldProject {
  if (requestedProjectId) {
    const found = store.getProject(requestedProjectId);
    if (!found) {
      throw new BakeRunnerError(
        'BAKE_PROJECT_NOT_FOUND',
        `Project "${requestedProjectId}" not found in workspace.`,
        'Pass a valid --project <id> or --data-dir <dir>.',
      );
    }
    return found;
  }

  const summaries = store.listProjects();
  if (summaries.length === 1) {
    const only = store.getProject(summaries[0]!.id);
    if (only) return only;
  }
  const chapel = store.getProject('chapel-threshold');
  if (chapel) return chapel;

  throw new BakeRunnerError(
    'BAKE_PROJECT_NOT_FOUND',
    'Could not infer target project (multiple or zero projects found).',
    'Pass --project <project-id> explicitly.',
  );
}

function normalizeBakeTimeoutMs(raw: number | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!Number.isFinite(raw) || raw < 1000 || raw > 86_400_000) {
    throw new BakeRunnerError(
      'BAKE_INVALID_TIMEOUT',
      `Invalid bake subprocess timeout "${String(raw)}" ms. Expected between 1000 ms (1s) and 86400000 ms (24h).`,
      'Pass --timeout-s <seconds> between 1 and 86400 (e.g. --timeout-s 1800).',
    );
  }
  return Math.round(raw);
}

/**
 * Executes the end-to-end local Apache-2.0 room bake pipeline:
 * [optional ffmpeg 32-frame extract] -> MapAnything (--apache, memory_efficient_inference=True)
 * -> inspectColmap pose-health gate -> Brush (headless, --sh-degree 0, close-guarded)
 * -> streaming SH0 .spz v3 ingest -> captureEnvelope + WalkGrid -> atomic project save.
 */
export async function bakeRoomLocal(options: BakeRoomOptions): Promise<BakeRoomResult> {
  const preset = BAKE_PRESETS[options.preset ?? 'fast-5k'];
  const maxSplats = normalizeBakeMaxSplats(options.maxSplats);
  const timeoutMs = normalizeBakeTimeoutMs(options.timeoutMs);
  const seedCap = maxSplats !== undefined ? Math.max(1, Math.floor(maxSplats * BAKE_SEED_BUDGET_RATIO)) : undefined;
  const validated = validateBakeInput(options.inputPath);
  const project = resolveTargetProject(options.store, options.projectId);
  const targetRoom = project.rooms.find((r) => r.id === options.roomId);
  if (!targetRoom) {
    throw new BakeRunnerError(
      'BAKE_ROOM_NOT_FOUND',
      `Room "${options.roomId}" not found in project "${project.id}".`,
      `Available rooms: ${project.rooms.map((r) => r.id).join(', ')}.`,
    );
  }

  const cleanEnv = buildSanitizedChildEnv(options.env ?? process.env);
  const isDryRun = Boolean(options.dryRun);
  const forceCollapse = Boolean(options.forceCollapse);

  if (isDryRun) {
    const resolveBestEffort = (kind: BakeToolKind, override?: string): string | null => {
      if (override) return validateAllowedBinaryPath(kind, override);
      try {
        return resolveAllowedBinary(kind, { env: options.env });
      } catch {
        return null;
      }
    };
    const pyBin = resolveBestEffort('python', options.pythonPath);
    const brushBin = resolveBestEffort('brush', options.brushPath);
    const ffmpegBin = validated.kind === 'video' ? resolveBestEffort('ffmpeg', options.ffmpegPath) : null;

    const plannedWorkDir = '<tmp>/cw-bake-XXXXXX';
    const plannedFramesDir = join(plannedWorkDir, 'images');
    const plannedBrushOut = join(plannedWorkDir, 'brush-out');
    const plannedSteps: BakeDryRunStep[] = [];

    if (validated.kind === 'video') {
      plannedSteps.push({
        step: 'ffmpeg-extract-frames',
        tool: 'ffmpeg',
        executable: ffmpegBin,
        argv: buildFfmpegExtractArgv(validated.absPath, plannedFramesDir, 2),
      });
    }
    plannedSteps.push({
      step: 'map-anything-apache',
      tool: 'python',
      executable: pyBin,
      argv: buildMapAnythingArgv(plannedFramesDir, plannedWorkDir),
    });
    plannedSteps.push({
      step: 'inspect-colmap-health',
      tool: 'builtin',
      executable: null,
      argv: ['inspect', 'colmap', join(plannedWorkDir, 'sparse', '0')],
    });
    if (seedCap !== undefined) {
      plannedSteps.push({
        step: 'subsample-points3d-seeds',
        tool: 'builtin',
        executable: null,
        argv: ['subsample', join(plannedWorkDir, 'sparse', '0', 'points3D.bin'), `--max-seeds=${seedCap}`],
      });
    }
    plannedSteps.push({
      step: 'brush-3dgs-train',
      tool: 'brush',
      executable: brushBin,
      argv: buildBrushArgv(plannedWorkDir, plannedBrushOut, preset, maxSplats),
    });
    plannedSteps.push({
      step: 'ingest-spz-v3-and-walkgrid',
      tool: 'builtin',
      executable: null,
      argv: [
        'compact=spz',
        'axis=rdf-to-rub',
        ...(maxSplats !== undefined ? [`maxSplats=${maxSplats}`] : []),
        'walkgrid=captureEnvelope',
      ],
    });

    return {
      action: 'bake',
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
      memoryEfficientInference: true,
      forceCollapse,
      plannedSteps,
    };
  }

  // Live execution: resolve required binaries strictly through allowlist (unless fake test executor is injected)
  const useCustomExec = Boolean(options._testSubprocessRunner);
  const runSub: BakeSubprocessExecutor =
    options._testSubprocessRunner ?? ((inv) => defaultSubprocessExecutor(inv, options.onProgress));

  const pythonBin = useCustomExec
    ? options.pythonPath
      ? validateAllowedBinaryPath('python', options.pythonPath)
      : 'python'
    : resolveAllowedBinary('python', { overridePath: options.pythonPath, env: options.env });
  if (!pythonBin) {
    throw new BakeRunnerError(
      'BAKE_MISSING_PYTHON',
      'Python executable not found on PATH.',
      'Install Python 3.10+ with facebook/map-anything-apache or set CHARTER_BAKE_PYTHON, then run `charter-worlds doctor --bake`.',
    );
  }

  const brushBin = useCustomExec
    ? options.brushPath
      ? validateAllowedBinaryPath('brush', options.brushPath)
      : 'brush'
    : resolveAllowedBinary('brush', { overridePath: options.brushPath, env: options.env });
  if (!brushBin) {
    throw new BakeRunnerError(
      'BAKE_MISSING_BRUSH',
      'Brush executable (`brush` / `brush_app`) not found on PATH.',
      'Install Brush v0.3+ (Apache-2.0) on PATH or set CHARTER_BAKE_BRUSH, then run `charter-worlds doctor --bake`.',
    );
  }

  const ffmpegBin =
    validated.kind === 'video'
      ? useCustomExec
        ? options.ffmpegPath
          ? validateAllowedBinaryPath('ffmpeg', options.ffmpegPath)
          : 'ffmpeg'
        : resolveAllowedBinary('ffmpeg', { overridePath: options.ffmpegPath, env: options.env })
      : null;

  if (validated.kind === 'video' && !ffmpegBin) {
    throw new BakeRunnerError(
      'BAKE_MISSING_FFMPEG',
      'ffmpeg executable not found on PATH (required for video input).',
      'Install ffmpeg on PATH or extract 16-32 PNG/JPEG frames into a folder and pass the folder directly.',
    );
  }

  const workDir = mkdtempSync(join(tmpdir(), 'cw-bake-'));
  const framesDir = join(workDir, 'images');
  const brushOutDir = join(workDir, 'brush-out');
  mkdirSync(framesDir, { recursive: true });
  mkdirSync(brushOutDir, { recursive: true });

  try {
    let frameCount = 0;

    // 1. Stage frames (video via ffmpeg or regular image copies from framesDir)
    if (validated.kind === 'video') {
      options.onProgress?.(`Extracting up to ${BAKE_VIDEO_TARGET_FRAMES} evenly spaced frames via ffmpeg...`);
      const probe = await runSub({
        tool: 'ffmpeg',
        executable: ffmpegBin!,
        argv: ['-hide_banner', '-i', validated.absPath],
        cwd: workDir,
        env: cleanEnv,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
      if (probe.timedOut) {
        throw new BakeRunnerError(
          'BAKE_SUBPROCESS_TIMEOUT',
          `ffmpeg video probe timed out after ${Math.round((timeoutMs ?? DEFAULT_BAKE_FFMPEG_TIMEOUT_MS) / 1000)}s.`,
          'Increase --timeout-s or pass a directory of extracted PNG/JPEG frames.',
        );
      }
      const dur = parseFfmpegDurationSeconds(probe.stderr);
      const targetFps = dur ? BAKE_VIDEO_TARGET_FRAMES / dur : 2;
      const extRes = await runSub({
        tool: 'ffmpeg',
        executable: ffmpegBin!,
        argv: buildFfmpegExtractArgv(validated.absPath, framesDir, targetFps),
        cwd: workDir,
        env: cleanEnv,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
      if (extRes.timedOut) {
        throw new BakeRunnerError(
          'BAKE_SUBPROCESS_TIMEOUT',
          `ffmpeg frame extraction timed out after ${Math.round((timeoutMs ?? DEFAULT_BAKE_FFMPEG_TIMEOUT_MS) / 1000)}s.`,
          'Increase --timeout-s or extract 16-32 PNG/JPEG frames manually.',
        );
      }
      if (extRes.exitCode !== 0) {
        throw new BakeRunnerError(
          'BAKE_SUBPROCESS_FAILED',
          `ffmpeg frame extraction failed with exit code ${extRes.exitCode}.`,
          'Verify the video codec is supported by ffmpeg or pass a directory of PNG/JPEG frames.',
        );
      }
      const extracted = readdirSync(framesDir).filter((f) => IMAGE_EXTENSIONS.has(extname(f).toLowerCase()));
      frameCount = extracted.length;
      if (frameCount < 2) {
        throw new BakeRunnerError(
          'BAKE_INSUFFICIENT_FRAMES',
          `ffmpeg extracted only ${frameCount} frame(s) from ${basename(validated.absPath)}.`,
          'Use a longer walkthrough video or extract at least 16-32 frames manually.',
        );
      }
    } else {
      for (let i = 0; i < validated.frameFiles.length; i++) {
        const src = validated.frameFiles[i]!;
        const ext = extname(src).toLowerCase();
        copyFileSync(src, join(framesDir, `frame_${String(i).padStart(4, '0')}${ext}`));
      }
      frameCount = validated.frameFiles.length;
    }

    // 2. Run MapAnything Apache-2.0 (--apache, memory_efficient_inference=True)
    options.onProgress?.(`Running ${BAKE_MAPANYTHING_MODEL_ID} on ${frameCount} frames...`);
    const maRes = await runSub({
      tool: 'python',
      executable: pythonBin,
      argv: buildMapAnythingArgv(framesDir, workDir),
      cwd: workDir,
      env: cleanEnv,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    if (maRes.timedOut) {
      throw new BakeRunnerError(
        'BAKE_SUBPROCESS_TIMEOUT',
        `MapAnything Apache-2.0 timed out after ${Math.round((timeoutMs ?? DEFAULT_BAKE_PYTHON_TIMEOUT_MS) / 1000)}s.`,
        'Increase --timeout-s or reduce the number of input frames.',
      );
    }
    if (maRes.exitCode !== 0) {
      const detail = maRes.stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 320);
      throw new BakeRunnerError(
        'BAKE_SUBPROCESS_FAILED',
        `MapAnything Apache-2.0 failed with exit code ${maRes.exitCode}.${detail ? ` (${detail})` : ''}`,
        'Run `charter-worlds doctor --bake` to verify PyTorch, CUDA, and facebook/map-anything-apache.',
      );
    }

    // 3. Run pure-TS COLMAP pose-health gate between MapAnything and Brush
    options.onProgress?.('Running COLMAP pose-health gate...');
    const colmapHealth = inspectColmapDir(workDir, { storedFormat: 'spz' });
    if (colmapHealth.blocking && !forceCollapse) {
      const errSummary = colmapHealth.findings
        .filter((f) => f.severity === 'error')
        .map((f) => `${f.code}: ${f.message}`)
        .join('; ');
      throw new BakeRunnerError(
        'BAKE_COLMAP_COLLAPSE',
        `Aborted bake before Brush training due to pose collapse (${errSummary}).`,
        'Re-capture with denser view overlap, crop to a front-hemisphere arc, or pass --force-collapse to override.',
        colmapHealth,
      );
    }

    // 3B. Optional deterministic COLMAP seed subsampling (60% of --max-splats) before Brush starts
    let seedSubsample:
      | { originalCount: number; keptCount: number; targetSeedCap: number; subsampled: boolean }
      | undefined;
    if (seedCap !== undefined && colmapHealth.sparseDir) {
      const subRes = subsampleColmapSeedPointsAtomic(colmapHealth.sparseDir, seedCap);
      if (subRes) {
        seedSubsample = subRes;
        if (subRes.subsampled) {
          options.onProgress?.(
            `Subsampled COLMAP points3D seeds ${subRes.originalCount.toLocaleString()} -> ${subRes.keptCount.toLocaleString()} (60% of --max-splats ${maxSplats?.toLocaleString()})...`,
          );
        }
      }
    }

    // 4. Run Brush headless (omit --with-viewer, --sh-degree 0[, --max-splats N]) and wait strictly for child 'close'
    const brushPlyPath = join(brushOutDir, 'room.ply');
    options.onProgress?.(
      `Training 3DGS via Brush (${preset.name}: ${preset.steps} steps, SH0${maxSplats !== undefined ? `, max-splats ${maxSplats.toLocaleString()}` : ''})...`,
    );
    const brushRes = await runSub({
      tool: 'brush',
      executable: brushBin,
      argv: buildBrushArgv(workDir, brushOutDir, preset, maxSplats),
      cwd: workDir,
      env: cleanEnv,
      watchOutputPath: brushPlyPath,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    if (brushRes.timedOut) {
      throw new BakeRunnerError(
        'BAKE_SUBPROCESS_TIMEOUT',
        `Brush 3DGS training timed out after ${Math.round((timeoutMs ?? DEFAULT_BAKE_BRUSH_TIMEOUT_MS) / 1000)}s.`,
        'Increase --timeout-s or switch to --preset fast-5k.',
      );
    }
    if (brushRes.exitCode !== 0) {
      const detail = brushRes.stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 320);
      throw new BakeRunnerError(
        'BAKE_SUBPROCESS_FAILED',
        `Brush 3DGS training failed with exit code ${brushRes.exitCode}.${detail ? ` (${detail})` : ''}`,
        'Inspect GPU/Vulkan availability and run `charter-worlds doctor --bake`.',
      );
    }

    if (!existsSync(brushPlyPath)) {
      throw new BakeRunnerError(
        'BAKE_MISSING_OUTPUT_PLY',
        `Brush exited 0 but expected output file room.ply was not written.`,
        'Verify Brush version supports --export-path and --export-name.',
      );
    }
    const outStat = lstatSync(brushPlyPath);
    if (outStat.isSymbolicLink() || !outStat.isFile()) {
      throw new BakeRunnerError(
        'BAKE_SYMLINK_REJECTED',
        'Brush output room.ply must be a regular file (not a symlink).',
        'Check Brush export directory permissions.',
      );
    }

    // 5. Stream Brush .ply through PR 8A streaming SH0-compacting ingestor -> canonical RUB .spz v3 (with post-Brush safety clamp)
    options.onProgress?.('Compacting Brush .ply into canonical RUB .spz v3...');
    const ingested = await ingestSplatStream(createReadStream(brushPlyPath), {
      compactMode: 'spz',
      maxSplats,
      declaredContentLength: outStat.size,
      plyStreamMaxBytes: RAW_PLY_INGEST_MAX_BYTES,
    });
    const postBrushClamped =
      maxSplats !== undefined &&
      ingested.rawGaussianCount !== undefined &&
      ingested.finalGaussianCount !== undefined &&
      ingested.finalGaussianCount < ingested.rawGaussianCount;

    // 6. Compute WalkGrid (with oriented front-hemisphere frustum-fan when applicable) BEFORE atomic save
    options.onProgress?.('Extracting 10 cm 2.5D WalkGrid with captureEnvelope...');
    const decodedCloud = await decodeSplatBytes(ingested.buffer, 'spz');
    const extractedGrid = extractWalkGrid(decodedCloud, {
      transform: ingested.recommendedTransform,
      spawnPose: colmapHealth.captureEnvelope.camera0Pose,
      captureEnvelope: colmapHealth.captureEnvelope,
    });

    // 7. Save .spz + WalkGrid + captureEnvelope atomically in one project checkpoint
    const saved = await options.store.saveRoomSplat({
      projectId: project.id,
      roomId: targetRoom.id,
      buffer: ingested.buffer,
      formatHint: 'spz',
      generatorId: BAKE_GENERATOR_ID,
      license: BAKE_LICENSE,
      commercialUseAllowed: true,
      attribution: BAKE_ATTRIBUTION,
      spawnPose: colmapHealth.captureEnvelope.camera0Pose,
      transform: ingested.recommendedTransform,
      captureEnvelope: colmapHealth.captureEnvelope,
      walkGrid: extractedGrid.walkGrid,
    });
    const finalProject = saved.project;

    return {
      action: 'bake',
      dryRun: false,
      projectId: finalProject.id,
      roomId: targetRoom.id,
      inputKind: validated.kind,
      frameCount,
      preset,
      modelId: BAKE_MAPANYTHING_MODEL_ID,
      license: BAKE_LICENSE,
      commercialUseAllowed: true,
      colmapHealth,
      ingestReport: ingested.ingestReport,
      captureEnvelope: colmapHealth.captureEnvelope,
      walkGrid: extractedGrid.walkGrid,
      splatRelativePath: saved.splatRef.relativePath,
      splatSha256: saved.splatRef.sha256,
      splatByteLength: saved.splatRef.byteLength,
      gaussianCount: saved.splatRef.gaussianCount,
      ...(maxSplats !== undefined ? { maxSplats } : {}),
      ...(seedSubsample ? { seedSubsample } : {}),
      ...(maxSplats !== undefined ? { postBrushClamped } : {}),
      project: finalProject,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export interface LocalTownBakeItem {
  readonly roomId: string;
  readonly inputPath: string;
}

export interface LocalTownBakeOptions {
  readonly store: ProjectStore;
  readonly projectId?: string;
  readonly rooms: readonly LocalTownBakeItem[];
  readonly preset?: BakePresetName;
  readonly maxSplats?: number;
  readonly timeoutMs?: number;
  readonly dryRun?: boolean;
  readonly forceCollapse?: boolean;
  readonly pythonPath?: string;
  readonly brushPath?: string;
  readonly ffmpegPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly onProgress?: (msg: string) => void;
  readonly _testSubprocessRunner?: BakeSubprocessExecutor;
}

export interface LocalTownBakeRoomResult {
  readonly roomId: string;
  readonly inputPath: string;
  readonly ok: boolean;
  readonly splatRelativePath?: string;
  readonly gaussianCount?: number;
  readonly walkGridCells?: number;
  readonly errorCode?: string;
  readonly error?: string;
  readonly plannedSteps?: readonly BakeDryRunStep[];
}

export interface LocalTownBakeSummary {
  readonly action: 'bake-local-town';
  readonly dryRun: boolean;
  readonly projectId: string;
  readonly preset: BakePresetSpec;
  readonly maxSplats?: number;
  readonly timeoutMs?: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly rooms: readonly LocalTownBakeRoomResult[];
}

/**
 * Sequentially bakes multiple rooms on the local GPU workstation with per-room atomic
 * checkpointing (`ProjectStore.saveRoomSplat`) so a failure in one room never loses already-baked
 * rooms and callers receive deterministic per-room diagnostics + exit status.
 */
export async function bakeTownLocal(options: LocalTownBakeOptions): Promise<LocalTownBakeSummary> {
  const preset = BAKE_PRESETS[options.preset ?? 'fast-5k'];
  const maxSplats = normalizeBakeMaxSplats(options.maxSplats);
  const timeoutMs = normalizeBakeTimeoutMs(options.timeoutMs);
  const dryRun = Boolean(options.dryRun);
  const project = resolveTargetProject(options.store, options.projectId);

  if (options.rooms.length === 0) {
    throw new BakeRunnerError(
      'BAKE_INVALID_INPUT_NAME',
      'Local batch town bake requires at least one --batch <roomId>=<framesDir|video> entry.',
      'Example: charter-worlds bake --batch courtyard=./frames/courtyard --batch nave=./frames/nave',
    );
  }

  const results: LocalTownBakeRoomResult[] = [];
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < options.rooms.length; i++) {
    const item = options.rooms[i]!;
    options.onProgress?.(
      `[${i + 1}/${options.rooms.length}] Local ${dryRun ? 'dry-run' : 'bake'} room "${item.roomId}"...`,
    );
    try {
      const res = await bakeRoomLocal({
        store: options.store,
        projectId: project.id,
        roomId: item.roomId,
        inputPath: item.inputPath,
        preset: preset.name,
        maxSplats,
        timeoutMs,
        dryRun,
        forceCollapse: options.forceCollapse,
        pythonPath: options.pythonPath,
        brushPath: options.brushPath,
        ffmpegPath: options.ffmpegPath,
        env: options.env,
        onProgress: options.onProgress
          ? (msg) => options.onProgress?.(`[${item.roomId}] ${msg}`)
          : undefined,
        _testSubprocessRunner: options._testSubprocessRunner,
      });
      succeeded += 1;
      if (res.dryRun) {
        results.push({
          roomId: item.roomId,
          inputPath: res.inputPath,
          ok: true,
          plannedSteps: res.plannedSteps,
        });
      } else {
        results.push({
          roomId: item.roomId,
          inputPath: item.inputPath,
          ok: true,
          splatRelativePath: res.splatRelativePath,
          gaussianCount: res.gaussianCount,
          walkGridCells: res.walkGrid.reachableCellCount,
        });
      }
    } catch (err) {
      failed += 1;
      const errorCode =
        err instanceof BakeRunnerError
          ? err.code
          : err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : 'BAKE_ROOM_FAILED';
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        roomId: item.roomId,
        inputPath: item.inputPath,
        ok: false,
        errorCode,
        error: message,
      });
    }
  }

  return {
    action: 'bake-local-town',
    dryRun,
    projectId: project.id,
    preset,
    ...(maxSplats !== undefined ? { maxSplats } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    succeeded,
    failed,
    rooms: results,
  };
}
