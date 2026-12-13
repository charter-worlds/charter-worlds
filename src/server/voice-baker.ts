// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/voice-baker.ts
// CLI-ONLY offline Kokoro / loopback-HTTP / synthetic -18 LUFS voice stem baker (`charter-worlds bake-voices`).
// HARD ISOLATION: Imported EXCLUSIVELY by src/server/cli.ts (and tests) — NEVER by studio-server.ts or dist/player/!

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';
import type { RpgVoiceStem } from '../shared/living-schema.js';
import {
  SPDX_ASSET_LICENSES,
  isLicenseCommerciallyPermissive,
  slugifyId,
  type SpdxAssetLicense,
  type WalkWorldProject,
} from '../shared/schema.js';
import {
  VOICE_STEM_MAX_BYTES,
  VOICE_TARGET_LUFS,
  VOICE_TRUE_PEAK_DBFS,
  computeVoiceStemContentKey,
  stripVoiceMarkupForCaption,
} from '../shared/voice-text.js';
import type { ProjectStore } from './project-store.js';
import { buildSafeSubprocessEnv } from './sidecar-bridge.js';
import {
  VoiceAudioError,
  concatMonoWavBuffers,
  inspectVoiceAudioBytes,
  parsePcmWav,
  resampleMonoWav,
  synthesizeDeterministicSpeechWav,
} from './voice-audio.js';

export type VoiceBakeBackend = 'python' | 'http' | 'synthetic';
export type VoiceBakeFormat = 'auto' | 'mp3' | 'wav';

export type VoiceBakeErrorCode =
  | 'VOICE_SOUNDBOARD_NOT_INSTALLED'
  | 'PROJECT_NOT_FOUND'
  | 'NO_RPG_DIALOGUES'
  | 'INVALID_VOICE_BACKEND'
  | 'INVALID_VOICE_URL'
  | 'INVALID_VOICE_LICENSE'
  | 'INVALID_VOICE_SPEED'
  | 'INVALID_VOICE_ID'
  | 'VOICE_TOOL_NOT_FOUND'
  | 'VOICE_HTTP_REDIRECT_BLOCKED'
  | 'VOICE_BACKEND_FAILED'
  | 'VOICE_STEM_TOO_LARGE';

export class VoiceBakeError extends Error {
  readonly code: VoiceBakeErrorCode;
  readonly hint: string;
  constructor(code: VoiceBakeErrorCode, message: string, hint: string, cause?: unknown) {
    super(message, cause ? { cause } : undefined);
    this.name = 'VoiceBakeError';
    this.code = code;
    this.hint = hint;
  }
}

/**
 * Structural subset of optional peer `@mcptoolshop/voice-soundboard-core@^1.2.0`.
 * Kept internal (non-exported) so `dist/**\/*.d.ts` never references the optional peer package.
 */
interface SoundboardCoreApi {
  readonly DEFAULT_VOICE: string;
  readonly APPROVED_VOICE_IDS: ReadonlySet<string>;
  isApprovedVoice(id: string): boolean;
  parseSsmlLite(input: string): {
    readonly plainText: string;
    readonly wasSSML: boolean;
  };
  hasEmotionTags(text: string): boolean;
  parseEmotionSpans(text: string): {
    readonly spans: ReadonlyArray<{
      readonly emotion: string;
      readonly text: string;
      readonly voiceId: string;
      readonly speed: number;
    }>;
  };
  chunkText(
    text: string,
    options?: { maxChunkChars?: number; minChunkChars?: number },
  ): {
    readonly chunks: readonly string[];
  };
  measureWavLoudness(wav: Buffer): {
    readonly integratedLufs: number;
    readonly peakDbfs: number;
    readonly sampleRate: number;
    readonly channels: number;
    readonly sampleCount: number;
  } | null;
  normalizeWavToLufs(
    wav: Buffer,
    options?: { targetLufs?: number; maxPeakDbfs?: number; maxBoostDb?: number },
  ): Buffer;
}

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', '::1', 'localhost']);
const ALLOWED_TOOL_BASENAMES = {
  python: ['python', 'python3', 'python.exe'],
  ffmpeg: ['ffmpeg', 'ffmpeg.exe'],
} as const;
const ALLOWED_REALPATH_BASENAME_RE = {
  python: /^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i,
  ffmpeg: /^ffmpeg(?:\.exe)?$/i,
} as const;

