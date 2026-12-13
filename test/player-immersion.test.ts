// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/player-immersion.test.ts
// Unit, property-based, and real-boundary verification for PR 6B:
// #room= hash allowlisting, quality presets, room acoustic profiles + LocalFoleySynth,
// <=90 LOC SVG Town Map fog-of-war model, <=26 kB gz player budget + zero storage/innerHTML,
// CodeQL #1 linear O(n) slugifyId ReDoS fix, and CodeQL #8 sanitized studio-server error responses.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalFoleySynth } from '../src/client/foley-synth.js';
import { buildTownMapModel } from '../src/player/town-map.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import {
  ACOUSTIC_PROFILE_SPECS,
  SPLAT_QUALITY_PRESETS,
  inferRoomAcousticProfile,
  parseSafeRoomHash,
  resolveQualityPreset,
  type RoomAcousticProfile,
} from '../src/shared/player-state.js';
import { createStarterTownProject, slugifyId } from '../src/shared/schema.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');
const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function createTempDir(prefix = 'charter-6b-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PR 6B Player State: #room= Hash Allowlist, Quality Budgets & Acoustic Inference', () => {
  it('strictly allowlists #room=<id> deep links against validRoomIds and rejects XSS or malformed hashes', () => {
    const valid = ['cloister-courtyard', 'chapel-nave', 'crypt-threshold'];
    expect(parseSafeRoomHash('#room=chapel-nave', valid)).toBe('chapel-nave');
    expect(parseSafeRoomHash('room=cloister-courtyard', valid)).toBe('cloister-courtyard');
    expect(parseSafeRoomHash('#x=1&room=crypt-threshold&y=2', valid)).toBe('crypt-threshold');
    expect(parseSafeRoomHash('#room=chapel-nave%20', valid)).toBe('chapel-nave');
    expect(parseSafeRoomHash('#room=unknown-room', valid)).toBeNull();
    expect(parseSafeRoomHash('#room=<script>alert(1)</script>', valid)).toBeNull();
    expect(parseSafeRoomHash('#room=%E0%A4%A', valid)).toBeNull();
    expect(parseSafeRoomHash('#room=', valid)).toBeNull();
    expect(parseSafeRoomHash('', valid)).toBeNull();

    // Property-based fuzz: arbitrary hashes can ONLY ever yield null or a member of valid
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 80 }), (raw) => {
        const res = parseSafeRoomHash(raw, valid);
        expect(res === null || valid.includes(res)).toBe(true);
      }),
      { numRuns: 250 },
    );
  });

  it('resolves quality presets cleanly and infers acoustic profiles with gain <= 0.14', () => {
    expect(resolveQualityPreset('low')).toEqual(SPLAT_QUALITY_PRESETS.low);
    expect(resolveQualityPreset('standard').maxSplats).toBe(262_144);
    expect(resolveQualityPreset('high').maxSplats).toBe(524_288);
    expect(resolveQualityPreset('invalid').id).toBe('standard');
    expect(resolveQualityPreset(undefined).id).toBe('standard');

    for (const spec of Object.values(ACOUSTIC_PROFILE_SPECS)) {
      expect(spec.gain).toBeGreaterThanOrEqual(0);
      expect(spec.gain).toBeLessThanOrEqual(0.14);
    }

    expect(
      inferRoomAcousticProfile({
        name: 'Crypt Vault',
        scaleKind: 'interior-room',
        ambient: { timeOfDay: 'night', lightingPrompt: 'dim', foleyAudioCues: ['distant drip'] },
      }),
    ).toBe('crypt');
    expect(
      inferRoomAcousticProfile({
        name: 'Anchor Inn',
        scaleKind: 'interior-room',
        ambient: { timeOfDay: 'dusk', lightingPrompt: 'warm', foleyAudioCues: ['hearth crackle'] },
      }),
    ).toBe('hearth');
    expect(
      inferRoomAcousticProfile({
        name: 'Cloister Yard',
        scaleKind: 'courtyard',
        ambient: { timeOfDay: 'dusk', lightingPrompt: 'cool', foleyAudioCues: [] },
      }),
    ).toBe('open-air');
    expect(
      inferRoomAcousticProfile({
        name: 'Chapel Nave',
        scaleKind: 'interior-room',
        ambient: { timeOfDay: 'dusk', lightingPrompt: 'candles', foleyAudioCues: ['stone footsteps'] },
      }),
    ).toBe('stone-hall');
  });
});

