// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/client-player-runtime.test.ts
// Zero-jsdom behavioral tests covering isomorphic player-state helpers, parameterized SVG
// town-map rendering, splat-worker-cache worker pool & idle prefetch, LocalFoleySynth
// WebAudio ramps/cues, and StageClient binary/JSON/PCM jitter & StrictMode disposal invariants.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalFoleySynth } from '../src/client/foley-synth.js';
import { StageClient } from '../src/client/stage-client.js';
import {
  buildTownMapModel,
  renderTownMapSvg,
  type SvgNodeLike,
} from '../src/player/town-map.js';
import {
  DESKTOP_MAX_CANVAS_PIXELS,
  MOBILE_MAX_CANVAS_PIXELS,
  computeOverlayPinOpacity,
  computeSplatCanvasBackingSize,
  getConnectedExits,
  pickReticleTarget,
  scoreReticlePriorityTier,
  toRelativeAssetUrl,
  validatePlayerProject,
  type ReticleCandidate,
} from '../src/shared/player-state.js';
import { createStarterTownProject } from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import {
  STAGE_BIN_JPEG,
  STAGE_BIN_PCM16,
  type ServerStageMessage,
} from '../src/shared/stage-protocol.js';

const savedGlobals = new Map<string, { existed: boolean; value: unknown }>();

function stubGlobal(key: string, value: unknown): void {
  if (!savedGlobals.has(key)) {
    savedGlobals.set(key, {
      existed: Object.prototype.hasOwnProperty.call(globalThis, key),
      value: (globalThis as Record<string, unknown>)[key],
    });
  }
  if (value === undefined) {
    delete (globalThis as Record<string, unknown>)[key];
  } else {
    (globalThis as Record<string, unknown>)[key] = value;
  }
}