const MAX_BACKEND_AUDIO_BYTES = 16 * 1024 * 1024; // 16 MiB raw synthesis ceiling before normalize/transcode
const VOICE_SYNTH_TIMEOUT_MS = 60_000;
const CHUNK_SILENCE_GAP_MS = 150;
const WAV_FALLBACK_SAMPLE_RATE = 16_000;
const MP3_TARGET_BITRATE_K = '80k';
const MP3_TARGET_SAMPLE_RATE = '24000';

/** Static constant Python Kokoro TTS driver reading strictly JSON on stdin and emitting WAV on stdout. */
export const KOKORO_STDIN_DRIVER_PY = [
  'import io, json, sys, wave',
  'import numpy as np',
  'payload = json.loads(sys.stdin.read())',
  'text = str(payload.get("text", "")).strip()',
  'voice_id = str(payload.get("voice_id", "bm_george")).strip() or "bm_george"',
  'speed = float(payload.get("speed", 1.0))',
  'if not text:',
  '    raise SystemExit("Empty synthesis text")',
  'prefix = voice_id[:1].lower()',
  'lang_map = {"a": "a", "b": "b", "j": "j", "z": "z", "e": "e", "f": "f", "h": "h", "i": "i", "p": "p"}',
  'lang_code = lang_map.get(prefix, "a")',
  'from kokoro import KPipeline',
  'pipe = KPipeline(lang_code=lang_code)',
  'chunks = []',
  'for _, _, audio in pipe(text, voice=voice_id, speed=speed):',
  '    chunks.append(np.asarray(audio, dtype=np.float32))',
  'if not chunks:',
  '    raise SystemExit("Kokoro pipeline returned zero audio samples")',
  'pcm_f32 = np.concatenate(chunks)',
  'pcm_i16 = np.clip(pcm_f32, -1.0, 1.0)',
  'pcm_i16 = (pcm_i16 * 32767.0).astype("<i2")',
  'buf = io.BytesIO()',
  'with wave.open(buf, "wb") as wf:',
  '    wf.setnchannels(1)',
  '    wf.setsampwidth(2)',
  '    wf.setframerate(24000)',
  '    wf.writeframes(pcm_i16.tobytes())',
  'sys.stdout.buffer.write(buf.getvalue())',
].join('\n');

export interface VoicePythonRunRequest {
  readonly pythonPath: string;
  readonly argv: readonly string[];
  readonly stdinJson: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
}

export interface BakeProjectVoicesOptions {
  readonly backend?: VoiceBakeBackend;
  readonly url?: string;
  readonly voiceId?: string;
  readonly speed?: number;
  readonly voiceLicense?: string;
  readonly format?: VoiceBakeFormat;
  readonly force?: boolean;
  readonly dryRun?: boolean;
  /** Optional dependency-injection hooks for hermetic testing (never exposed over HTTP). */
  readonly soundboardLoader?: () => Promise<unknown>;
  readonly ffmpegPath?: string | null;
  readonly pythonPath?: string | null;
  readonly fetchImpl?: typeof fetch;
  readonly pythonRunner?: (req: VoicePythonRunRequest) => Promise<Buffer>;
}

export interface BakedVoiceStemSummary {
  readonly stemId: string;
  readonly dialogueId: string;
  readonly nodeId: string;
  readonly voiceId: string;
  readonly speed: number;
  readonly status: 'cached' | 'baked' | 'planned';
  readonly relativePath?: string;
  readonly mimeType?: 'audio/mpeg' | 'audio/wav';
  readonly byteLength?: number;
  readonly integratedLufs?: number;
  readonly peakDbfs?: number;
  readonly contentKeySha256: string;
  readonly captionText: string;
  readonly license: SpdxAssetLicense;
  readonly commercialUseAllowed: boolean;
}

export interface BakeProjectVoicesResult {
  readonly projectId: string;
  readonly backend: VoiceBakeBackend;
  readonly format: 'mp3' | 'wav';
  readonly dryRun: boolean;
  readonly totalNodes: number;
  readonly bakedCount: number;
  readonly cachedCount: number;
  readonly plannedCount: number;
  readonly stems: BakedVoiceStemSummary[];
  readonly project?: WalkWorldProject;
}

function isSoundboardCoreApi(mod: unknown): mod is SoundboardCoreApi {
  if (!mod || typeof mod !== 'object') return false;
  const m = mod as Record<string, unknown>;
  return (
    typeof m.DEFAULT_VOICE === 'string' &&
    typeof m.isApprovedVoice === 'function' &&
    typeof m.parseSsmlLite === 'function' &&
    typeof m.parseEmotionSpans === 'function' &&
    typeof m.chunkText === 'function' &&
    typeof m.measureWavLoudness === 'function' &&
    typeof m.normalizeWavToLufs === 'function'
  );
}