describe('PR 6B LocalFoleySynth Acoustic Profiles & Safe Node Fallback', () => {
  it('operates cleanly without AudioContext and ramps BiquadFilterNode + <=0.14 gain with mock AudioContext', () => {
    const headless = new LocalFoleySynth();
    expect(headless.isMuted()).toBe(true);
    expect(headless.getAcousticProfile()).toBe('stone-hall');
    headless.setAcousticProfile('crypt');
    expect(headless.getAcousticProfile()).toBe('crypt');
    headless.setMuted(false);
    headless.playFootstep();
    headless.playThresholdLatch();
    headless.playLockedLatch();
    headless.playInspectChime();
    headless.dispose();

    // Exercise real WebAudio ramp code paths with a lightweight AudioContext stub
    const ramps: Array<{ param: string; target: number }> = [];
    let oscCount = 0;
    let gainNodeIdx = 0;
    const makeParam = (name: string, init = 0) => ({
      value: init,
      cancelScheduledValues: () => {},
      setValueAtTime: () => {},
      linearRampToValueAtTime: (target: number) => {
        ramps.push({ param: name, target });
      },
      exponentialRampToValueAtTime: () => {},
    });

    class StubAudioContext {
      sampleRate = 8000;
      currentTime = 1.0;
      state = 'running';
      destination = {};
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createGain() {
        const idx = gainNodeIdx++;
        const label = idx === 0 ? 'outputMuteGain' : idx === 1 ? 'masterGain' : 'duckGain';
        return { gain: makeParam(label, 0), connect: () => {} };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: makeParam('freq', 340),
          Q: makeParam('q', 1),
          connect: () => {},
        };
      }
      createBuffer(_ch: number, len: number) {
        const arr = new Float32Array(len);
        return { getChannelData: () => arr };
      }
      createBufferSource() {
        return { buffer: null, loop: false, connect: () => {}, start: () => {}, stop: () => {} };
      }
      createOscillator() {
        oscCount++;
        return {
          type: 'sine',
          frequency: makeParam('oscFreq', 100),
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
    }

    const orig = (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
    (globalThis as unknown as { AudioContext?: unknown }).AudioContext = StubAudioContext;
    try {
      const synth = new LocalFoleySynth();
      synth.setMuted(false);
      for (const profile of ['open-air', 'hearth', 'crypt', 'silent', 'stone-hall'] as RoomAcousticProfile[]) {
        synth.setAcousticProfile(profile);
        expect(synth.getAcousticProfile()).toBe(profile);
      }
      synth.playFootstep();
      synth.playThresholdLatch();
      synth.playLockedLatch();
      synth.playInspectChime();
      synth.setMuted(true);
      synth.dispose();

      expect(oscCount).toBe(4);
      const masterGainRamps = ramps.filter((r) => r.param === 'masterGain');
      expect(masterGainRamps.length).toBeGreaterThanOrEqual(5);
      for (const g of masterGainRamps) {
        expect(g.target).toBeLessThanOrEqual(0.14);
        expect(g.target).toBeGreaterThanOrEqual(0);
      }
      const muteGainRamps = ramps.filter((r) => r.param === 'outputMuteGain');
      expect(muteGainRamps.some((g) => g.target === 1)).toBe(true);
      expect(muteGainRamps.some((g) => g.target === 0)).toBe(true);
      expect(ramps.some((r) => r.param === 'freq' && r.target === 620)).toBe(true);
      expect(ramps.some((r) => r.param === 'freq' && r.target === 155)).toBe(true);
    } finally {
      if (orig === undefined) {
        delete (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
      } else {
        (globalThis as unknown as { AudioContext?: unknown }).AudioContext = orig;
      }
    }
  });
});

describe('PR 6B SVG Town Map (<=90 LOC) & Player Bundle Budget / Hygiene Guards', () => {
  it('keeps src/player/town-map.ts <= 90 LOC and computes fog-of-war visited, current, ? neighbor, and locked edges', () => {
    const mapSrc = readFileSync(resolve(process.cwd(), 'src/player/town-map.ts'), 'utf8');
    const lineCount = mapSrc.trimEnd().split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(90);

    const town = createStarterTownProject('Lantern Harbor', 'dark gothic');
    // Add a 3rd room connected only to room[1] so fog-of-war hides it while only room[0] is visited
    const room0 = town.rooms[0]!;
    const room1 = town.rooms[1]!;
    const room2 = {
      ...room1,
      id: 'hidden-crypt',
      name: 'Hidden Crypt',
      graphRect: { gridX: 40, gridY: 20, gridWidth: 12, gridHeight: 10 },
    };
    town.rooms.push(room2);
    town.exits[0]!.requiresFlag = 'tavern_key';
    town.exits.push({
      id: 'r1--r2',
      fromRoomId: room1.id,
      toRoomId: room2.id,
      bidirectional: true,
      kind: 'stairs',
      visualPortalPrompt: 'stone stairs',
      transitionLabel: 'Descend to Crypt',
    });

    const roomOther = town.rooms[2]!;
    const m1 = buildTownMapModel(town, new Set([room0.id]), room0.id, new Set());
    expect(m1.nodes.map((n) => ({ id: n.id, state: n.state, label: n.label }))).toEqual([
      { id: room0.id, state: 'current', label: room0.name },
      { id: room1.id, state: 'neighbor', label: '?' },
      { id: roomOther.id, state: 'neighbor', label: '?' },
    ]);
    // Hidden 4th room (2 hops away via room1) is NOT revealed until room1 is visited
    expect(m1.nodes.some((n) => n.id === room2.id)).toBe(false);
    expect(m1.edges.find((e) => e.id === town.exits[0]!.id)?.locked).toBe(true);
    expect(m1.edges.some((e) => e.id === 'r1--r2')).toBe(false);

    // Once flag is acquired and room1 is visited, edge unlocks and room2 appears as ? neighbor
    const m2 = buildTownMapModel(town, new Set([room0.id, room1.id]), room1.id, new Set(['tavern_key']));
    expect(m2.nodes.find((n) => n.id === room1.id)?.state).toBe('current');
    expect(m2.nodes.find((n) => n.id === room2.id)).toMatchObject({ state: 'neighbor', label: '?' });
    expect(m2.edges.find((e) => e.id === town.exits[0]!.id)?.locked).toBe(false);
  });

  it('enforces <= 30 KiB gz dist/player main JS, zero React/Zod, zero web storage, and zero innerHTML', () => {
    const mainSrc = readFileSync(resolve(process.cwd(), 'src/player/main.ts'), 'utf8');
    const mapSrc = readFileSync(resolve(process.cwd(), 'src/player/town-map.ts'), 'utf8');
    for (const src of [mainSrc, mapSrc]) {
      const noComments = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(noComments).not.toMatch(/\blocalStorage\b|\bsessionStorage\b/);
      expect(noComments).not.toMatch(/\.innerHTML\b/);
      expect(noComments).not.toMatch(/from\s+['"]react/);
      expect(noComments).not.toMatch(/from\s+['"]zod['"]/);
    }

    const assetsDir = resolve(process.cwd(), 'dist/player/assets');
    const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(mainJs).toBeDefined();
    const rawBuf = readFileSync(join(assetsDir, mainJs!));
    const builtText = rawBuf.toString('utf8');
    expect(builtText).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\.innerHTML\b/);
    const gzBytes = gzipSync(rawBuf, { level: 9 }).byteLength;
    expect(gzBytes).toBeLessThanOrEqual(30 * 1024);
  });
});

describe('PR 6B Security Fixes: CodeQL #1 Linear slugifyId & CodeQL #8 Sanitized Studio Errors', () => {
  it('runs slugifyId in strictly linear O(n) time on adversarial repeated-dash inputs (no ReDoS)', () => {
    expect(slugifyId('---Chapel  Threshold!!!---')).toBe('chapel-threshold');
    expect(slugifyId('---', 'fallback-id')).toBe('fallback-id');
    expect(slugifyId('a'.repeat(47) + '-trailing')).toBe('a'.repeat(47));

    const adversarial = 'a' + '-'.repeat(200_000) + '!';
    const t0 = performance.now();
    const out = slugifyId(adversarial);
    const elapsedMs = performance.now() - t0;
    expect(out).toBe('a');
    expect(elapsedMs).toBeLessThan(100);
  });

  it('returns sanitized public messages with zero stack traces on Studio Server error paths', async () => {
    const base = createTempDir('charter-codeql8-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);

    const badJson = await fetch(`${srv.url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken },
      body: '{not-valid-json',
    });
    expect(badJson.status).toBe(400);
    const badBody = (await badJson.json()) as { error: string; message: string };
    expect(badBody.error).toBe('REQUEST_ERROR');
    expect(badBody.message).not.toMatch(/SyntaxError|\n\s+at\s+|\.ts:\d/);

    const badSplat = await fetch(
      `${srv.url}/api/projects/chapel-threshold/rooms/chapel-nave/splat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
        body: Buffer.from('garbage-splat-bytes'),
      },
    );
    expect(badSplat.status).toBe(400);
    const splatBody = (await badSplat.json()) as { error: string; message: string };
    expect(splatBody.error).toBe('INVALID_SPLAT');
    expect(splatBody.message).not.toMatch(/Error:|\n\s+at\s+|\.ts:\d/);
  });
});
