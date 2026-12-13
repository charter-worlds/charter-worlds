// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr11c-voice-baking-and-ducking.test.ts
// Comprehensive unit + integration + real built-CLI tests for PR 11C:
// - Optional-peer Kokoro -18 LUFS voice baking (`bakeProjectVoices` + `charter-worlds bake-voices`)
// - Content-addressed incremental cache, emotion/SSML caption stripping, 16 kHz WAV fallback & 512 KiB guard
// - Hardened loopback HTTP SSRF/redirect blocking & Python stdin/PYTHONNOUSERSITE isolation
// - Declared `voices/*` packaging across `.cwbundle.tgz`, static Web Player, player server, engine packs, & Studio upload
// - WebAudio `outputMuteGain`/`duckGain` topology, `VoiceStemPlayer` 16-entry LRU, pop-free 18 ms stop & single-announce WCAG captions

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalFoleySynth } from '../src/client/foley-synth.js';
import { VoiceStemPlayer } from '../src/player/voice-stem-player.js';
import { parseBakeVoicesArgs, runCli } from '../src/server/cli.js';
import { exportEnginePack } from '../src/server/engine-exporter.js';
import {
  exportStaticPlayer,
  startPlayerServer,
  type PlayerServerInstance,
} from '../src/server/player-exporter.js';
import { ProjectStore } from '../src/server/project-store.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  TarBundleError,
  exportProjectBundle,
  importProjectBundle,
  inspectProjectBundle,
} from '../src/server/tar-bundle.js';
import {
  VoiceAudioError,
  buildPcm16MonoWav,
  buildSilencePcm16MonoWav,
  concatMonoWavBuffers,
  inspectVoiceAudioBytes,
  isValidMp3Bytes,
  measureWavLoudnessFallback,
  normalizeWavToLufsFallback,
  parsePcmWav,
  resampleMonoWav,
  synthesizeDeterministicSpeechWav,
} from '../src/server/voice-audio.js';
import {
  KOKORO_STDIN_DRIVER_PY,
  VoiceBakeError,
  bakeProjectVoices,
  buildVoiceSubprocessEnv,
  resolveAllowlistedVoiceTool,
  validateLoopbackVoiceUrl,
  type VoicePythonRunRequest,
} from '../src/server/voice-baker.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import { createStarterTownProject, type WalkWorldProject } from '../src/shared/schema.js';
import {
  VOICE_STEM_MAX_BYTES,
  computeVoiceStemContentKey,
  stripVoiceMarkupForCaption,
} from '../src/shared/voice-text.js';

const CLI_PATH = resolve(process.cwd(), 'dist/server/cli.js');
const tempDirs: string[] = [];
const activeHttpServers: Server[] = [];
const activeStudioServers: StudioServerInstance[] = [];
const activePlayerServers: PlayerServerInstance[] = [];

function createTempDir(prefix = 'cw-pr11c-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeVoicedRpgProject(id = 'voiced-chapel'): WalkWorldProject {
  const base = createStarterTownProject('Voiced Chapel', 'dark gothic fantasy');
  return {
    ...base,
    id,
    rpg: {
      enabled: true,
      seed: 11,
      rulesetId: 'standard-v1',
      playerName: 'Traveler',
      savePersistence: 'opt-in-browser',
      items: [],
      quests: [],
      dialogues: [
        {
          id: 'warden-talk',
          speakers: ['warden'],
          entryNodeId: 'greet',
          nodes: {
            greet: {
              id: 'greet',
              speaker: 'Chapel Warden',
              text: '{whisper}Keep your lantern low.{/whisper} <break time="200ms"/> [sigh] The crypt hears every step.',
              choices: [
                {
                  id: 'ask-crypt',
                  text: 'Ask about the crypt gate',
                  nextNodeId: 'crypt-reply',
                },
              ],
            },
            'crypt-reply': {
              id: 'crypt-reply',
              speaker: 'Chapel Warden',
              text: [
                { text: '{serious}Only the brass key opens the crypt.{/serious}' },
                { text: 'Bring back the reliquary ledger before dusk.' },
              ],
            },
          },
        },
      ],
    },
  };
}

function makeMinimalValidMp3(totalBytes = 128): Buffer {
  // Valid ID3v2 header (0-byte tag) + MPEG1 Layer3 128kbps 44.1kHz frame sync (0xFF 0xFB 0x90 0x00)
  const buf = Buffer.alloc(totalBytes, 0x00);
  buf.write('ID3', 0, 3, 'ascii');
  buf[3] = 3; // v2.3
  buf[10] = 0xff;
  buf[11] = 0xfb;
  buf[12] = 0x90;
  buf[13] = 0x00;
  return buf;
}

async function startLocalHttpServer(
  handler: RequestListener,
): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  activeHttpServers.push(server);
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, url: `http://127.0.0.1:${port}` };
}