/**
 * Dynamically loads optional peer `@mcptoolshop/voice-soundboard-core@^1.2.0`.
 * Fails with actionable `VOICE_SOUNDBOARD_NOT_INSTALLED` when absent.
 */
async function loadVoiceSoundboardCore(
  customLoader?: () => Promise<unknown>,
): Promise<SoundboardCoreApi> {
  const pkgSpec = '@mcptoolshop/voice-soundboard-core';
  try {
    const loaded = customLoader ? await customLoader() : await import(pkgSpec);
    if (!isSoundboardCoreApi(loaded)) {
      throw new VoiceBakeError(
        'VOICE_SOUNDBOARD_NOT_INSTALLED',
        `Loaded "${pkgSpec}" is missing required -18 LUFS / chunking exports (need ^1.2.0).`,
        'Install or upgrade the optional peer: npm install @mcptoolshop/voice-soundboard-core@^1.2.0',
      );
    }
    return loaded;
  } catch (err) {
    if (err instanceof VoiceBakeError) throw err;
    throw new VoiceBakeError(
      'VOICE_SOUNDBOARD_NOT_INSTALLED',
      `Optional peer "${pkgSpec}" is not installed.`,
      'Install it to run offline voice baking: npm install @mcptoolshop/voice-soundboard-core@^1.2.0',
      err,
    );
  }
}

/** Strictly validates loopback-only HTTP voice endpoint URLs (prevents SSRF & credential leaks). */
export function validateLoopbackVoiceUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new VoiceBakeError(
      'INVALID_VOICE_URL',
      '--backend http requires --url http://127.0.0.1:<port>/...',
      'Pass a loopback HTTP endpoint, e.g. --url http://127.0.0.1:8880/v1/audio/speech',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new VoiceBakeError(
      'INVALID_VOICE_URL',
      `Malformed --url value: "${rawUrl}"`,
      'Pass a valid loopback HTTP URL such as http://127.0.0.1:8880/v1/audio/speech',
      err,
    );
  }
  if (parsed.protocol !== 'http:') {
    throw new VoiceBakeError(
      'INVALID_VOICE_URL',
      `Disallowed URL scheme "${parsed.protocol}" for --backend http (strictly http: loopback only).`,
      'Use http://127.0.0.1:<port>/..., http://localhost:<port>/..., or http://[::1]:<port>/...',
    );
  }
  if (parsed.username || parsed.password) {
    throw new VoiceBakeError(
      'INVALID_VOICE_URL',
      'Credentials embedded in --url are rejected for security.',
      'Remove user:pass@ from the loopback URL.',
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    throw new VoiceBakeError(
      'INVALID_VOICE_URL',
      `Non-loopback host "${parsed.hostname}" rejected by SSRF guard.`,
      'Only 127.0.0.1, [::1], and localhost are permitted for --backend http.',
    );
  }
  return parsed;
}

/** Resolves an allowlisted executable (`python` or `ffmpeg`) from PATH with realpath verification. */
export function resolveAllowlistedVoiceTool(
  kind: 'python' | 'ffmpeg',
  overridePath?: string | null,
): string | null {
  if (overridePath === null) return null;
  const re = ALLOWED_REALPATH_BASENAME_RE[kind];
  if (overridePath !== undefined) {
    const abs = resolve(overridePath);
    if (!existsSync(abs)) return null;
    try {
      const real = realpathSync(abs);
      return re.test(basename(real)) ? real : null;
    } catch {
      return null;
    }
  }

  const pathEnv = process.env.PATH ?? process.env.Path ?? '';
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const candidateName of ALLOWED_TOOL_BASENAMES[kind]) {
      const full = join(dir, candidateName);
      if (!existsSync(full)) continue;
      try {
        const real = realpathSync(full);
        if (re.test(basename(real))) return real;
      } catch {
        // skip unreadable candidate
      }
    }
  }
  return null;
}

/** Builds a clean child-process environment for voice subprocesses (strips secrets + sets PYTHONNOUSERSITE=1). */
export function buildVoiceSubprocessEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const safe = buildSafeSubprocessEnv(baseEnv);
  return {
    ...safe,
    PYTHONNOUSERSITE: '1',
  };
}