afterEach(() => {
  for (const [key, entry] of savedGlobals.entries()) {
    if (entry.existed) {
      (globalThis as Record<string, unknown>)[key] = entry.value;
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
  savedGlobals.clear();
  vi.restoreAllMocks();
});

describe('Isomorphic player-state helpers (URL normalization, validation, exits, reticle & opacity)', () => {
  it('normalizes relative asset URLs, validates player projects, and resolves connected exits', () => {
    expect(toRelativeAssetUrl('/splats/nave.spz')).toBe('./splats/nave.spz');
    expect(toRelativeAssetUrl('///anchors/crypt.jpg')).toBe('./anchors/crypt.jpg');
    expect(toRelativeAssetUrl('./splats/yard.ply')).toBe('./splats/yard.ply');
    expect(toRelativeAssetUrl('splats/yard.ply')).toBe('./splats/yard.ply');

    expect(() => validatePlayerProject(null)).toThrow(/expected JSON object/);
    expect(() => validatePlayerProject('raw')).toThrow(/expected JSON object/);
    expect(() => validatePlayerProject({ id: 'a' })).toThrow(/missing id or name/);
    expect(() => validatePlayerProject({ id: 'a', name: 'A', rooms: [] })).toThrow(
      /at least one room/,
    );
    expect(() => validatePlayerProject({ id: 'a', name: 'A', rooms: [{}] })).toThrow(
      /missing exits array/,
    );

    const town = createStarterTownProject('Test Town');
    const validated = validatePlayerProject(town);
    expect(validated.id).toBe(town.id);

    const roomA = town.rooms[0]!;
    const roomB = town.rooms[1]!;
    const exitsGraph = getConnectedExits(
      {
        rooms: [roomA, roomB],
        exits: [
          {
            id: 'a-to-b',
            fromRoomId: roomA.id,
            toRoomId: roomB.id,
            bidirectional: false,
            kind: 'door',
            visualPortalPrompt: 'oak door',
            transitionLabel: 'Enter B',
          },
          {
            id: 'ghost-to-a',
            fromRoomId: 'missing-room',
            toRoomId: roomA.id,
            bidirectional: true,
            kind: 'archway',
            visualPortalPrompt: 'arch',
            transitionLabel: 'Back to Ghost',
          },
        ],
      },
      roomA.id,
    );
    expect(exitsGraph).toHaveLength(2);
    expect(exitsGraph[0]).toMatchObject({ targetId: roomB.id, targetName: roomB.name });
    expect(exitsGraph[1]).toMatchObject({ targetId: 'missing-room', targetName: 'missing-room' });

    // One-way exit from A -> B is NOT reachable in reverse from B
    const fromB = getConnectedExits(
      {
        rooms: [roomA, roomB],
        exits: [
          {
            id: 'a-to-b',
            fromRoomId: roomA.id,
            toRoomId: roomB.id,
            bidirectional: false,
            kind: 'door',
            visualPortalPrompt: 'oak door',
            transitionLabel: 'Enter B',
          },
        ],
      },
      roomB.id,
    );
    expect(fromB).toEqual([]);
  });

  it('computes distance x gaze pin opacity and resolves reticle priority tiers & tie-breakers', () => {
    expect(computeOverlayPinOpacity(2.0, 0, 0)).toBe(1);
    expect(computeOverlayPinOpacity(9.0, 0, 0)).toBe(0.5);
    expect(computeOverlayPinOpacity(15.0, 0, 0)).toBe(0);
    expect(computeOverlayPinOpacity(2.0, 1.5, 0)).toBe(0.42);
    expect(computeOverlayPinOpacity(NaN, NaN, NaN)).toBe(0);

    expect(scoreReticlePriorityTier({ kind: 'hotspot', inspected: false, locked: false })).toBe(0);
    expect(scoreReticlePriorityTier({ kind: 'portal', locked: false })).toBe(1);
    expect(scoreReticlePriorityTier({ kind: 'hotspot', inspected: true, locked: false })).toBe(2);
    expect(scoreReticlePriorityTier({ kind: 'portal', locked: true })).toBe(3);

    const candidates: ReticleCandidate[] = [
      { kind: 'portal', id: 'p-locked', ndcX: 0, ndcY: 0, distanceMeters: 1.5, visible: true, locked: true },
      { kind: 'hotspot', id: 'h-inspected', ndcX: 0, ndcY: 0, distanceMeters: 2.0, visible: true, inspected: true },
      { kind: 'portal', id: 'p-open', ndcX: 0.05, ndcY: 0, distanceMeters: 3.0, visible: true, locked: false },
      { kind: 'hotspot', id: 'h-fresh', ndcX: 0.1, ndcY: 0, distanceMeters: 4.0, visible: true, inspected: false },
      { kind: 'hotspot', id: 'h-hidden', ndcX: 0, ndcY: 0, distanceMeters: 1.0, visible: false },
      { kind: 'hotspot', id: 'h-outside', ndcX: 0.5, ndcY: 0.5, distanceMeters: 1.0, visible: true },
    ];
    // Uninspected hotspot wins over open portal and locked portal even when slightly off-center
    expect(pickReticleTarget(candidates)?.id).toBe('h-fresh');
    // Without uninspected hotspot, open portal wins over inspected hotspot and locked portal
    expect(pickReticleTarget(candidates.filter((c) => c.id !== 'h-fresh'))?.id).toBe('p-open');
    // Without open portal, inspected hotspot beats locked portal
    expect(
      pickReticleTarget(candidates.filter((c) => c.id !== 'h-fresh' && c.id !== 'p-open'))?.id,
    ).toBe('h-inspected');
    // Tie-breakers: angular offset -> distance -> lexicographic id (including non-finite distance)
    expect(
      pickReticleTarget([
        { kind: 'portal', id: 'z-exit', ndcX: 0.02, ndcY: 0, distanceMeters: 2.0, visible: true },
        { kind: 'portal', id: 'a-exit', ndcX: 0.02, ndcY: 0, distanceMeters: 2.0, visible: true },
        { kind: 'portal', id: 'far-exit', ndcX: 0.02, ndcY: 0, distanceMeters: NaN, visible: true },
      ])?.id,
    ).toBe('a-exit');
    expect(
      pickReticleTarget([
        { kind: 'portal', id: 'p2', ndcX: 0.02, ndcY: 0, distanceMeters: 5.0, visible: true },
        { kind: 'portal', id: 'p1', ndcX: 0.02, ndcY: 0, distanceMeters: 1.8, visible: true },
      ])?.id,
    ).toBe('p1');
    expect(pickReticleTarget([], NaN)).toBeNull();
  });

  it('computes HiDPI aspect-preserving WebGL2 backing sizes with desktop/mobile pixel caps and collapsed guards', () => {
    // Hidden / collapsed / invalid CSS dimensions return null
    expect(computeSplatCanvasBackingSize(0, 720, 2)).toBeNull();
    expect(computeSplatCanvasBackingSize(1280, 1, 2)).toBeNull();
    expect(computeSplatCanvasBackingSize(NaN, 720, 2)).toBeNull();
    expect(computeSplatCanvasBackingSize(-100, 720, 2)).toBeNull();

    // Standard 1x desktop & 2x Retina under cap
    expect(computeSplatCanvasBackingSize(1280, 720, 1, DESKTOP_MAX_CANVAS_PIXELS)).toEqual({
      width: 1280,
      height: 720,
      cssWidth: 1280,
      cssHeight: 720,
      effectiveDpr: 1,
    });
    expect(computeSplatCanvasBackingSize(960, 540, 2, DESKTOP_MAX_CANVAS_PIXELS)).toEqual({
      width: 1920,
      height: 1080,
      cssWidth: 960,
      cssHeight: 540,
      effectiveDpr: 2,
    });

    // DPR clamped to [1, 2]: dpr=3 mobile portrait stays sharp & under 1.5M px mobile cap
    const mobilePortrait = computeSplatCanvasBackingSize(390, 700, 3, MOBILE_MAX_CANVAS_PIXELS)!;
    expect(mobilePortrait.width).toBe(780);
    expect(mobilePortrait.height).toBe(1400);
    expect(mobilePortrait.width * mobilePortrait.height).toBeLessThanOrEqual(MOBILE_MAX_CANVAS_PIXELS);
    expect(Math.abs(mobilePortrait.width / mobilePortrait.height - 390 / 700)).toBeLessThan(0.005);

    // Over-budget 4K desktop uniformly scales down while preserving exact aspect ratio
    const desktop4k = computeSplatCanvasBackingSize(2560, 1440, 2, DESKTOP_MAX_CANVAS_PIXELS)!;
    expect(desktop4k.width * desktop4k.height).toBeLessThanOrEqual(DESKTOP_MAX_CANVAS_PIXELS);
    expect(desktop4k.width).toBe(2560);
    expect(desktop4k.height).toBe(1440);
    expect(Math.abs(desktop4k.width / desktop4k.height - 2560 / 1440)).toBeLessThan(0.005);

    // Non-16:9 ultrawide over cap preserves aspect ratio uniformly
    const ultrawide = computeSplatCanvasBackingSize(2100, 900, 2, DESKTOP_MAX_CANVAS_PIXELS)!;
    expect(ultrawide.width * ultrawide.height).toBeLessThanOrEqual(DESKTOP_MAX_CANVAS_PIXELS);
    expect(Math.abs(ultrawide.width / ultrawide.height - 2100 / 900)).toBeLessThan(0.005);

    // Invalid dpr / maxPixels fall back cleanly
    const fallback = computeSplatCanvasBackingSize(800, 600, NaN, NaN)!;
    expect(fallback.width).toBe(800);
    expect(fallback.height).toBe(600);
  });
});

describe('Zero-jsdom SVG Town Map renderer (src/player/town-map.ts)', () => {
  interface MockSvgEl extends SvgNodeLike<MockSvgEl> {
    ns: string;
    tag: string;
    attrs: Record<string, string>;
    children: MockSvgEl[];
  }

  function makeMockSvg(ns: string, tag: string): MockSvgEl {
    const node: MockSvgEl = {
      ns,
      tag,
      attrs: {},
      children: [],
      textContent: '',
      setAttribute(k: string, v: string) {
        node.attrs[k] = v;
      },
      appendChild(c: MockSvgEl) {
        node.children.push(c);
        return c;
      },
    };
    return node;
  }

  it('builds fog-of-war models (including missing graphRect & reverse bidirectional exits) and renders exact SVG DOM via ElementFactory', () => {
    const town = createStarterTownProject('Lantern Harbor');
    const r0 = town.rooms[0]!;
    const r1 = {
      ...town.rooms[1]!,
      name: 'Grand Cloister Sanctuary Hall',
      graphRect: undefined as unknown as typeof r0.graphRect,
    };
    const r2 = { ...town.rooms[2]!, name: 'Short Crypt' };
    const exits = [
      {
        id: 'e-locked',
        fromRoomId: r0.id,
        toRoomId: r1.id,
        bidirectional: true,
        kind: 'door' as const,
        visualPortalPrompt: 'door',
        transitionLabel: 'To Hall',
        requiresFlag: 'brass_key',
      },
      {
        id: 'e-reverse',
        fromRoomId: r2.id,
        toRoomId: r0.id,
        bidirectional: true,
        kind: 'stairs' as const,
        visualPortalPrompt: 'stairs',
        transitionLabel: 'To Crypt',
      },
    ];

    // Empty visited set handles non-finite min/max gracefully
    const emptyModel = buildTownMapModel({ rooms: [r0], exits: [] }, new Set(), r0.id, new Set());
    expect(emptyModel.nodes).toEqual([]);
    expect(emptyModel.viewBox).toBe('-76 -76 220 152');

    // Visited r0 + r1 reveals r2 via bidirectional incoming exit and renders locked/unlocked edges + truncated long label
    const model = buildTownMapModel(
      { rooms: [r0, r1, r2], exits },
      new Set([r0.id, r1.id]),
      r0.id,
      new Set(),
    );
    expect(model.nodes.find((n) => n.id === r2.id)).toMatchObject({ state: 'neighbor', label: '?' });

    const hostChildren: MockSvgEl[] = [];
    const host = {
      textContent: 'stale' as string | null,
      appendChild(c: MockSvgEl) {
        hostChildren.push(c);
        return c;
      },
    };
    renderTownMapSvg(host, model, makeMockSvg);

    expect(host.textContent).toBe('');
    expect(hostChildren).toHaveLength(1);
    const svg = hostChildren[0]!;
    expect(svg.ns).toBe('http://www.w3.org/2000/svg');
    expect(svg.tag).toBe('svg');
    expect(svg.attrs.role).toBe('img');
    expect(svg.attrs['aria-label']).toContain('3 discovered or adjacent rooms');

    const lines = svg.children.filter((c) => c.tag === 'line');
    expect(lines).toHaveLength(2);
    expect(lines.some((l) => l.attrs.class === 'map-edge locked')).toBe(true);
    expect(lines.some((l) => l.attrs.class === 'map-edge')).toBe(true);

    const groups = svg.children.filter((c) => c.tag === 'g');
    expect(groups).toHaveLength(3);
    const labels = groups.map((g) => g.children.find((c) => c.tag === 'text')?.textContent);
    expect(labels).toContain('Grand Cloiste…');
    expect(labels).toContain('?');

    // Exercise default document.createElementNS path cleanly without jsdom
    stubGlobal('document', {
      createElementNS: (ns: string, tag: string) => makeMockSvg(ns, tag),
    });
    const defaultHostChildren: MockSvgEl[] = [];
    renderTownMapSvg(
      {
        textContent: null,
        appendChild(c: unknown) {
          defaultHostChildren.push(c as MockSvgEl);
          return c;
        },
      } as unknown as HTMLElement,
      model,
    );
    expect(defaultHostChildren).toHaveLength(1);
    expect(defaultHostChildren[0]!.tag).toBe('svg');
  });
});

describe('SplatWorkerDecoderPool & scheduleNeighborPrefetch (src/client/splat-worker-cache.ts)', () => {
  const samplePly = generateSyntheticChapelSplatPly(7);

  it('falls back cleanly to in-thread decodeSplatBytes when Worker is absent or origin is opaque null', async () => {
    vi.resetModules();
    stubGlobal('Worker', undefined);
    let mod = await import('../src/client/splat-worker-cache.js');
    const cloud = await mod.decodeSplatOffThread(samplePly, 'ply', { maxSplats: 128 });
    expect(cloud.count).toBeGreaterThan(0);
    expect(cloud.count).toBeLessThanOrEqual(128);

    // Opaque sandboxed iframe (window.origin === 'null'): skips Worker construction cleanly
    vi.resetModules();
    let constructed = false;
    stubGlobal('window', { origin: 'null' });
    stubGlobal(
      'Worker',
      class OpaqueGuardWorker {
        constructor() {
          constructed = true;
        }
      },
    );
    mod = await import('../src/client/splat-worker-cache.js');
    const opaqueCloud = await mod.decodeSplatOffThread(samplePly, 'ply', { maxSplats: 64 });
    expect(constructed).toBe(false);
    expect(opaqueCloud.count).toBeGreaterThan(0);
    expect(opaqueCloud.count).toBeLessThanOrEqual(64);
  });

  it('handles happy Worker transferable decode, unknown message IDs, and ok:false worker rejections', async () => {
    vi.resetModules();
    let behavior: 'ok' | 'err' = 'ok';
    const workers: MockWorker[] = [];

    class MockWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: { message?: string }) => void) | null = null;
      terminated = false;
      constructor() {
        workers.push(this);
      }
      postMessage(req: { id: number }) {
        queueMicrotask(() => {
          // Unknown ID is silently ignored
          this.onmessage?.({ data: { id: 99999, ok: true, cloud: {} } } as MessageEvent);
          if (behavior === 'ok') {
            this.onmessage?.({
              data: {
                id: req.id,
                ok: true,
                cloud: {
                  format: 'ply',
                  count: 2,
                  positions: new Float32Array(6),
                  scales: new Float32Array(6),
                  rotations: new Float32Array(8),
                  colors: new Uint8Array(8),
                  boundsMin: [0, 0, 0],
                  boundsMax: [1, 1, 1],
                },
              },
            } as MessageEvent);
          } else {
            this.onmessage?.({
              data: { id: req.id, ok: false, error: 'Malformed splat body' },
            } as MessageEvent);
          }
        });
      }
      terminate() {
        this.terminated = true;
      }
    }

    stubGlobal('Worker', MockWorker);
    const mod = await import('../src/client/splat-worker-cache.js');
    const okCloud = await mod.decodeSplatOffThread(samplePly, 'ply');
    expect(okCloud.count).toBe(2);
    expect(workers[0]?.terminated).toBe(false);

    // Reuses the same worker; ok:false rejects without poisoning the pool
    behavior = 'err';
    await expect(mod.decodeSplatOffThread(samplePly, 'ply')).rejects.toThrow(/Malformed splat body/);
  });

  it('recovers transparently via in-thread fallback on Worker ctor throw, postMessage throw, and async onerror', async () => {
    // 1. Constructor throws
    vi.resetModules();
    stubGlobal(
      'Worker',
      class ThrowingCtorWorker {
        constructor() {
          throw new Error('Workers blocked by sandbox');
        }
      },
    );
    let mod = await import('../src/client/splat-worker-cache.js');
    const c1 = await mod.decodeSplatOffThread(samplePly, 'ply', { maxSplats: 64 });
    expect(c1.count).toBeGreaterThan(0);

    // 2. postMessage throws
    vi.resetModules();
    let terminatedOnPost = false;
    stubGlobal(
      'Worker',
      class PostThrowWorker {
        onmessage = null;
        onerror = null;
        postMessage() {
          throw new Error('DataCloneError');
        }
        terminate() {
          terminatedOnPost = true;
        }
      },
    );
    mod = await import('../src/client/splat-worker-cache.js');
    const c2 = await mod.decodeSplatOffThread(samplePly, 'ply', { maxSplats: 64 });
    expect(terminatedOnPost).toBe(true);
    expect(c2.count).toBeGreaterThan(0);

    // 3. Async worker.onerror fires (CSP / iframe WebView block)
    vi.resetModules();
    let terminatedOnErr = false;
    stubGlobal(
      'Worker',
      class AsyncErrorWorker {
        onmessage = null;
        onerror: ((ev: { message?: string }) => void) | null = null;
        postMessage() {
          queueMicrotask(() => {
            this.onerror?.({ message: '' });
          });
        }
        terminate() {
          terminatedOnErr = true;
        }
      },
    );
    mod = await import('../src/client/splat-worker-cache.js');
    const c3 = await mod.decodeSplatOffThread(samplePly, 'ply', { maxSplats: 64 });
    expect(terminatedOnErr).toBe(true);
    expect(c3.count).toBeGreaterThan(0);
  });

  it('schedules and cancels neighbor prefetch via both requestIdleCallback and setTimeout fallback', async () => {
    const mod = await import('../src/client/splat-worker-cache.js');

    // setTimeout fallback: cancel prevents execution, uncancelled fires
    stubGlobal('window', undefined);
    let ranFallback = 0;
    const cancel1 = mod.scheduleNeighborPrefetch(() => {
      ranFallback++;
    }, 10);
    cancel1();
    await new Promise((r) => setTimeout(r, 25));
    expect(ranFallback).toBe(0);

    mod.scheduleNeighborPrefetch(() => {
      ranFallback++;
    }, 5);
    await new Promise((r) => setTimeout(r, 25));
    expect(ranFallback).toBe(1);

    // requestIdleCallback path
    let idleCb: (() => void) | null = null;
    let cancelledHandle: number | null = null;
    stubGlobal('window', {
      requestIdleCallback: (cb: () => void) => {
        idleCb = cb;
        return 77;
      },
      cancelIdleCallback: (h: number) => {
        cancelledHandle = h;
      },
    });
    let ranIdle = 0;
    const cancelIdle = mod.scheduleNeighborPrefetch(() => {
      ranIdle++;
    }, 50);
    expect(idleCb).not.toBeNull();
    idleCb!();
    expect(ranIdle).toBe(1);
    cancelIdle();
    expect(cancelledHandle).toBe(77);
  });
});