afterEach(async () => {
  while (activeStudioServers.length > 0) {
    await activeStudioServers.pop()!.close();
  }
  while (activePlayerServers.length > 0) {
    await activePlayerServers.pop()!.close();
  }
  while (activeHttpServers.length > 0) {
    const s = activeHttpServers.pop()!;
    await new Promise<void>((res) => s.close(() => res()));
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 11C Voice Caption Sanitization, Content Keys & Audio DSP', () => {
  it('strips {emotion}, known [sfx] cues, and SSML-lite tags while preserving RPG dice brackets', () => {
    expect(
      stripVoiceMarkupForCaption(
        '<speak>{whisper}Stay quiet!{/whisper} <break time="150ms"/> [sigh] Roll [2d6] for <sub alias="Doctor">Dr.</sub> Vane.</speak>',
      ),
    ).toBe('Stay quiet! Roll [2d6] for Doctor Vane.');
    expect(stripVoiceMarkupForCaption('[ding] The lantern ignites.')).toBe('The lantern ignites.');
    expect(stripVoiceMarkupForCaption("<sub alias='Captain'>Capt.</sub> Vance")).toBe('Captain Vance');
    expect(stripVoiceMarkupForCaption('<sp<speak>eak>Nested</speak> <unclosed')).toBe('Nested <unclosed');
    expect(stripVoiceMarkupForCaption('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
    expect(stripVoiceMarkupForCaption('')).toBe('');
    // Default v & lufs in content key
    expect(
      computeVoiceStemContentKey({ rawText: 'Hi', voiceId: 'bm_george', speed: 1, ext: 'wav' }),
    ).toBe(
      computeVoiceStemContentKey({ v: 1, rawText: 'Hi', voiceId: 'bm_george', speed: 1, lufs: -18, ext: 'wav' }),
    );
  });

  it('computes deterministic SHA-256 voice stem content keys sensitive to every cache axis', () => {
    const k1 = computeVoiceStemContentKey({
      v: 1,
      rawText: 'Hold fast.',
      voiceId: 'bm_george',
      speed: 1.0,
      lufs: -18,
      ext: 'wav',
    });
    const k2 = computeVoiceStemContentKey({
      v: 1,
      rawText: 'Hold fast.',
      voiceId: 'bm_george',
      speed: 1.0001,
      lufs: -18,
      ext: 'wav',
    });
    const kDiffExt = computeVoiceStemContentKey({
      v: 1,
      rawText: 'Hold fast.',
      voiceId: 'bm_george',
      speed: 1.0,
      lufs: -18,
      ext: 'mp3',
    });
    const kDiffVoice = computeVoiceStemContentKey({
      v: 1,
      rawText: 'Hold fast.',
      voiceId: 'af_bella',
      speed: 1.0,
      lufs: -18,
      ext: 'wav',
    });
    expect(k1).toMatch(/^[a-f0-9]{64}$/);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(kDiffExt);
    expect(k1).not.toBe(kDiffVoice);
  });

  it('parses WAV, stitches multi-chunk PCM, downsamples 24 kHz -> 16 kHz, normalizes to -18 LUFS / -1 dBTP, and rejects invalid/oversized audio', () => {
    const chunkA = synthesizeDeterministicSpeechWav('First spoken clause.', 'bm_george', 1.0, 24_000);
    const chunkB = synthesizeDeterministicSpeechWav('Second spoken clause.', 'bm_george', 1.0, 24_000);
    const stitched = concatMonoWavBuffers([chunkA, chunkB], 150, 24_000);
    const parsedStitched = parsePcmWav(stitched);
    expect(parsedStitched?.sampleRate).toBe(24_000);
    expect(parsedStitched?.channels).toBe(1);

    const normalized = normalizeWavToLufsFallback(stitched);
    const stats = measureWavLoudnessFallback(normalized);
    expect(stats).not.toBeNull();
    expect(stats!.integratedLufs).toBeGreaterThanOrEqual(-19.5);
    expect(stats!.integratedLufs).toBeLessThanOrEqual(-16.5);
    expect(stats!.peakDbfs).toBeLessThanOrEqual(-0.95);

    // Short < 400 ms bark must strictly obey the -1.0 dBTP (0.891) peak ceiling
    const shortSamples = new Float64Array(Math.round(24_000 * 0.18));
    for (let i = 0; i < shortSamples.length; i++) {
      shortSamples[i] = 0.05 * Math.sin((2 * Math.PI * 440 * i) / 24_000);
    }
    const shortBark = buildPcm16MonoWav(shortSamples, 24_000);
    const normBark = normalizeWavToLufsFallback(shortBark);
    const barkStats = measureWavLoudnessFallback(normBark);
    expect(barkStats!.peakDbfs).toBeLessThanOrEqual(-0.95);

    // 24 kHz -> 16 kHz mono downsampling reduces byte size by ~1/3
    const wav16k = resampleMonoWav(normalized, 16_000);
    const parsed16k = parsePcmWav(wav16k);
    expect(parsed16k?.sampleRate).toBe(16_000);
    expect(wav16k.byteLength).toBeLessThan(normalized.byteLength * 0.75);

    // Magic-byte MP3 (both ID3-prefixed and raw MPEG sync) & corrupt rejection
    const validMp3 = makeMinimalValidMp3(256);
    expect(isValidMp3Bytes(validMp3)).toBe(true);
    expect(inspectVoiceAudioBytes(validMp3).mimeType).toBe('audio/mpeg');
    const rawSyncMp3 = Buffer.alloc(64, 0x00);
    rawSyncMp3[0] = 0xff;
    rawSyncMp3[1] = 0xfb;
    rawSyncMp3[2] = 0x90;
    rawSyncMp3[3] = 0x00;
    expect(isValidMp3Bytes(rawSyncMp3)).toBe(true);
    expect(isValidMp3Bytes(Buffer.alloc(8))).toBe(false);
    expect(() => inspectVoiceAudioBytes(Buffer.from('<html>not audio</html>'))).toThrow(VoiceAudioError);
    expect(() => inspectVoiceAudioBytes(Buffer.alloc(VOICE_STEM_MAX_BYTES + 8, 0xff))).toThrow(
      /VOICE_STEM_TOO_LARGE|exceeds/i,
    );

    // Silence WAV, stereo 32-bit float WAV, 32-bit int WAV, and empty WAV edge paths
    const silent = buildSilencePcm16MonoWav(100, 16_000);
    expect(measureWavLoudnessFallback(silent)?.integratedLufs).toBe(-70);
    expect(normalizeWavToLufsFallback(silent).equals(silent)).toBe(true);
    expect(concatMonoWavBuffers([]).byteLength).toBe(44);
    expect(parsePcmWav(Buffer.from('not-a-wav'))).toBeNull();
    expect(measureWavLoudnessFallback(Buffer.from('not-a-wav'))).toBeNull();

    // Build a valid stereo 32-bit IEEE float WAV and verify parsing + stereo->mono downmix
    const stereoFrames = 400;
    const f32Buf = Buffer.alloc(44 + stereoFrames * 2 * 4);
    f32Buf.write('RIFF', 0, 4, 'ascii');
    f32Buf.writeUInt32LE(f32Buf.byteLength - 8, 4);
    f32Buf.write('WAVE', 8, 4, 'ascii');
    f32Buf.write('fmt ', 12, 4, 'ascii');
    f32Buf.writeUInt32LE(16, 16);
    f32Buf.writeUInt16LE(3, 20); // IEEE float
    f32Buf.writeUInt16LE(2, 22); // Stereo
    f32Buf.writeUInt32LE(24_000, 24);
    f32Buf.writeUInt32LE(24_000 * 8, 28);
    f32Buf.writeUInt16LE(8, 32);
    f32Buf.writeUInt16LE(32, 34);
    f32Buf.write('data', 36, 4, 'ascii');
    f32Buf.writeUInt32LE(stereoFrames * 8, 40);
    for (let i = 0; i < stereoFrames; i++) {
      const s = 0.2 * Math.sin((2 * Math.PI * 300 * i) / 24_000);
      f32Buf.writeFloatLE(s, 44 + i * 8);
      f32Buf.writeFloatLE(s, 44 + i * 8 + 4);
    }
    const parsedF32 = parsePcmWav(f32Buf);
    expect(parsedF32?.channels).toBe(2);
    expect(parsedF32?.audioFormat).toBe(3);
    const monoFromStereo = resampleMonoWav(f32Buf, 16_000);
    expect(parsePcmWav(monoFromStereo)?.channels).toBe(1);
    expect(parsePcmWav(monoFromStereo)?.sampleRate).toBe(16_000);
  });
});

describe('PR 11C CLI-Only Voice Baker (`bakeProjectVoices` & `charter-worlds bake-voices`)', () => {
  it('throws actionable VOICE_SOUNDBOARD_NOT_INSTALLED when optional peer is absent', async () => {
    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    store.saveProject(makeVoicedRpgProject());

    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'synthetic',
        soundboardLoader: async () => {
          throw new Error('Cannot find package @mcptoolshop/voice-soundboard-core');
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof VoiceBakeError &&
        err.code === 'VOICE_SOUNDBOARD_NOT_INSTALLED' &&
        err.hint.includes('@mcptoolshop/voice-soundboard-core'),
    );
  });

  it('bakes synthetic -18 LUFS 16 kHz WAV stems, strips markup in captions & session lines, caches incrementally, and respects --force / --dry-run', async () => {
    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    store.saveProject(makeVoicedRpgProject());

    // 1. Dry-run plans without writing files
    const dryRes = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'synthetic',
      format: 'wav',
      dryRun: true,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.plannedCount).toBe(2);
    expect(dryRes.bakedCount).toBe(0);
    expect(store.getProject('voiced-chapel')!.rpg?.voiceStems).toBeUndefined();

    // 2. Real synthetic bake produces -18 LUFS 16 kHz mono WAVs <= 512 KiB with Apache-2.0 provenance
    const first = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'synthetic',
      format: 'wav',
    });
    expect(first.format).toBe('wav');
    expect(first.bakedCount).toBe(2);
    expect(first.cachedCount).toBe(0);
    for (const st of first.stems) {
      expect(st.status).toBe('baked');
      expect(st.license).toBe('Apache-2.0');
      expect(st.commercialUseAllowed).toBe(true);
      expect(st.captionText).not.toMatch(/\{whisper\}|\{\/whisper\}|<break|\[sigh\]|\{serious\}/i);
      expect(st.byteLength!).toBeLessThanOrEqual(VOICE_STEM_MAX_BYTES);
      expect(st.integratedLufs!).toBeGreaterThanOrEqual(-19.5);
      expect(st.integratedLufs!).toBeLessThanOrEqual(-16.5);
      expect(st.peakDbfs!).toBeLessThanOrEqual(-0.95);
    }

    const updated = store.getProject('voiced-chapel')!;
    expect(updated.rpg?.voiceStems).toHaveLength(2);
    const greetNode = updated.rpg!.dialogues[0]!.nodes['greet']!;
    expect(greetNode.voiceCueId).toBe('warden-talk-greet');
    const greetStem = updated.rpg!.voiceStems!.find((s) => s.id === greetNode.voiceCueId)!;
    const rawWav = store.readVoiceBuffer('voiced-chapel', greetStem.relativePath.replace(/^voices\//, ''));
    expect(rawWav).not.toBeNull();
    expect(parsePcmWav(rawWav!)?.sampleRate).toBe(16_000);

    // CharterRpgSession strips {whisper}/<break>/[sigh] in ActiveDialogueView.lines too
    const session = CharterRpgSession.create(updated)!;
    const dlgView = session.startDialogueById('warden-talk')!;
    expect(dlgView.voiceCueId).toBe('warden-talk-greet');
    expect(dlgView.lines[0]).toBe('Keep your lantern low. The crypt hears every step.');
    session.dispose();

    // 3. Second bake hits incremental content-key cache (0 re-synthesized)
    const second = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'synthetic',
      format: 'wav',
    });
    expect(second.bakedCount).toBe(0);
    expect(second.cachedCount).toBe(2);

    // 4. --force re-bakes both stems
    const forced = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'synthetic',
      format: 'wav',
      force: true,
    });
    expect(forced.bakedCount).toBe(2);
    expect(forced.cachedCount).toBe(0);
  });

  it('enforces strict loopback SSRF/redirect blocking on --backend http and stamps NOASSERTION unless --voice-license is provided', async () => {
    // Reject non-loopback, https, credentials, metadata IPs, and malformed URLs
    const badUrls = [
      '',
      'not-a-url',
      'https://127.0.0.1:8880/tts',
      'http://user:pass@127.0.0.1:8880/tts',
      'http://169.254.169.254/latest/meta-data/',
      'http://0.0.0.0:8880/tts',
      'http://evil.example/tts',
      'file:///etc/passwd',
    ];
    for (const u of badUrls) {
      expect(() => validateLoopbackVoiceUrl(u), `Expected rejection for ${u}`).toThrow(VoiceBakeError);
    }
    expect(validateLoopbackVoiceUrl('http://127.0.0.1:8880/v1/audio/speech').hostname).toBe('127.0.0.1');
    expect(validateLoopbackVoiceUrl('http://[::1]:8880/tts').hostname).toBe('[::1]');
    expect(validateLoopbackVoiceUrl('http://localhost:8880/tts').hostname).toBe('localhost');

    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    store.saveProject(makeVoicedRpgProject());

    // Live loopback HTTP server that attempts a 302 redirect -> must fail closed with VOICE_HTTP_REDIRECT_BLOCKED
    const redirSrv = await startLocalHttpServer((_req, res) => {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'http',
        url: `${redirSrv.url}/v1/audio/speech`,
        format: 'wav',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof VoiceBakeError && err.code === 'VOICE_HTTP_REDIRECT_BLOCKED',
    );

    // Live loopback HTTP server returning valid 24 kHz WAV -> defaults to NOASSERTION (commercialUseAllowed: false)
    const okSrv = await startLocalHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          input: string;
          voice: string;
          speed: number;
        };
        const wav = synthesizeDeterministicSpeechWav(body.input, body.voice, body.speed, 24_000);
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.byteLength });
        res.end(wav);
      });
    });

    const noAssertionRes = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'http',
      url: `${okSrv.url}/v1/audio/speech`,
      format: 'wav',
    });
    expect(noAssertionRes.bakedCount).toBe(2);
    expect(noAssertionRes.stems.every((s) => s.license === 'NOASSERTION' && !s.commercialUseAllowed)).toBe(true);

    // Explicit --voice-license Apache-2.0 overrides NOASSERTION cleanly
    const apacheRes = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'http',
      url: `${okSrv.url}/v1/audio/speech`,
      voiceLicense: 'Apache-2.0',
      format: 'wav',
    });
    expect(apacheRes.bakedCount).toBe(2);
    expect(apacheRes.stems.every((s) => s.license === 'Apache-2.0' && s.commercialUseAllowed)).toBe(true);
  });

  it('passes dialogue text strictly via stdin JSON with PYTHONNOUSERSITE=1 on --backend python and fails closed over 512 KiB', async () => {
    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    const proj = makeVoicedRpgProject();
    proj.rpg!.dialogues[0]!.nodes['greet']!.text = 'Danger $(whoami); rm -rf / & echo pwned';
    store.saveProject(proj);

    const observedRequests: VoicePythonRunRequest[] = [];
    const safeEnv = buildVoiceSubprocessEnv({ ...process.env, GEMINI_API_KEY: 'secret-key-xyz' });
    expect(safeEnv.PYTHONNOUSERSITE).toBe('1');
    expect(safeEnv.GEMINI_API_KEY).toBeUndefined();

    const pyRes = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'python',
      format: 'wav',
      pythonRunner: async (req) => {
        observedRequests.push(req);
        const parsed = JSON.parse(req.stdinJson) as { text: string; voice_id: string; speed: number };
        return synthesizeDeterministicSpeechWav(parsed.text, parsed.voice_id, parsed.speed, 24_000);
      },
    });
    expect(pyRes.bakedCount).toBe(2);
    expect(observedRequests.length).toBeGreaterThanOrEqual(2);
    for (const req of observedRequests) {
      expect(req.argv).toEqual(['-c', KOKORO_STDIN_DRIVER_PY]);
      expect(req.argv.join(' ')).not.toContain('whoami');
      expect(req.env.PYTHONNOUSERSITE).toBe('1');
      expect(req.env.GEMINI_API_KEY).toBeUndefined();
    }
    expect(observedRequests.some((r) => r.stdinJson.includes('$(whoami)'))).toBe(true);

    // Fail closed with VOICE_STEM_TOO_LARGE when output exceeds 512 KiB even after 16 kHz downsampling
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'python',
        format: 'wav',
        force: true,
        pythonRunner: async () => {
          // 18 seconds at 16 kHz mono 16-bit PCM = 576,044 bytes > 524,288 bytes
          const longSamples = new Float64Array(16_000 * 18);
          for (let i = 0; i < longSamples.length; i++) {
            longSamples[i] = 0.1 * Math.sin((2 * Math.PI * 220 * i) / 16_000);
          }
          return buildPcm16MonoWav(longSamples, 16_000);
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof VoiceBakeError && err.code === 'VOICE_STEM_TOO_LARGE',
    );
  });

  it('executes the real built CLI `charter-worlds bake-voices --backend synthetic --format wav --json` end to end', () => {
    const parsedArgs = parseBakeVoicesArgs([
      'bake-voices',
      'voiced-chapel',
      '--backend',
      'synthetic',
      '--format',
      'wav',
      '--speed',
      '1.1',
      '--voice-license',
      'CC-BY-4.0',
      '--dry-run',
      '--json',
    ]);
    expect(parsedArgs?.kind).toBe('bake-voices');
    expect(parsedArgs?.speed).toBe(1.1);
    expect(parsedArgs?.voiceLicense).toBe('CC-BY-4.0');

    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    store.saveProject(makeVoicedRpgProject());

    const rawOut = execFileSync(
      process.execPath,
      [
        CLI_PATH,
        'bake-voices',
        'voiced-chapel',
        '--data-dir',
        dir,
        '--backend',
        'synthetic',
        '--format',
        'wav',
        '--json',
      ],
      { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const receipt = JSON.parse(rawOut) as {
      action: string;
      bakedCount: number;
      stems: Array<{ relativePath: string }>;
    };
    expect(receipt.action).toBe('bake-voices');
    expect(receipt.bakedCount).toBe(2);
    expect(existsSync(join(dir, 'worlds', 'voiced-chapel', receipt.stems[0]!.relativePath))).toBe(true);
  });

  it('covers voice-baker validation errors, allowlist tool checks, HTTP JSON base64/500 responses, and in-process CLI branches', async () => {
    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    store.saveProject(makeVoicedRpgProject());
    const emptyProj = createStarterTownProject('No RPG Town');
    store.saveProject({ ...emptyProj, id: 'no-rpg-town' });

    // Tool resolution allowlist: null override, nonexistent path, and disallowed executable (node.exe) all return null
    expect(resolveAllowlistedVoiceTool('ffmpeg', null)).toBeNull();
    expect(resolveAllowlistedVoiceTool('python', join(dir, 'does-not-exist.exe'))).toBeNull();
    expect(resolveAllowlistedVoiceTool('python', process.execPath)).toBeNull();
    expect(resolveAllowlistedVoiceTool('ffmpeg', process.execPath)).toBeNull();

    // Input & config error codes
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', { backend: 'bogus' as 'synthetic' }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'INVALID_VOICE_BACKEND');
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', { backend: 'synthetic', speed: 4.5 }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'INVALID_VOICE_SPEED');
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', { backend: 'synthetic', voiceLicense: 'GPL-3.0' }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'INVALID_VOICE_LICENSE');
    await expect(
      bakeProjectVoices(store, 'missing-proj', { backend: 'synthetic' }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'PROJECT_NOT_FOUND');
    await expect(
      bakeProjectVoices(store, 'no-rpg-town', { backend: 'synthetic' }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'NO_RPG_DIALOGUES');
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', { backend: 'synthetic', voiceId: 'unapproved_voice_xyz' }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'INVALID_VOICE_ID');
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'synthetic',
        format: 'mp3',
        ffmpegPath: null,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'VOICE_TOOL_NOT_FOUND');
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'python',
        format: 'wav',
        pythonPath: null,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'VOICE_TOOL_NOT_FOUND');

    // Python backend returning corrupt bytes fails closed
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'python',
        format: 'wav',
        pythonRunner: async () => Buffer.from('not-wav'),
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'VOICE_BACKEND_FAILED');

    // HTTP JSON `{ audio_base64 }` success & HTTP 500 / invalid WAV failures
    let mode: 'json-ok' | 'json-missing' | 'http-500' | 'bad-wav' = 'json-ok';
    const httpSrv = await startLocalHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (mode === 'http-500') {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('backend boom');
          return;
        }
        if (mode === 'bad-wav') {
          res.writeHead(200, { 'Content-Type': 'audio/wav' });
          res.end(Buffer.from('corrupt-bytes'));
          return;
        }
        if (mode === 'json-missing') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        const wav = synthesizeDeterministicSpeechWav('Hello from JSON.', 'bm_george', 1.0, 24_000);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ audio_base64: wav.toString('base64') }));
      });
    });

    const jsonOk = await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'http',
      url: `${httpSrv.url}/tts`,
      format: 'wav',
      voiceId: 'bm_george',
    });
    expect(jsonOk.bakedCount).toBe(2);

    mode = 'http-500';
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'http',
        url: `${httpSrv.url}/tts`,
        format: 'wav',
        force: true,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'VOICE_BACKEND_FAILED');

    mode = 'bad-wav';
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'http',
        url: `${httpSrv.url}/tts`,
        format: 'wav',
        force: true,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'VOICE_BACKEND_FAILED');

    mode = 'json-missing';
    await expect(
      bakeProjectVoices(store, 'voiced-chapel', {
        backend: 'http',
        url: `${httpSrv.url}/tts`,
        format: 'wav',
        force: true,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof VoiceBakeError && e.code === 'VOICE_BACKEND_FAILED');

    // parseBakeVoicesArgs =form + error branches + in-process runCli human-readable & error mapping
    expect(parseBakeVoicesArgs(['help'])).toBeNull();
    const eqParsed = parseBakeVoicesArgs([
      'bake-voices',
      'voiced-chapel',
      '--data-dir=' + dir,
      '--backend=synthetic',
      '--url=http://127.0.0.1:8880',
      '--voice=bm_george',
      '--speed=1.2',
      '--voice-license=MIT',
      '--format=wav',
      '--force',
    ]);
    expect(eqParsed?.voiceId).toBe('bm_george');
    expect(eqParsed?.force).toBe(true);
    expect(() => parseBakeVoicesArgs(['bake-voices'])).toThrow(/requires a <project-id/i);
    expect(() => parseBakeVoicesArgs(['bake-voices', 'voiced-chapel', '--backend', 'nope'])).toThrow(
      /Unsupported --backend/i,
    );
    expect(() => parseBakeVoicesArgs(['bake-voices', 'voiced-chapel', '--format', 'ogg'])).toThrow(
      /Unsupported --format/i,
    );
    expect(() => parseBakeVoicesArgs(['bake-voices', 'voiced-chapel', '--speed', '9'])).toThrow(
      /Invalid --speed/i,
    );
    expect(() => parseBakeVoicesArgs(['bake-voices', 'voiced-chapel', '--bogus'])).toThrow(
      /Unknown bake-voices flag/i,
    );
    expect(() => parseBakeVoicesArgs(['bake-voices', 'voiced-chapel', '--voice'])).toThrow(
      /requires a value/i,
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCli([
        'bake-voices',
        'voiced-chapel',
        '--data-dir',
        dir,
        '--backend',
        'synthetic',
        '--format',
        'wav',
        '--dry-run',
      ]);
      await runCli([
        'bake-voices',
        'voiced-chapel',
        '--data-dir',
        dir,
        '--backend',
        'synthetic',
        '--format',
        'wav',
        '--force',
      ]);
      await expect(
        runCli(['bake-voices', 'no-rpg-town', '--data-dir', dir, '--backend', 'synthetic']),
      ).rejects.toThrow(/no RPG dialogue nodes/i);
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('PR 11C Declared `voices/*` Packaging, SPDX Gates & Studio Voice Routes', () => {
  it('packages declared voices/* across bundle, static player, player server, and engine pack while enforcing --commercial-only / --strip-nc', async () => {
    const dir = createTempDir();
    const store = new ProjectStore({ worldsDir: join(dir, 'worlds') });
    store.saveProject(makeVoicedRpgProject());

    await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'synthetic',
      format: 'wav',
      voiceLicense: 'CC-BY-NC-SA-4.0',
    });

    // 1. Default bundle export includes voices/* with SHA-256 and round-trips through importProjectBundle
    const fullBundle = exportProjectBundle(store, 'voiced-chapel');
    const inspected = inspectProjectBundle(fullBundle.tgzBuffer);
    expect(inspected.commercialSafe).toBe(false);
    expect(inspected.manifest.files.filter((f) => f.path.startsWith('voices/'))).toHaveLength(2);

    const imported = importProjectBundle(store, fullBundle.tgzBuffer, { projectId: 'voiced-copy' });
    expect(imported.project.rpg?.voiceStems).toHaveLength(2);
    const copiedRel = imported.project.rpg!.voiceStems![0]!.relativePath;
    expect(store.readVoiceBuffer('voiced-copy', copiedRel.replace(/^voices\//, ''))).not.toBeNull();

    // 2. --commercial-only without --strip-nc refuses CC-BY-NC-SA-4.0 voice stems
    expect(() =>
      exportProjectBundle(store, 'voiced-chapel', { commercialOnly: true }),
    ).toThrow(TarBundleError);

    // 3. --commercial-only --strip-nc omits voices/*, records omittedAssets[], AND clears dangling voiceCueId
    const strippedBundle = exportProjectBundle(store, 'voiced-chapel', {
      commercialOnly: true,
      stripNc: true,
    });
    expect(strippedBundle.manifest.omittedAssets).toHaveLength(2);
    expect(strippedBundle.manifest.files.some((f) => f.path.startsWith('voices/'))).toBe(false);
    const strippedImport = importProjectBundle(store, strippedBundle.tgzBuffer, {
      projectId: 'voiced-commercial',
    });
    expect(strippedImport.project.rpg?.voiceStems ?? []).toHaveLength(0);
    expect(strippedImport.project.rpg?.dialogues[0]?.nodes['greet']?.voiceCueId).toBeUndefined();

    // 4. Re-bake as Apache-2.0 -> commercial-only static Web Player, Player Server, and Engine Pack all include voices/*
    await bakeProjectVoices(store, 'voiced-chapel', {
      backend: 'synthetic',
      format: 'wav',
      voiceLicense: 'Apache-2.0',
      force: true,
    });
    const playerOut = join(dir, 'static-player');
    const staticRes = exportStaticPlayer(store, 'voiced-chapel', {
      outDir: playerOut,
      commercialOnly: true,
    });
    const voiceManifestEntries = staticRes.manifest.files.filter((f) => f.path.startsWith('voices/'));
    expect(voiceManifestEntries).toHaveLength(2);
    expect(existsSync(join(playerOut, voiceManifestEntries[0]!.path))).toBe(true);

    // Player server serves declared voices/* (200 audio/wav) and rejects undeclared paths (404)
    const pSrv = await startPlayerServer({
      target: 'voiced-chapel',
      dataDir: dir,
      port: 0,
    });
    activePlayerServers.push(pSrv);
    const okVoiceRes = await fetch(`${pSrv.url}/${voiceManifestEntries[0]!.path}`);
    expect(okVoiceRes.status).toBe(200);
    expect(okVoiceRes.headers.get('content-type')).toContain('audio/wav');
    const missingVoiceRes = await fetch(`${pSrv.url}/voices/undeclared-secret.wav`);
    expect(missingVoiceRes.status).toBe(404);

    // Multi-engine export includes additive voiceFiles + voiceStems under cwSchemaVersion "1.0"
    const engRes = exportEnginePack(store, 'voiced-chapel', {
      target: 'godot',
      outDir: join(dir, 'engine-godot'),
      commercialOnly: true,
    });
    expect(engRes.manifest.cwSchemaVersion).toBe('1.0');
    expect(engRes.manifest.voiceFiles).toHaveLength(2);
    expect(engRes.manifest.voiceStems).toHaveLength(2);
    expect(existsSync(join(dir, 'engine-godot', engRes.manifest.voiceFiles![0]!))).toBe(true);
  });

  it('supports Studio HTTP voice upload (normalizing WAV to -18 LUFS), enforces CSRF & 512 KiB/magic-byte guards, and serves declared voices/*', async () => {
    const dir = createTempDir();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(dir, 'worlds'),
      ledgerPath: join(dir, 'ledger.json'),
    });
    activeStudioServers.push(srv);
    srv.store.saveProject(makeVoicedRpgProject());

    const quietWav = synthesizeDeterministicSpeechWav('Uploaded studio line.', 'bm_george', 1.0, 24_000);
    const rawLoudness = measureWavLoudnessFallback(quietWav)!;
    expect(rawLoudness.integratedLufs).toBeLessThan(-20);

    // Upload WAV bound to dialogue node via Studio HTTP route
    const upRes = await fetch(
      `${srv.url}/api/projects/voiced-chapel/dialogues/warden-talk/nodes/greet/voice`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': srv.csrfToken,
        },
        body: JSON.stringify({
          base64Data: quietWav.toString('base64'),
          voiceId: 'bm_george',
          license: 'Apache-2.0',
        }),
      },
    );
    expect(upRes.status).toBe(200);
    const upJson = (await upRes.json()) as { voiceStem: { relativePath: string; id: string } };
    const filename = upJson.voiceStem.relativePath.replace(/^voices\//, '');

    // GET declared voice returns 200 audio/wav normalized to -18 LUFS
    const getRes = await fetch(`${srv.url}/api/projects/voiced-chapel/voices/${filename}`);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('content-type')).toBe('audio/wav');
    const fetchedBuf = Buffer.from(await getRes.arrayBuffer());
    const normStats = measureWavLoudnessFallback(fetchedBuf)!;
    expect(normStats.integratedLufs).toBeGreaterThanOrEqual(-19.5);
    expect(normStats.integratedLufs).toBeLessThanOrEqual(-16.5);

    // Undeclared voice filename returns 404
    const undeclaredRes = await fetch(`${srv.url}/api/projects/voiced-chapel/voices/not-declared.wav`);
    expect(undeclaredRes.status).toBe(404);

    // Corrupt non-audio payload returns 400 INVALID_VOICE_AUDIO
    const badRes = await fetch(`${srv.url}/api/projects/voiced-chapel/voices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
      },
      body: JSON.stringify({
        base64Data: Buffer.from('not-an-audio-file-at-all').toString('base64'),
        stemId: 'corrupt',
      }),
    });
    expect(badRes.status).toBe(400);

    // Oversized MP3 > 512 KiB returns 413 VOICE_STEM_TOO_LARGE
    const hugeMp3 = makeMinimalValidMp3(VOICE_STEM_MAX_BYTES + 1024);
    const bigRes = await fetch(`${srv.url}/api/projects/voiced-chapel/voices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/mpeg',
        'X-Charter-Token': srv.csrfToken,
      },
      body: new Uint8Array(hugeMp3),
    });
    expect(bigRes.status).toBe(413);

    // Raw binary valid WAV upload with query params + missing base64Data (400) + missing project/node (404)
    const rawUp = await fetch(
      `${srv.url}/api/projects/voiced-chapel/voices?stemId=raw-bark&voiceId=bm_george&speed=1.1&license=MIT&captionText=Raw+bark`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'X-Charter-Token': srv.csrfToken,
        },
        body: new Uint8Array(quietWav),
      },
    );
    expect(rawUp.status).toBe(200);

    const missingB64 = await fetch(`${srv.url}/api/projects/voiced-chapel/voices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken },
      body: JSON.stringify({ stemId: 'empty' }),
    });
    expect(missingB64.status).toBe(400);

    const missingProj = await fetch(`${srv.url}/api/projects/unknown-proj/voices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken },
      body: JSON.stringify({ base64Data: quietWav.toString('base64') }),
    });
    expect(missingProj.status).toBe(404);

    const missingNode = await fetch(
      `${srv.url}/api/projects/voiced-chapel/dialogues/warden-talk/nodes/missing-node/voice`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken },
        body: JSON.stringify({ base64Data: quietWav.toString('base64') }),
      },
    );
    expect(missingNode.status).toBe(404);

    // Prototype-polluting nodeId (__proto__) fails closed with 404 without touching Object.prototype
    const protoNode = await fetch(
      `${srv.url}/api/projects/voiced-chapel/dialogues/warden-talk/nodes/__proto__/voice`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken },
        body: JSON.stringify({ base64Data: quietWav.toString('base64') }),
      },
    );
    expect(protoNode.status).toBe(404);
    expect(({} as Record<string, unknown>).voiceCueId).toBeUndefined();
  });
});