function runSpawnBuffered(params: {
  executable: string;
  argv: readonly string[];
  stdinData: Buffer | string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxStdoutBytes: number;
  label: string;
}): Promise<Buffer> {
  return new Promise((resolveOut, rejectOut) => {
    const child = spawn(params.executable, [...params.argv], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: params.env,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutLen = 0;
    let settled = false;

    const finishErr = (err: VoiceBakeError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      rejectOut(err);
    };

    const timer = setTimeout(() => {
      finishErr(
        new VoiceBakeError(
          'VOICE_BACKEND_FAILED',
          `${params.label} timed out after ${params.timeoutMs} ms.`,
          'Ensure the local voice engine is responsive or split long dialogue lines.',
        ),
      );
    }, params.timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutLen += chunk.byteLength;
      if (stdoutLen > params.maxStdoutBytes) {
        finishErr(
          new VoiceBakeError(
            'VOICE_BACKEND_FAILED',
            `${params.label} exceeded ${params.maxStdoutBytes}-byte output cap.`,
            'Shorten the dialogue line or check backend audio settings.',
          ),
        );
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 32) stderrChunks.push(chunk);
    });

    child.once('error', (err) => {
      finishErr(
        new VoiceBakeError(
          'VOICE_BACKEND_FAILED',
          `Failed to launch ${params.label}: ${err.message}`,
          'Verify the tool is installed and executable.',
          err,
        ),
      );
    });

    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim().slice(0, 600);
        rejectOut(
          new VoiceBakeError(
            'VOICE_BACKEND_FAILED',
            `${params.label} exited with code ${String(code)}${stderrText ? `: ${stderrText}` : ''}`,
            'Verify Kokoro / ffmpeg dependencies are installed locally.',
          ),
        );
        return;
      }
      resolveOut(Buffer.concat(stdoutChunks));
    });

    child.stdin.on('error', () => {
      // handled by close/error
    });
    child.stdin.end(params.stdinData);
  });
}

async function transcodeWavToMp3ViaFfmpeg(
  ffmpegPath: string,
  wavBuffer: Buffer,
): Promise<Buffer> {
  return runSpawnBuffered({
    executable: ffmpegPath,
    argv: [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-ac',
      '1',
      '-ar',
      MP3_TARGET_SAMPLE_RATE,
      '-b:a',
      MP3_TARGET_BITRATE_K,
      '-f',
      'mp3',
      'pipe:1',
    ],
    stdinData: wavBuffer,
    env: buildVoiceSubprocessEnv(),
    timeoutMs: 30_000,
    maxStdoutBytes: VOICE_STEM_MAX_BYTES * 4,
    label: 'ffmpeg MP3 transcode',
  });
}

async function synthesizeViaLoopbackHttp(params: {
  endpoint: URL;
  text: string;
  voiceId: string;
  speed: number;
  fetchImpl: typeof fetch;
}): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VOICE_SYNTH_TIMEOUT_MS);
  try {
    const res = await params.fetchImpl(params.endpoint.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'audio/wav, application/json',
      },
      body: JSON.stringify({
        input: params.text,
        voice: params.voiceId,
        speed: params.speed,
        response_format: 'wav',
      }),
      redirect: 'error',
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      throw new VoiceBakeError(
        'VOICE_HTTP_REDIRECT_BLOCKED',
        `Loopback TTS endpoint attempted an HTTP ${res.status} redirect (blocked for SSRF safety).`,
        'Point --url directly at the final loopback endpoint without redirects.',
      );
    }
    if (!res.ok) {
      const bodyPreview = (await res.text().catch(() => '')).slice(0, 300);
      throw new VoiceBakeError(
        'VOICE_BACKEND_FAILED',
        `Loopback TTS endpoint returned HTTP ${res.status}${bodyPreview ? `: ${bodyPreview}` : ''}`,
        'Check your local TTS server logs and voice ID.',
      );
    }

    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    let wavBuf: Buffer;
    if (ct.includes('application/json')) {
      const json = (await res.json()) as { audio_base64?: string; wav_base64?: string };
      const b64 = json.audio_base64 ?? json.wav_base64;
      if (typeof b64 !== 'string' || !b64) {
        throw new VoiceBakeError(
          'VOICE_BACKEND_FAILED',
          'Loopback TTS JSON response missing audio_base64 / wav_base64 field.',
          'Return raw audio/wav bytes or JSON { "audio_base64": "..." }.',
        );
      }
      wavBuf = Buffer.from(b64, 'base64');
    } else {
      const arr = await res.arrayBuffer();
      wavBuf = Buffer.from(arr);
    }

    if (wavBuf.byteLength > MAX_BACKEND_AUDIO_BYTES) {
      throw new VoiceBakeError(
        'VOICE_BACKEND_FAILED',
        `Loopback TTS response (${wavBuf.byteLength} bytes) exceeded ${MAX_BACKEND_AUDIO_BYTES}-byte cap.`,
        'Shorten the dialogue text.',
      );
    }
    if (!parsePcmWav(wavBuf)) {
      throw new VoiceBakeError(
        'VOICE_BACKEND_FAILED',
        'Loopback TTS endpoint did not return valid PCM RIFF/WAVE audio.',
        'Ensure your loopback TTS endpoint emits 16/32-bit PCM WAV.',
      );
    }
    return wavBuf;
  } catch (err) {
    if (err instanceof VoiceBakeError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const causeMsg =
      err instanceof Error && err.cause instanceof Error ? err.cause.message : '';
    if (/redirect/i.test(msg) || /redirect/i.test(causeMsg)) {
      throw new VoiceBakeError(
        'VOICE_HTTP_REDIRECT_BLOCKED',
        `Loopback TTS HTTP redirect blocked: ${msg}`,
        'Point --url directly at the final loopback endpoint without 3xx redirects.',
        err,
      );
    }
    throw new VoiceBakeError(
      'VOICE_BACKEND_FAILED',
      `Loopback HTTP voice synthesis failed: ${msg}`,
      'Confirm your local loopback TTS service is running at --url.',
      err,
    );
  } finally {
    clearTimeout(timer);
  }
}