describe('LocalFoleySynth edge guards, 0.35s ramps, suspended resume, and dispose resilience', () => {
  it('resumes suspended AudioContext, ignores cues while muted, enforces 0.35s ramps and <=0.14 gain, and tolerates stop() throw', () => {
    let resumeCalls = 0;
    let sourceStarts = 0;
    let oscCreated = 0;
    const linearRamps: Array<{ name: string; target: number; endTime: number }> = [];

    const makeParam = (name: string, init = 0) => ({
      value: init,
      cancelScheduledValues: () => {},
      setValueAtTime: () => {},
      linearRampToValueAtTime: (target: number, endTime: number) => {
        linearRamps.push({ name, target, endTime });
      },
      exponentialRampToValueAtTime: () => {},
    });

    class SuspendedStubAudioContext {
      sampleRate = 8000;
      currentTime = 2.0;
      state = 'suspended';
      destination = {};
      resume() {
        resumeCalls++;
        this.state = 'running';
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createGain() {
        return { gain: makeParam('gain', 0), connect: () => {} };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: makeParam('freq', 340),
          Q: makeParam('q', 1.1),
          connect: () => {},
        };
      }
      createBuffer(_ch: number, len: number) {
        const arr = new Float32Array(len);
        return { getChannelData: () => arr };
      }
      createBufferSource() {
        return {
          buffer: null,
          loop: false,
          connect: () => {},
          start: () => {
            sourceStarts++;
          },
          stop: () => {
            throw new Error('Already stopped');
          },
        };
      }
      createOscillator() {
        oscCreated++;
        return {
          type: 'sine',
          frequency: makeParam('oscFreq', 100),
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
    }

    stubGlobal('AudioContext', SuspendedStubAudioContext);

    const synth = new LocalFoleySynth();
    // Muted calls are strict no-ops
    synth.playFootstep();
    synth.playThresholdLatch();
    synth.playLockedLatch();
    synth.playInspectChime();
    expect(oscCreated).toBe(0);

    // Unmuting boots ambient once and calls resume() on suspended context
    synth.setMuted(false);
    synth.setMuted(false);
    expect(resumeCalls).toBe(1);
    expect(sourceStarts).toBe(1);

    // Profile change ramps over exact 0.35 s (2.0 -> 2.35) and caps gain <= 0.14
    linearRamps.length = 0;
    synth.setAcousticProfile('hearth');
    expect(linearRamps.some((r) => r.name === 'freq' && r.target === 240 && r.endTime === 2.35)).toBe(true);
    expect(linearRamps.some((r) => r.name === 'q' && r.target === 1.8 && r.endTime === 2.35)).toBe(true);
    expect(
      linearRamps.some((r) => r.name === 'gain' && r.target === 0.13 && r.endTime === 2.35),
    ).toBe(true);

    // Profile change while muted still ramps filter but does NOT unmute master gain
    synth.setMuted(true);
    linearRamps.length = 0;
    synth.setAcousticProfile('crypt');
    expect(linearRamps.some((r) => r.name === 'freq' && r.target === 155)).toBe(true);
    expect(linearRamps.some((r) => r.name === 'gain')).toBe(false);

    // Dispose swallows stop() throw cleanly
    expect(() => synth.dispose()).not.toThrow();
  });
});

describe('StageClient binary/JSON/PCM16 jitter buffer & StrictMode disposal (src/client/stage-client.ts)', () => {
  interface MockWsInstance {
    url: string;
    binaryType: string;
    readyState: number;
    sent: string[];
    closed: boolean;
    throwOnClose: boolean;
    onopen: (() => void) | null;
    onclose: (() => void) | null;
    onmessage: ((ev: { data: unknown }) => void) | null;
    send(data: string): void;
    close(): void;
  }

  function installStageMocks(protocol: 'http:' | 'https:' = 'http:') {
    const sockets: MockWsInstance[] = [];

    class MockWebSocket implements MockWsInstance {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      url: string;
      binaryType = 'blob';
      readyState = MockWebSocket.CONNECTING;
      sent: string[] = [];
      closed = false;
      throwOnClose = false;
      onopen: (() => void) | null = null;
      onclose: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;

      constructor(url: string) {
        this.url = url;
        sockets.push(this);
      }

      send(data: string): void {
        this.sent.push(data);
      }

      close(): void {
        this.closed = true;
        this.readyState = MockWebSocket.CLOSED;
        if (this.throwOnClose) {
          throw new Error('socket already closed');
        }
      }
    }

    const scheduledBuffers: Array<{ startTime: number; left: Float32Array; right: Float32Array }> = [];
    let audioResumeCalls = 0;
    let audioCloseCalls = 0;
    let mockAudioTime = 10.0;

    class MockPcmAudioContext {
      state = 'suspended';
      destination = {};
      get currentTime() {
        return mockAudioTime;
      }
      resume() {
        audioResumeCalls++;
        this.state = 'running';
        return Promise.resolve();
      }
      close() {
        audioCloseCalls++;
        return Promise.resolve();
      }
      createBuffer(_channels: number, length: number, sampleRate: number) {
        const ch0 = new Float32Array(length);
        const ch1 = new Float32Array(length);
        return {
          duration: length / sampleRate,
          getChannelData(idx: number) {
            return idx === 0 ? ch0 : ch1;
          },
        };
      }
      createBufferSource() {
        let buf: { getChannelData(i: number): Float32Array } | null = null;
        return {
          set buffer(b: { getChannelData(i: number): Float32Array } | null) {
            buf = b;
          },
          get buffer() {
            return buf;
          },
          connect() {},
          start(when: number) {
            if (buf) {
              scheduledBuffers.push({
                startTime: when,
                left: new Float32Array(buf.getChannelData(0)),
                right: new Float32Array(buf.getChannelData(1)),
              });
            }
          },
        };
      }
    }

    stubGlobal('window', { location: { protocol, host: '127.0.0.1:4310' } });
    stubGlobal('WebSocket', MockWebSocket);
    stubGlobal('AudioContext', MockPcmAudioContext);

    return {
      sockets,
      scheduledBuffers,
      getAudioStats: () => ({ audioResumeCalls, audioCloseCalls }),
      setAudioTime: (t: number) => {
        mockAudioTime = t;
      },
    };
  }

  function makePcm16Packet(leftInt16: number, rightInt16: number, frames = 2): ArrayBuffer {
    const out = new Uint8Array(1 + frames * 4);
    out[0] = STAGE_BIN_PCM16;
    const dv = new DataView(out.buffer, 1);
    for (let i = 0; i < frames; i++) {
      dv.setInt16(i * 4, leftInt16, true);
      dv.setInt16(i * 4 + 2, rightInt16, true);
    }
    return out.buffer;
  }

  it('wires CSRF URL, JSON dispatch, 0x01 JPEG drop-while-decoding backpressure, and 6-chunk 0x02 PCM jitter buffer', async () => {
    const env = installStageMocks('http:');
    const messages: ServerStageMessage[] = [];
    const bitmaps: Array<{ id: number; closed: boolean }> = [];
    const connEvents: boolean[] = [];

    let resolveFirstBmp!: (bmp: unknown) => void;
    let decodeCallCount = 0;
    stubGlobal('createImageBitmap', () => {
      decodeCallCount++;
      const callNum = decodeCallCount;
      if (callNum === 1) {
        return new Promise((res) => {
          resolveFirstBmp = res;
        });
      }
      if (callNum === 2) {
        return Promise.reject(new Error('corrupt jpeg'));
      }
      const bmp = { id: callNum, closed: false, close() { bmp.closed = true; } };
      return Promise.resolve(bmp);
    });

    const client = new StageClient('tok+1/2', {
      onServerMessage: (m) => messages.push(m),
      onVideoBitmap: (b) => bitmaps.push(b as unknown as { id: number; closed: boolean }),
      onConnectionChange: (c) => connEvents.push(c),
    });

    // send() before OPEN returns false; duplicate connect() is ignored
    expect(client.send({ type: 'stage.freeze', reason: 'user_freeze' })).toBe(false);
    client.connect();
    client.connect();
    expect(env.sockets).toHaveLength(1);
    const ws = env.sockets[0]!;
    expect(ws.url).toBe('ws://127.0.0.1:4310/api/stage?token=tok%2B1%2F2');
    expect(ws.binaryType).toBe('arraybuffer');

    ws.readyState = 1; // OPEN
    ws.onopen?.();
    expect(connEvents).toEqual([true]);
    expect(client.send({ type: 'stage.freeze', reason: 'user_freeze' })).toBe(true);
    expect(ws.sent).toHaveLength(1);

    // JSON messages + malformed JSON ignored safely
    ws.onmessage?.({ data: '{invalid-json' });
    ws.onmessage?.({ data: JSON.stringify({ type: 'stage.error', code: 'E', message: 'm' }) });
    expect(messages).toHaveLength(1);

    // 0x01 JPEG backpressure: second packet while decodingFrame===true is dropped!
    const jpegPacket = new Uint8Array([STAGE_BIN_JPEG, 0xff, 0xd8, 0xff, 0xd9]).buffer;
    ws.onmessage?.({ data: jpegPacket });
    ws.onmessage?.({ data: jpegPacket });
    expect(decodeCallCount).toBe(1);
    const bmp1 = { id: 1, closed: false, close() { bmp1.closed = true; } };
    resolveFirstBmp(bmp1);
    await new Promise((r) => setTimeout(r, 0));
    expect(bitmaps).toHaveLength(1);
    expect(bitmaps[0]!.id).toBe(1);

    // Decoding failure resets decodingFrame so subsequent frames decode cleanly
    ws.onmessage?.({ data: jpegPacket });
    await new Promise((r) => setTimeout(r, 0));
    ws.onmessage?.({ data: jpegPacket });
    await new Promise((r) => setTimeout(r, 0));
    expect(decodeCallCount).toBe(3);
    expect(bitmaps).toHaveLength(2);

    // 0x02 PCM jitter buffer: <4 bytes ignored, 5 chunks buffered, 6th chunk primes & flushes all 6!
    ws.onmessage?.({ data: new Uint8Array([STAGE_BIN_PCM16, 0, 1]).buffer });
    const pcmChunk = makePcm16Packet(16384, -16384, 4);
    for (let i = 0; i < 5; i++) {
      ws.onmessage?.({ data: pcmChunk });
    }
    expect(env.scheduledBuffers).toHaveLength(0);
    ws.onmessage?.({ data: pcmChunk });
    expect(env.scheduledBuffers).toHaveLength(6);
    expect(env.getAudioStats().audioResumeCalls).toBe(1);
    expect(env.scheduledBuffers[0]!.left[0]).toBeCloseTo(0.5, 4);
    expect(env.scheduledBuffers[0]!.right[0]).toBeCloseTo(-0.5, 4);

    // 7th chunk schedules immediately; advancing AudioContext clock past nextPlayTime re-clamps forward
    env.setAudioTime(25.0);
    ws.onmessage?.({ data: pcmChunk });
    expect(env.scheduledBuffers).toHaveLength(7);
    expect(env.scheduledBuffers[6]!.startTime).toBeCloseTo(25.02, 4);

    // stage.frozen resets prebuffer; mute suppresses playback
    ws.onmessage?.({ data: JSON.stringify({ type: 'stage.frozen' }) });
    client.setNativeAudioMuted(true);
    ws.onmessage?.({ data: pcmChunk });
    expect(env.scheduledBuffers).toHaveLength(7);
    client.setNativeAudioMuted(false);

    // onclose notifies false
    ws.onclose?.();
    expect(connEvents).toEqual([true, false]);

    client.dispose();
    expect(env.getAudioStats().audioCloseCalls).toBe(1);
  });

  it('uses wss:// on https:, closes late StrictMode handshakes on dispose, and closes in-flight bitmaps', async () => {
    const env = installStageMocks('https:');
    const connEvents: boolean[] = [];
    const bitmaps: unknown[] = [];
    const messages: ServerStageMessage[] = [];

    let resolveLateBmp!: (bmp: unknown) => void;
    stubGlobal(
      'createImageBitmap',
      () =>
        new Promise((res) => {
          resolveLateBmp = res;
        }),
    );

    const client = new StageClient('sec', {
      onServerMessage: (m) => messages.push(m),
      onVideoBitmap: (b) => bitmaps.push(b),
      onConnectionChange: (c) => connEvents.push(c),
    });

    client.connect();
    const ws = env.sockets[0]!;
    expect(ws.url).toBe('wss://127.0.0.1:4310/api/stage?token=sec');

    // Start an in-flight JPEG decode before unmounting
    ws.onmessage?.({ data: new Uint8Array([STAGE_BIN_JPEG, 0xff, 0xd8]).buffer });

    // StrictMode unmount while handshake is still CONNECTING (even if ws.close() throws)
    ws.throwOnClose = true;
    client.dispose();
    ws.throwOnClose = false;

    // Late onopen / onmessage / onclose after dispose must NOT fire callbacks; late onopen closes ws
    ws.closed = false;
    ws.onopen?.();
    expect(ws.closed).toBe(true);
    ws.onmessage?.({ data: JSON.stringify({ type: 'stage.error', code: 'LATE', message: 'ignored' }) });
    ws.onclose?.();

    // In-flight ImageBitmap resolves after dispose -> immediately .close()d, never delivered
    let closedLate = false;
    resolveLateBmp({ close() { closedLate = true; } });
    await new Promise((r) => setTimeout(r, 0));

    expect(closedLate).toBe(true);
    expect(connEvents).toEqual([]);
    expect(messages).toEqual([]);
    expect(bitmaps).toEqual([]);
  });
});