interface MockAudioParam {
  value: number;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
}

function makeMockAudioParam(initial = 0): MockAudioParam {
  const param: MockAudioParam = {
    value: initial,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    exponentialRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
  };
  return param;
}

function createMockAudioContext(initialState: AudioContextState | 'interrupted' = 'running') {
  const createdGains: Array<{ gain: MockAudioParam; connections: unknown[]; disconnect: ReturnType<typeof vi.fn> }> = [];
  const createdSources: Array<{
    buffer: unknown;
    loop: boolean;
    onended: (() => void) | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
  }> = [];

  const ctx = {
    state: initialState,
    currentTime: 1.0,
    sampleRate: 24_000,
    destination: { kind: 'destination' },
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    close: vi.fn(async () => {
      ctx.state = 'closed';
    }),
    createGain: vi.fn(() => {
      const node = {
        gain: makeMockAudioParam(1),
        connections: [] as unknown[],
        connect(target: unknown) {
          node.connections.push(target);
          return target;
        },
        disconnect: vi.fn(),
      };
      createdGains.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: makeMockAudioParam(400),
      Q: makeMockAudioParam(1),
      connect: vi.fn(),
    })),
    createBuffer: vi.fn((_ch: number, len: number) => ({
      duration: len / 24_000,
      getChannelData: () => new Float32Array(len),
    })),
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as unknown,
        loop: false,
        onended: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
      };
      createdSources.push(src);
      return src;
    }),
    createOscillator: vi.fn(() => ({
      type: 'sine',
      frequency: makeMockAudioParam(440),
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    decodeAudioData: vi.fn(async (buf: ArrayBuffer) => ({
      duration: Math.max(0.5, buf.byteLength / 32_000),
      sampleRate: 24_000,
      length: buf.byteLength / 2,
      numberOfChannels: 1,
    })),
  };

  return { ctx: ctx as unknown as AudioContext, raw: ctx, createdGains, createdSources };
}

describe('PR 11C WebAudio outputMuteGain/duckGain Topology & Lazy VoiceStemPlayer', () => {
  it('routes ambient through duckGain -> masterGain (<= 0.14) -> outputMuteGain -> destination and exposes shared bus', () => {
    const mock = createMockAudioContext('interrupted');
    const origAC = globalThis.AudioContext;
    (globalThis as { AudioContext: unknown }).AudioContext = function MockAC() {
      return mock.ctx;
    };

    try {
      const foley = new LocalFoleySynth();
      const bus = foley.getAudioBus();
      expect(bus).not.toBeNull();
      // Non-blocking Safari 'interrupted' resume triggered
      expect(mock.raw.resume).toHaveBeenCalledTimes(1);

      // Gain node order: [0] outputMuteGain -> destination, [1] masterGain -> outputMuteGain, [2] duckGain -> masterGain
      expect(mock.createdGains).toHaveLength(3);
      const [outMute, master, duck] = mock.createdGains;
      expect(outMute!.connections).toContain(mock.raw.destination);
      expect(master!.connections).toContain(outMute);
      expect(duck!.connections).toContain(master);
      expect(bus!.output).toBe(outMute);

      // Muted by default -> outputMuteGain starts at 0
      expect(outMute!.gain.value).toBe(0);

      // Unmute ramps outputMuteGain -> 1 and masterGain <= 0.14
      foley.setMuted(false);
      expect(outMute!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, expect.any(Number));
      expect(master!.gain.value).toBeLessThanOrEqual(0.14);

      // Ducking ramps duckGain 1.0 -> 0.28 over 0.18 s and restores to 1.0 (zero cancelAndHoldAtTime)
      foley.setAmbientDuck(true);
      expect(foley.isAmbientDucked()).toBe(true);
      expect(duck!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.28, mock.raw.currentTime + 0.18);
      foley.setAmbientDuck(false);
      expect(foley.isAmbientDucked()).toBe(false);
      expect(duck!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1.0, mock.raw.currentTime + 0.18);

      // Re-muting ramps outputMuteGain -> 0, silencing BOTH ambient Foley and any attached speech bus
      foley.setMuted(true);
      expect(outMute!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
      foley.dispose();
    } finally {
      (globalThis as { AudioContext: unknown }).AudioContext = origAC;
    }
  });

  it('implements 16-entry AudioBuffer LRU, pop-free 18 ms rapid-click stop without duckGain pumping, and single-announce WCAG captions', async () => {
    const mock = createMockAudioContext('running');
    const outputMuteNode = mock.ctx.createGain();
    const duckCalls: boolean[] = [];
    const states: Array<{ activeStemId: string | null; speaking: boolean }> = [];
    let drawerOpen = false;

    const stems = Array.from({ length: 18 }, (_, i) => ({
      id: `line-${i}`,
      contentKeySha256: String(i).padStart(64, 'a'),
      voiceId: 'bm_george',
      speed: 1.0,
      relativePath: `voices/line-${i}.wav`,
      mimeType: 'audio/wav' as const,
      byteLength: 4096,
      sha256: String(i).padStart(64, 'b'),
      captionText: `{whisper}Spoken line ${i}{/whisper}`,
    }));

    // Lightweight fake DOM mountParent to verify closed-drawer vs open-drawer WCAG caption behavior in Node
    const appended: Array<{
      id: string;
      hidden: boolean;
      className: string;
      attrs: Record<string, string>;
      children: Array<{ textContent: string; attrs: Record<string, string> }>;
      remove: () => void;
    }> = [];
    const origDoc = globalThis.document;
    (globalThis as { document: unknown }).document = {
      createElement: (tag: string) => {
        const el = {
          tagName: tag.toUpperCase(),
          id: '',
          hidden: false,
          className: '',
          textContent: '',
          attrs: {} as Record<string, string>,
          children: [] as Array<{ textContent: string; attrs: Record<string, string> }>,
          setAttribute(k: string, v: string) {
            el.attrs[k] = v;
          },
          appendChild(child: { textContent: string; attrs: Record<string, string> }) {
            el.children.push(child);
            return child;
          },
          remove() {},
        };
        return el;
      },
    };
    const fakeMount = {
      appendChild: (el: (typeof appended)[number]) => {
        appended.push(el);
        return el;
      },
    } as unknown as HTMLElement;

    try {
      const fetchSpy = vi.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array(2048).buffer,
      })) as unknown as typeof fetch;

      const player = new VoiceStemPlayer({
        stems,
        resolveAssetUrl: (p) => `./${p}`,
        audioBus: {
          getAudioBus: () => ({ ctx: mock.ctx, output: outputMuteNode }),
          setAmbientDuck: (d) => duckCalls.push(d),
          isMuted: () => false,
        },
        mountParent: fakeMount,
        isDialogueDrawerOpen: () => drawerOpen,
        onStateChange: (s) => states.push({ activeStemId: s.activeStemId, speaking: s.speaking }),
        maxCacheEntries: 16,
        fetchImpl: fetchSpy,
      });

      const captionEl = appended[0]!;
      expect(captionEl.id).toBe('rpg-voice-caption');
      expect(captionEl.attrs['aria-label']).toBe('Voice captions');
      expect(captionEl.children[0]!.attrs['aria-live']).toBe('polite');
      expect(captionEl.hidden).toBe(true);

      // 1. Drawer CLOSED -> Caption Pill shows stripped text & audio starts playing
      await player.playStem('line-0');
      expect(captionEl.hidden).toBe(false);
      expect(captionEl.children[0]!.textContent).toBe('Spoken line 0');
      expect(duckCalls).toEqual([true]);

      // 2. Rapid click to line-1 while line-0 is playing -> 18 ms linear ramp + stop(now + 0.020), NO false duckGain release!
      const src0 = mock.createdSources[0]!;
      const envGain0 = mock.createdGains[mock.createdGains.length - 1]!;
      await player.playStem('line-1');
      expect(envGain0.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.0001, mock.raw.currentTime + 0.018);
      expect(src0.stop).toHaveBeenCalledWith(mock.raw.currentTime + 0.02);
      // Stale onended from line-0 MUST NOT unduck ambient while line-1 is still speaking!
      src0.onended?.();
      expect(duckCalls.every((d) => d === true)).toBe(true);

      // Current line-1 finishing DOES restore ambient duckGain to false
      const src1 = mock.createdSources[1]!;
      src1.onended?.();
      expect(duckCalls[duckCalls.length - 1]).toBe(false);

      // 3. Drawer OPEN -> single-announce WCAG guarantee keeps bottom Caption Pill hidden and empty!
      drawerOpen = true;
      await player.playStem('line-2');
      expect(captionEl.hidden).toBe(true);
      expect(captionEl.children[0]!.textContent).toBe('');

      // 4. 16-entry AudioBuffer LRU evicts oldest entries cleanly (playing 18 distinct stems caps size at 16)
      for (let i = 0; i < 18; i++) {
        await player.playStem(`line-${i}`);
      }
      expect(player.getCacheSize()).toBe(16);

      // Replaying line-17 hits cache without an extra fetch
      const callsBeforeHit = (fetchSpy as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
      await player.playStem('line-17');
      expect((fetchSpy as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeHit);

      player.dispose();
      expect(player.getCacheSize()).toBe(0);
    } finally {
      (globalThis as { document: unknown }).document = origDoc;
    }
  });
});