function resolveLicenseForBake(
  backend: VoiceBakeBackend,
  explicitLicense?: string,
): { license: SpdxAssetLicense; commercialUseAllowed: boolean } {
  if (explicitLicense !== undefined && explicitLicense.trim() !== '') {
    const clean = explicitLicense.trim();
    const match = (SPDX_ASSET_LICENSES as readonly string[]).find((l) => l === clean);
    if (!match) {
      throw new VoiceBakeError(
        'INVALID_VOICE_LICENSE',
        `Unsupported --voice-license "${explicitLicense}".`,
        `Allowed SPDX values: ${SPDX_ASSET_LICENSES.join(', ')}`,
      );
    }
    const spdx = match as SpdxAssetLicense;
    return {
      license: spdx,
      commercialUseAllowed: isLicenseCommerciallyPermissive(spdx),
    };
  }
  if (backend === 'http') {
    // Conservative SPDX default on custom HTTP endpoints until author explicitly declares --voice-license
    return { license: 'NOASSERTION', commercialUseAllowed: false };
  }
  // Built-in Kokoro v1.0/v1.1 and deterministic synthetic PCM are Apache-2.0
  return { license: 'Apache-2.0', commercialUseAllowed: true };
}

function resolveNodeRawText(nodeText: string | Array<{ text: string }>): string {
  if (typeof nodeText === 'string') return nodeText.trim();
  return nodeText
    .map((b) => b.text.trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

function buildVoiceSynthesisSegments(
  core: SoundboardCoreApi,
  rawText: string,
  baseVoiceId: string,
  baseSpeed: number,
  explicitVoiceOverride: boolean,
): Array<{ text: string; voiceId: string; speed: number }> {
  const ssmlPlan = core.parseSsmlLite(rawText);
  const textAfterSsml = ssmlPlan.wasSSML ? ssmlPlan.plainText : rawText;

  const rawSpans: Array<{ text: string; voiceId: string; speed: number }> = [];
  if (core.hasEmotionTags(textAfterSsml)) {
    const parsed = core.parseEmotionSpans(textAfterSsml);
    for (const span of parsed.spans) {
      const cleaned = stripVoiceMarkupForCaption(span.text);
      if (!cleaned) continue;
      const spanVoice =
        explicitVoiceOverride || span.emotion === 'neutral' ? baseVoiceId : span.voiceId;
      const spanSpeed = Math.max(0.5, Math.min(2.0, baseSpeed * span.speed));
      rawSpans.push({ text: cleaned, voiceId: spanVoice, speed: spanSpeed });
    }
  } else {
    const cleaned = stripVoiceMarkupForCaption(textAfterSsml);
    if (cleaned) {
      rawSpans.push({ text: cleaned, voiceId: baseVoiceId, speed: baseSpeed });
    }
  }

  const chunked: Array<{ text: string; voiceId: string; speed: number }> = [];
  for (const span of rawSpans) {
    const { chunks } = core.chunkText(span.text, { maxChunkChars: 350, minChunkChars: 12 });
    for (const c of chunks) {
      const t = c.trim();
      if (t) chunked.push({ text: t, voiceId: span.voiceId, speed: span.speed });
    }
  }
  return chunked;
}

/**
 * Offline CLI voice baker for Charter Worlds RPG dialogues.
 * Dynamically loads the optional voice soundboard core peer, strips emotion/SSML markup
 * for WCAG captions, runs content-addressed incremental cache checks, stitches multi-chunk PCM
 * with 150 ms silence BEFORE ITU-R BS.1770-4 `-18.0 LUFS` (`-1.0 dBTP`) normalization, transcodes
 * via allowlisted `ffmpeg` (80 kbps mono `.mp3`) or falls back to `16 kHz` mono PCM `.wav`
 * (`<= 512 KiB`), and binds `voiceCueId` + SPDX provenance into `project.charter.json`.
 */
export async function bakeProjectVoices(
  store: ProjectStore,
  projectId: string,
  options: BakeProjectVoicesOptions = {},
): Promise<BakeProjectVoicesResult> {
  const backend: VoiceBakeBackend = options.backend ?? 'python';
  if (backend !== 'python' && backend !== 'http' && backend !== 'synthetic') {
    throw new VoiceBakeError(
      'INVALID_VOICE_BACKEND',
      `Unsupported voice backend "${String(backend)}".`,
      'Use --backend python, --backend http, or --backend synthetic.',
    );
  }

  const speed = options.speed ?? 1.0;
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
    throw new VoiceBakeError(
      'INVALID_VOICE_SPEED',
      `Voice speed ${String(speed)} is out of range (0.5..2.0).`,
      'Pass --speed between 0.5 and 2.0 (default: 1.0).',
    );
  }

  const licenseInfo = resolveLicenseForBake(backend, options.voiceLicense);
  const endpoint = backend === 'http' ? validateLoopbackVoiceUrl(options.url ?? '') : null;

  // Always load optional peer `@mcptoolshop/voice-soundboard-core` first so missing peer fails clearly
  const core = await loadVoiceSoundboardCore(options.soundboardLoader);

  const project = store.getProject(projectId);
  if (!project) {
    throw new VoiceBakeError(
      'PROJECT_NOT_FOUND',
      `Project "${projectId}" not found.`,
      'Check the project ID or --data-dir path.',
    );
  }

  const dialogues = project.rpg?.dialogues ?? [];
  if (!project.rpg || dialogues.length === 0) {
    throw new VoiceBakeError(
      'NO_RPG_DIALOGUES',
      `Project "${projectId}" has no RPG dialogue nodes to bake.`,
      'Author at least one dialogue under project.rpg.dialogues before running bake-voices.',
    );
  }

  const requestedVoice = options.voiceId?.trim();
  if (requestedVoice && backend !== 'http' && !core.isApprovedVoice(requestedVoice)) {
    throw new VoiceBakeError(
      'INVALID_VOICE_ID',
      `Voice ID "${requestedVoice}" is not in the approved Kokoro roster.`,
      `Try the default voice "${core.DEFAULT_VOICE}" or another approved Kokoro voice ID.`,
    );
  }

  const formatOpt: VoiceBakeFormat = options.format ?? 'auto';
  const resolvedFfmpeg =
    formatOpt === 'wav' ? null : resolveAllowlistedVoiceTool('ffmpeg', options.ffmpegPath);
  if (formatOpt === 'mp3' && !resolvedFfmpeg) {
    throw new VoiceBakeError(
      'VOICE_TOOL_NOT_FOUND',
      'Requested --format mp3 but allowlisted ffmpeg executable was not found on PATH.',
      'Install ffmpeg or omit --format mp3 to use the 16 kHz mono WAV fallback.',
    );
  }
  const targetExt: 'mp3' | 'wav' = resolvedFfmpeg ? 'mp3' : 'wav';

  let resolvedPython: string | null = null;
  if (backend === 'python' && !options.dryRun && !options.pythonRunner) {
    resolvedPython = resolveAllowlistedVoiceTool('python', options.pythonPath);
    if (!resolvedPython) {
      throw new VoiceBakeError(
        'VOICE_TOOL_NOT_FOUND',
        'Allowlisted python/python3 executable not found on PATH for --backend python.',
        'Install Python + kokoro, use --backend http with a local TTS server, or --backend synthetic for offline testing.',
      );
    }
  }

  const existingById = new Map<string, RpgVoiceStem>(
    (project.rpg.voiceStems ?? []).map((s) => [s.id, s]),
  );

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const summaries: BakedVoiceStemSummary[] = [];
  let bakedCount = 0;
  let cachedCount = 0;
  let plannedCount = 0;
  let latestProject: WalkWorldProject = project;

  for (const dlg of dialogues) {
    const sortedNodeIds = Object.keys(dlg.nodes).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const nodeId of sortedNodeIds) {
      const node = dlg.nodes[nodeId]!;
      const rawText = resolveNodeRawText(node.text);
      if (!rawText) continue;

      const stemId = (node.voiceCueId?.trim() || `${slugifyId(dlg.id, 'dlg')}-${slugifyId(nodeId, 'node')}`).slice(
        0,
        80,
      );
      const existing = existingById.get(stemId);
      const authoredNodeVoice = node.voiceId?.trim();
      const validAuthoredVoice =
        authoredNodeVoice && (backend === 'http' || core.isApprovedVoice(authoredNodeVoice))
          ? authoredNodeVoice
          : undefined;
      const voiceId = requestedVoice || existing?.voiceId || validAuthoredVoice || core.DEFAULT_VOICE;
      const captionText = stripVoiceMarkupForCaption(rawText) || stemId;
      const contentKeySha256 = computeVoiceStemContentKey({
        v: 1,
        rawText,
        voiceId,
        speed,
        lufs: VOICE_TARGET_LUFS,
        ext: targetExt,
      });

      // Content-addressed incremental cache verification
      let isCacheHit = false;
      if (
        !options.force &&
        existing &&
        existing.contentKeySha256 === contentKeySha256 &&
        existing.voiceId === voiceId &&
        Math.abs(existing.speed - speed) < 1e-6 &&
        existing.relativePath.endsWith(`.${targetExt}`) &&
        existing.provenance?.license === licenseInfo.license &&
        existing.provenance?.commercialUseAllowed === licenseInfo.commercialUseAllowed
      ) {
        const diskName = existing.relativePath.replace(/^voices\//, '');
        const diskBuf = store.readVoiceBuffer(project.id, diskName);
        if (diskBuf && diskBuf.byteLength === existing.byteLength) {
          const diskSha = createHash('sha256').update(diskBuf).digest('hex');
          if (diskSha === existing.sha256) {
            isCacheHit = true;
          }
        }
      }

      if (isCacheHit && existing) {
        cachedCount += 1;
        summaries.push({
          stemId,
          dialogueId: dlg.id,
          nodeId,
          voiceId,
          speed,
          status: 'cached',
          relativePath: existing.relativePath,
          mimeType: existing.mimeType,
          byteLength: existing.byteLength,
          contentKeySha256,
          captionText: existing.captionText,
          license: existing.provenance?.license ?? licenseInfo.license,
          commercialUseAllowed:
            existing.provenance?.commercialUseAllowed ?? licenseInfo.commercialUseAllowed,
        });
        continue;
      }

      if (options.dryRun) {
        plannedCount += 1;
        summaries.push({
          stemId,
          dialogueId: dlg.id,
          nodeId,
          voiceId,
          speed,
          status: 'planned',
          contentKeySha256,
          captionText,
          license: licenseInfo.license,
          commercialUseAllowed: licenseInfo.commercialUseAllowed,
        });
        continue;
      }

      const segments = buildVoiceSynthesisSegments(
        core,
        rawText,
        voiceId,
        speed,
        Boolean(requestedVoice),
      );
      if (segments.length === 0) continue;

      const chunkWavs: Buffer[] = [];
      for (const seg of segments) {
        if (backend === 'synthetic') {
          chunkWavs.push(synthesizeDeterministicSpeechWav(seg.text, seg.voiceId, seg.speed, 24_000));
        } else if (backend === 'http') {
          chunkWavs.push(
            await synthesizeViaLoopbackHttp({
              endpoint: endpoint!,
              text: seg.text,
              voiceId: seg.voiceId,
              speed: seg.speed,
              fetchImpl,
            }),
          );
        } else {
          const stdinJson = JSON.stringify({
            text: seg.text,
            voice_id: seg.voiceId,
            speed: seg.speed,
          });
          const env = buildVoiceSubprocessEnv();
          const argv = ['-c', KOKORO_STDIN_DRIVER_PY];
          const pyBuf = options.pythonRunner
            ? await options.pythonRunner({
                pythonPath: resolvedPython ?? 'python3',
                argv,
                stdinJson,
                env,
                timeoutMs: VOICE_SYNTH_TIMEOUT_MS,
              })
            : await runSpawnBuffered({
                executable: resolvedPython!,
                argv,
                stdinData: stdinJson,
                env,
                timeoutMs: VOICE_SYNTH_TIMEOUT_MS,
                maxStdoutBytes: MAX_BACKEND_AUDIO_BYTES,
                label: 'Kokoro Python synthesis',
              });
          if (!parsePcmWav(pyBuf)) {
            throw new VoiceBakeError(
              'VOICE_BACKEND_FAILED',
              'Python voice backend did not output valid PCM RIFF/WAVE audio.',
              'Ensure the kokoro Python package is installed and writes WAV bytes to stdout.',
            );
          }
          chunkWavs.push(pyBuf);
        }
      }

      // Stitch multi-chunk audio with 150 ms silence BEFORE -18.0 LUFS (-1.0 dBTP) normalization
      const stitchedWav = concatMonoWavBuffers(chunkWavs, CHUNK_SILENCE_GAP_MS, 24_000);
      const normalizedWav = core.normalizeWavToLufs(stitchedWav, {
        targetLufs: VOICE_TARGET_LUFS,
        maxPeakDbfs: VOICE_TRUE_PEAK_DBFS,
      });
      const loudness = core.measureWavLoudness(normalizedWav);

      let encodedBuf: Buffer;
      if (targetExt === 'mp3' && resolvedFfmpeg) {
        encodedBuf = await transcodeWavToMp3ViaFfmpeg(resolvedFfmpeg, normalizedWav);
      } else {
        // WAV fallback: downsample 24 kHz -> 16 kHz 16-bit mono PCM (~16.3 s under 512 KiB)
        encodedBuf = resampleMonoWav(normalizedWav, WAV_FALLBACK_SAMPLE_RATE);
      }

      if (encodedBuf.byteLength > VOICE_STEM_MAX_BYTES) {
        throw new VoiceBakeError(
          'VOICE_STEM_TOO_LARGE',
          `Baked stem "${stemId}" (${encodedBuf.byteLength} bytes, .${targetExt}) exceeds the ${VOICE_STEM_MAX_BYTES}-byte (512 KiB) cap.`,
          targetExt === 'wav'
            ? 'Install ffmpeg for 80 kbps MP3 encoding (~52 s capacity) or split this dialogue node into shorter lines.'
            : 'Split this dialogue node into shorter lines to stay under the 512 KiB stem limit.',
        );
      }

      // Verify final encoded bytes fail closed before saving
      try {
        inspectVoiceAudioBytes(encodedBuf, { maxBytes: VOICE_STEM_MAX_BYTES });
      } catch (err) {
        if (err instanceof VoiceAudioError) {
          throw new VoiceBakeError(
            err.code === 'VOICE_STEM_TOO_LARGE' ? 'VOICE_STEM_TOO_LARGE' : 'VOICE_BACKEND_FAILED',
            err.message,
            'Verify backend audio output and ffmpeg transcode integrity.',
            err,
          );
        }
        throw err;
      }

      const saved = store.saveVoiceStem({
        projectId: project.id,
        stemId,
        buffer: encodedBuf,
        voiceId,
        speed,
        captionText,
        contentKeySha256,
        dialogueId: dlg.id,
        nodeId,
        normalizeWav: false, // Already normalized to -18.0 LUFS via voice-soundboard-core
        license: licenseInfo.license,
        commercialUseAllowed: licenseInfo.commercialUseAllowed,
        generatorId:
          backend === 'synthetic'
            ? 'charter-synthetic-voice'
            : backend === 'python'
              ? 'kokoro-python'
              : 'loopback-http-tts',
      });
      latestProject = saved.project;
      bakedCount += 1;

      summaries.push({
        stemId: saved.voiceStem.id,
        dialogueId: dlg.id,
        nodeId,
        voiceId: saved.voiceStem.voiceId,
        speed: saved.voiceStem.speed,
        status: 'baked',
        relativePath: saved.voiceStem.relativePath,
        mimeType: saved.voiceStem.mimeType,
        byteLength: saved.voiceStem.byteLength,
        integratedLufs: loudness?.integratedLufs,
        peakDbfs: loudness?.peakDbfs,
        contentKeySha256: saved.voiceStem.contentKeySha256,
        captionText: saved.voiceStem.captionText,
        license: licenseInfo.license,
        commercialUseAllowed: licenseInfo.commercialUseAllowed,
      });
    }
  }

  return {
    projectId: project.id,
    backend,
    format: targetExt,
    dryRun: Boolean(options.dryRun),
    totalNodes: summaries.length,
    bakedCount,
    cachedCount,
    plannedCount,
    stems: summaries,
    ...(options.dryRun ? {} : { project: latestProject }),
  };
}
