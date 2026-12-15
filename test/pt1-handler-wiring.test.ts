// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pt1-handler-wiring.test.ts
// Regression tests for PT1 Handler & Backend-Wiring findings (HW-01..HW-06):
// - HW-06: Bounded AbortSignal timeouts (REQUEST_TIMEOUT) & caller signal composition in src/client/api.ts
// - HW-01: Mounted <App /> & <AnchorsTab /> anchor upload error toast & zero unhandled rejections
// - HW-02: Mounted Anchor & Splat Remove in-flight disablement (disabled + aria-busy) & error toast
// - HW-03: Mounted Export Phase 2 Split busy guard/error toast & Select World Project dirty confirm/error toast
// - HW-04: Mounted Create New Room/Town modal synchronous double-submit guard on POST /api/projects
// - HW-05: Mounted Worker Probe manual Re-probe :8090 error surfacing & Copy Launch Cmd clipboard error toast

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  DEFAULT_BINARY_TIMEOUT_MS,
  DEFAULT_JSON_TIMEOUT_MS,
  downloadEngineZip,
  downloadPlayerZip,
  downloadProjectBundle,
  fetchBootstrap,
  fetchRoomSplatBytes,
  importProjectBundleBytes,
  importRoomPoses,
  loadRpgCheckpoint,
  requestJson,
  uploadDialogueNodeVoice,
  uploadHotspotSprite,
  uploadOccupantSprite,
  uploadRoomSplat,
  type BootstrapResponse,
  type ProjectBundleResponse,
  type ProjectSummary,
} from '../src/client/api.js';
import { compileRoomSeed, lintWorldSeed, measureWorldSetupWireBytes } from '../src/shared/prompt-compiler.js';
import { createStarterTownProject, type AnchorImageRef, type BakedSplatRef, type WalkWorldProject } from '../src/shared/schema.js';

// ---------------------------------------------------------------------------
// Minimal zero-jsdom W3C DOM harness for mounting real React 19 Fiber trees
// ---------------------------------------------------------------------------

class MiniTextNode {
  readonly nodeType = 3;
  parentNode: MiniElement | null = null;
  ownerDocument: MiniDocument;
  data: string;
  nodeValue: string;

  constructor(text: string, doc: MiniDocument) {
    this.data = String(text);
    this.nodeValue = String(text);
    this.ownerDocument = doc;
  }

  get nextSibling(): MiniChildNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get textContent(): string {
    return this.nodeValue;
  }

  set textContent(val: string) {
    const str = String(val ?? '');
    this.data = str;
    this.nodeValue = str;
  }
}

class MiniCommentNode {
  readonly nodeType = 8;
  parentNode: MiniElement | null = null;
  ownerDocument: MiniDocument;
  data: string;
  nodeValue: string;

  constructor(text: string, doc: MiniDocument) {
    this.data = String(text);
    this.nodeValue = String(text);
    this.ownerDocument = doc;
  }

  get nextSibling(): MiniChildNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get textContent(): string {
    return '';
  }
}

type MiniChildNode = MiniElement | MiniTextNode | MiniCommentNode;

class MiniElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly nodeName: string;
  readonly namespaceURI: string;
  readonly ownerDocument: MiniDocument;
  parentNode: MiniElement | null = null;
  childNodes: MiniChildNode[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  style: Record<string, string> = {};
  disabled = false;
  checked = false;
  private _selected = false;
  defaultSelected = false;
  type = '';
  className = '';
  id = '';
  private _value = '';
  files: File[] | null = null;

  constructor(tagName: string, doc: MiniDocument, ns = 'http://www.w3.org/1999/xhtml') {
    this.tagName = ns.includes('svg') ? tagName : tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = doc;
    this.namespaceURI = ns;
  }

  get selected(): boolean {
    return this._selected;
  }

  set selected(v: boolean) {
    const next = Boolean(v);
    this._selected = next;
    if (next && this.tagName === 'OPTION' && this.parentNode?.tagName === 'SELECT') {
      for (const sibling of this.parentNode.options) {
        if (sibling !== this) sibling._selected = false;
      }
    }
  }

  get options(): MiniElement[] {
    return this.childNodes.filter(
      (c): c is MiniElement => c instanceof MiniElement && c.tagName === 'OPTION',
    );
  }

  get value(): string {
    if (this.tagName === 'SELECT') {
      const sel = this.options.find((o) => o.selected);
      if (sel) return sel.value;
    }
    return this._value;
  }

  set value(v: string) {
    const str = String(v ?? '');
    this._value = str;
    if (this.tagName === 'SELECT') {
      for (const opt of this.options) {
        opt.selected = opt.value === str;
      }
    }
  }

  get firstChild(): MiniChildNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MiniChildNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): MiniChildNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    for (const c of this.childNodes) {
      c.parentNode = null;
    }
    const str = String(v ?? '');
    if (str.length > 0) {
      const textNode = new MiniTextNode(str, this.ownerDocument);
      textNode.parentNode = this;
      this.childNodes = [textNode];
    } else {
      this.childNodes = [];
    }
  }

  setAttribute(name: string, val: string): void {
    const str = String(val);
    this.attributes.set(name, str);
    if (name === 'class') this.className = str;
    if (name === 'id') this.id = str;
    if (name === 'disabled') this.disabled = true;
    if (name === 'value') this._value = str;
    if (name === 'type') this.type = str;
  }

  setAttributeNS(_ns: string | null, name: string, val: string): void {
    this.setAttribute(name, val);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === 'class') this.className = '';
    if (name === 'disabled') this.disabled = false;
  }

  getAttribute(name: string): string | null {
    if (name === 'class' && this.className && !this.attributes.has('class')) {
      return this.className;
    }
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  appendChild<T extends MiniChildNode>(child: T): T {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends MiniChildNode>(child: T, refNode: MiniChildNode | null): T {
    if (!refNode) return this.appendChild(child);
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    const idx = this.childNodes.indexOf(refNode);
    child.parentNode = this;
    if (idx < 0) {
      this.childNodes.push(child);
    } else {
      this.childNodes.splice(idx, 0, child);
    }
    return child;
  }

  removeChild<T extends MiniChildNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove(): void {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  addEventListener(type: string, fn: (...args: unknown[]) => void): void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: (...args: unknown[]) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  focus(): void {
    this.ownerDocument.activeElement = this;
  }

  blur(): void {
    if (this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }

  click(): void {
    const props = getReactProps(this);
    if (!this.disabled && typeof props.onClick === 'function') {
      (props.onClick as (ev: unknown) => void)({
        currentTarget: this,
        target: this,
        preventDefault() {},
        stopPropagation() {},
      });
    }
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0 };
  }

  getContext(kind: string): unknown {
    if (kind === '2d') {
      return {
        fillStyle: '#000',
        strokeStyle: '#000',
        font: '12px sans-serif',
        globalAlpha: 1,
        textAlign: 'left',
        fillRect() {},
        clearRect() {},
        strokeRect() {},
        beginPath() {},
        arc() {},
        fill() {},
        stroke() {},
        moveTo() {},
        lineTo() {},
        save() {},
        restore() {},
        fillText() {},
        drawImage() {},
        createLinearGradient() {
          return { addColorStop() {} };
        },
        createRadialGradient() {
          return { addColorStop() {} };
        },
      };
    }
    return null;
  }

  toDataURL(): string {
    return 'data:image/jpeg;base64,AA==';
  }

  queryAll(predicate: (el: MiniElement) => boolean, acc: MiniElement[] = []): MiniElement[] {
    if (predicate(this)) acc.push(this);
    for (const child of this.childNodes) {
      if (child instanceof MiniElement) {
        child.queryAll(predicate, acc);
      }
    }
    return acc;
  }

  find(predicate: (el: MiniElement) => boolean): MiniElement | null {
    if (predicate(this)) return this;
    for (const child of this.childNodes) {
      if (child instanceof MiniElement) {
        const hit = child.find(predicate);
        if (hit) return hit;
      }
    }
    return null;
  }
}

class MiniDocument {
  readonly nodeType = 9;
  defaultView: unknown = null;
  documentElement: MiniElement;
  body: MiniElement;
  activeElement: MiniElement;
  listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor() {
    this.documentElement = new MiniElement('html', this);
    this.body = new MiniElement('body', this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  createElement(tag: string): MiniElement {
    return new MiniElement(tag, this);
  }

  createElementNS(ns: string, tag: string): MiniElement {
    return new MiniElement(tag, this, ns);
  }

  createTextNode(text: string): MiniTextNode {
    return new MiniTextNode(text, this);
  }

  createComment(text: string): MiniCommentNode {
    return new MiniCommentNode(text, this);
  }

  addEventListener(type: string, fn: (...args: unknown[]) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: (...args: unknown[]) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
}

function getReactProps(el: MiniElement): Record<string, unknown> {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  return key ? ((el as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
}

const savedGlobals = new Map<string, { existed: boolean; value: unknown }>();

function stubGlobal(key: string, value: unknown): void {
  if (!savedGlobals.has(key)) {
    savedGlobals.set(key, {
      existed: Object.prototype.hasOwnProperty.call(globalThis, key),
      value: (globalThis as Record<string, unknown>)[key],
    });
  }
  if (value === undefined) {
    try {
      delete (globalThis as Record<string, unknown>)[key];
    } catch {
      Object.defineProperty(globalThis, key, { value: undefined, configurable: true, writable: true });
    }
  } else {
    try {
      (globalThis as Record<string, unknown>)[key] = value;
    } catch {
      Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    }
  }
}

function makeCompiledBundle(project: WalkWorldProject): ProjectBundleResponse {
  const compiledRooms: ProjectBundleResponse['compiledRooms'] = {};
  for (const r of project.rooms) {
    const seed = compileRoomSeed(project, r.id, { architecturalOnly: false });
    const architecturalSeed = compileRoomSeed(project, r.id, { architecturalOnly: true });
    compiledRooms[r.id] = {
      seed,
      architecturalSeed,
      lint: lintWorldSeed(seed),
      wireBytes: measureWorldSetupWireBytes(seed),
      wireBytesWithAnchor: measureWorldSetupWireBytes(seed),
    };
  }
  return { project, compiledRooms };
}

function makeSummary(project: WalkWorldProject): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    genre: project.genre,
    roomCount: project.rooms.length,
    anchoredRoomCount: project.rooms.filter((r) => Boolean(r.neural.canonicalAnchor)).length,
    exitCount: project.exits.length,
    buildingCount: project.districts.length,
    updatedAt: '2026-12-15T00:00:00.000Z',
    importedFromWorldForge: false,
  };
}

function makeBootstrapResponse(): BootstrapResponse {
  return {
    appName: 'Charter Worlds',
    phase: '1.0.0-rc.1',
    csrfToken: 'csrf-pt1-test-token',
    stageWsPath: '/api/stage',
    defaultOpenSourceWorkerUrl: 'ws://127.0.0.1:8090',
    genie4Configured: false,
    genie4SdkInstalled: false,
    limits: {
      anchorMaxBytes: 44_000,
      webrtcSctpMaxBytes: 65_536,
      splatMaxBytes: 268_435_456,
    },
    backend: {
      providerId: 'stub',
      paradigm: 'stub',
      renderSurfaceKind: 'canvas-frames',
      requiresSeedImage: false,
      supportsMidSessionTextSteering: false,
      supportsCausalPromptRules: false,
      supportsContinuousMouseYawPitch: false,
      nativeAudioOutput: false,
      supportsNativePause: true,
      maxSessionDurationSec: null,
      recommendedBurstSec: null,
      estimatedCostPerSecUsd: 0,
      liveEnabled: false,
    },
    spendSummary: {
      cumulativeActualUsd: 0,
      maxCumulativeSpendUsd: 10,
      rpdToday: 0,
      dailyRpdLimit: 25,
      sessionCount: 0,
    },
  };
}

function makeAnchorRef(slotName: string): AnchorImageRef {
  return {
    relativePath: `anchors/${slotName}.jpg`,
    sha256: 'a'.repeat(64),
    byteLength: 18_400,
    width: 1280,
    height: 720,
    mimeType: 'image/jpeg',
    architecturalOnly: slotName === 'architectural',
    provenance: {
      kind: 'manual-upload',
      capturedAt: '2026-12-15T00:00:00.000Z',
      license: 'MIT',
      commercialUseAllowed: true,
      synthIdWatermarked: false,
    },
  };
}

function makeBakedSplatRef(): BakedSplatRef {
  return {
    relativePath: 'splats/room-0.spz',
    format: 'spz',
    sha256: 'b'.repeat(64),
    byteLength: 65_536,
    gaussianCount: 4096,
    provenance: {
      generatorId: 'manual-upload',
      bakedAt: '2026-12-15T00:00:00.000Z',
      license: 'Apache-2.0',
      commercialUseAllowed: true,
    },
  };
}

function jsonResponse(status: number, body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(extraHeaders ?? {}),
    },
  });
}

async function flushMicrotasks(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

let unhandledRejections: unknown[] = [];
const onUnhandledRejection = (reason: unknown) => {
  unhandledRejections.push(reason);
};

beforeEach(() => {
  unhandledRejections = [];
  process.on('unhandledRejection', onUnhandledRejection);
});

afterEach(() => {
  process.off('unhandledRejection', onUnhandledRejection);
  for (const [key, entry] of savedGlobals.entries()) {
    if (entry.existed) {
      try {
        (globalThis as Record<string, unknown>)[key] = entry.value;
      } catch {
        Object.defineProperty(globalThis, key, {
          value: entry.value,
          configurable: true,
          writable: true,
        });
      }
    } else {
      try {
        delete (globalThis as Record<string, unknown>)[key];
      } catch {
        // ignore non-configurable built-in
      }
    }
  }
  savedGlobals.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. HW-06: Bounded AbortSignal Timeouts & Caller Signal Composition in api.ts
// ---------------------------------------------------------------------------

describe('HW-06 — src/client/api.ts bounded AbortSignal timeouts & caller signal composition', () => {
  it('exposes 30s JSON and 120s binary default ceilings and aborts stalled requestJson calls with REQUEST_TIMEOUT', async () => {
    expect(DEFAULT_JSON_TIMEOUT_MS).toBe(30_000);
    expect(DEFAULT_BINARY_TIMEOUT_MS).toBe(120_000);

    let capturedSignal: AbortSignal | null | undefined;
    stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal;
        return new Promise<Response>(() => {
          // Simulates an indefinitely stalled TCP socket
        });
      }),
    );

    const err = await requestJson('/api/projects/stalled', { timeoutMs: 25 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('REQUEST_TIMEOUT');
    expect((err as ApiError).status).toBe(408);
    expect((err as ApiError).message).toContain('25ms');
    expect(capturedSignal?.aborted).toBe(true);
    expect(unhandledRejections).toEqual([]);
  });

  it('composes caller AbortSignal with timeout signal via AbortSignal.any without mislabeling caller aborts', async () => {
    let capturedSignal: AbortSignal | null | undefined;
    stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new Error('aborted')),
            { once: true },
          );
        });
      }),
    );

    const callerController = new AbortController();
    const customReason = new Error('Author cancelled request');
    const pending = requestJson('/api/projects', {
      timeoutMs: 5_000,
      signal: callerController.signal,
    });

    setTimeout(() => callerController.abort(customReason), 10);

    const caught = await pending.catch((e: unknown) => e);
    expect(caught).toBe(customReason);
    expect(caught).not.toBeInstanceOf(ApiError);
    expect(capturedSignal?.aborted).toBe(true);

    // Pre-aborted caller signal short-circuits before calling fetch
    const fetchSpy = vi.fn();
    stubGlobal('fetch', fetchSpy);
    const preAborted = new AbortController();
    preAborted.abort(new Error('Already aborted'));
    await expect(
      requestJson('/api/projects', { signal: preAborted.signal }),
    ).rejects.toThrow('Already aborted');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('aborts stalled binary archive exports, splat transfers, and checkpoint loads with REQUEST_TIMEOUT', async () => {
    // Also test stalled body streaming (headers returned 200 OK, but resp.blob() hangs mid-stream)
    stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        expect(init?.signal).toBeDefined();
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-bundle-sha256': 'abc' }),
          blob: () => new Promise<Blob>(() => {}),
          arrayBuffer: () => new Promise<ArrayBuffer>(() => {}),
          json: () => new Promise<unknown>(() => {}),
        } as unknown as Response;
      }),
    );

    for (const runCall of [
      () => downloadProjectBundle('chapel-threshold', { timeoutMs: 20 }),
      () => downloadPlayerZip('chapel-threshold', { timeoutMs: 20 }),
      () => downloadEngineZip('chapel-threshold', 'godot', { timeoutMs: 20 }),
      () =>
        fetchRoomSplatBytes('chapel-threshold', 'nave', makeBakedSplatRef(), { timeoutMs: 20 }),
      () =>
        uploadRoomSplat({
          projectId: 'chapel-threshold',
          roomId: 'nave',
          bytes: new Uint8Array([1, 2, 3]),
          timeoutMs: 20,
        }),
      () =>
        uploadOccupantSprite({
          projectId: 'chapel-threshold',
          roomId: 'nave',
          occupantId: 'occ-1',
          bytes: new Uint8Array([1, 2, 3]),
          timeoutMs: 20,
        }),
      () =>
        uploadHotspotSprite({
          projectId: 'chapel-threshold',
          roomId: 'nave',
          interactableId: 'ia-1',
          bytes: new Uint8Array([1, 2, 3]),
          timeoutMs: 20,
        }),
      () =>
        uploadDialogueNodeVoice({
          projectId: 'chapel-threshold',
          dialogueId: 'dlg-1',
          nodeId: 'n-1',
          bytes: new Uint8Array([1, 2, 3]),
          timeoutMs: 20,
        }),
      () =>
        importRoomPoses({
          projectId: 'chapel-threshold',
          roomId: 'nave',
          bytes: new Uint8Array([1, 2, 3]),
          filename: 'images.txt',
          timeoutMs: 20,
        }),
      () => importProjectBundleBytes(new Uint8Array([0x1f, 0x8b]), { timeoutMs: 20 }),
      () => loadRpgCheckpoint('chapel-threshold', { rawJson: '{}' }, { timeoutMs: 20 }),
    ]) {
      const err = await runCall().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe('REQUEST_TIMEOUT');
      expect((err as ApiError).status).toBe(408);
    }

    // Attaches cached CSRF token on mutating requests after fetchBootstrap()
    stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/bootstrap') {
          return jsonResponse(200, makeBootstrapResponse());
        }
        const headers = new Headers(init?.headers);
        expect(headers.get('X-Charter-Token')).toBe('csrf-pt1-test-token');
        return jsonResponse(200, { stopped: true });
      }),
    );
    await fetchBootstrap();
    const res = await requestJson<{ stopped: boolean }>('/api/projects/demo/rpg/stop', {
      method: 'POST',
      body: '{}',
    });
    expect(res.stopped).toBe(true);
    expect(unhandledRejections).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 2. Mounted <App /> & <AnchorsTab /> Contract Tests (HW-01 .. HW-05)
// ---------------------------------------------------------------------------

interface MountedStudioHarness {
  doc: MiniDocument;
  container: MiniElement;
  root: Root;
  confirmMock: ReturnType<typeof vi.fn>;
  clipboardWriteMock: ReturnType<typeof vi.fn>;
  downloads: string[];
  unmount(): Promise<void>;
}

async function mountStudioApp(
  fetchHandler: (url: string, init?: RequestInit) => Promise<Response>,
  opts?: { fileReaderShouldFail?: boolean },
): Promise<MountedStudioHarness> {
  stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const doc = new MiniDocument();
  const confirmMock = vi.fn(() => true);
  const clipboardWriteMock = vi.fn(async (_text: string) => {});
  const downloads: string[] = [];

  const origCreateElement = doc.createElement.bind(doc);
  doc.createElement = (tag: string): MiniElement => {
    const el = origCreateElement(tag);
    if (tag.toLowerCase() === 'a') {
      el.click = () => {
        const dl = (el as unknown as { download?: string }).download;
        if (dl) downloads.push(dl);
      };
    }
    return el;
  };

  class MiniIFrameElement {}

  const win = {
    document: doc,
    location: { protocol: 'http:', host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310' },
    origin: 'http://127.0.0.1:4310',
    devicePixelRatio: 1,
    confirm: confirmMock,
    HTMLIFrameElement: MiniIFrameElement,
    HTMLElement: MiniElement,
    HTMLInputElement: MiniElement,
    HTMLSelectElement: MiniElement,
    HTMLButtonElement: MiniElement,
    HTMLCanvasElement: MiniElement,
    SVGElement: MiniElement,
    Element: MiniElement,
    Node: MiniElement,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  doc.defaultView = win;

  class StubWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    binaryType = 'arraybuffer';
    readyState = StubWebSocket.OPEN;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((ev: unknown) => void) | null = null;
    onerror: (() => void) | null = null;
    send(): void {}
    close(): void {
      this.readyState = StubWebSocket.CLOSED;
    }
  }

  class StubFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(_file: Blob): void {
      queueMicrotask(() => {
        if (opts?.fileReaderShouldFail) {
          this.onerror?.();
        } else {
          this.result = 'data:image/png;base64,iVBORw0KGgo=';
          this.onload?.();
        }
      });
    }
  }

  class StubImage {
    naturalWidth = 1280;
    naturalHeight = 720;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_v: string) {}
  }

  class StubResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }

  stubGlobal('window', win);
  stubGlobal('document', doc);
  stubGlobal('navigator', { clipboard: { writeText: clipboardWriteMock } });
  stubGlobal('HTMLIFrameElement', MiniIFrameElement);
  stubGlobal('HTMLElement', MiniElement);
  stubGlobal('HTMLInputElement', MiniElement);
  stubGlobal('HTMLSelectElement', MiniElement);
  stubGlobal('HTMLButtonElement', MiniElement);
  stubGlobal('HTMLCanvasElement', MiniElement);
  stubGlobal('SVGElement', MiniElement);
  stubGlobal('Element', MiniElement);
  stubGlobal('Node', MiniElement);
  stubGlobal('WebSocket', StubWebSocket);
  stubGlobal('FileReader', StubFileReader);
  stubGlobal('Image', StubImage);
  stubGlobal('ResizeObserver', StubResizeObserver);
  stubGlobal('requestAnimationFrame', () => 1);
  stubGlobal('cancelAnimationFrame', () => {});
  stubGlobal('fetch', vi.fn(fetchHandler));

  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://127.0.0.1:4310/mock');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

  const appModuleUrl = pathToFileURL(resolve(process.cwd(), 'src/client/App.tsx')).href;
  const { App } = (await import(appModuleUrl)) as { App: React.FC };

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as Element);

  await act(async () => {
    root.render(React.createElement(App));
    await flushMicrotasks(10);
  });

  return {
    doc,
    container,
    root,
    confirmMock,
    clipboardWriteMock,
    downloads,
    async unmount() {
      await act(async () => {
        root.unmount();
        await flushMicrotasks(4);
      });
    },
  };
}

function getToastInfo(container: MiniElement): { text: string; tone: string | null } | null {
  const toastEl = container.find(
    (el) => (el.className || '').split(/\s+/).includes('toast'),
  );
  if (!toastEl) return null;
  return {
    text: toastEl.textContent,
    tone: toastEl.getAttribute('data-toast-tone'),
  };
}

function findButtonByText(container: MiniElement, textFragment: string): MiniElement {
  const hit = container.find(
    (el) => el.tagName === 'BUTTON' && el.textContent.includes(textFragment),
  );
  if (!hit) {
    throw new Error(`Button containing "${textFragment}" not found`);
  }
  return hit;
}

function findByAriaLabel(container: MiniElement, label: string): MiniElement {
  const hit = container.find((el) => el.getAttribute('aria-label') === label);
  if (!hit) {
    throw new Error(`Element with aria-label="${label}" not found`);
  }
  return hit;
}

describe('PT1 Studio UI Handler Wiring — Mounted <App /> & <AnchorsTab /> (HW-01..HW-05)', () => {
  it('HW-01 & HW-02: surfaces HTTP 413 anchor upload errors via error toast, and enforces disabled + aria-busy + error toasts on Anchor/Splat Remove', async () => {
    const town = createStarterTownProject('Chapel Threshold');
    town.id = 'chapel-threshold';
    const room0 = town.rooms[0]!;
    const room1 = town.rooms[1]!;
    room0.neural.canonicalAnchor = makeAnchorRef('canonical');
    room0.neural.architecturalAnchor = makeAnchorRef('architectural');
    room0.neural.entryAnchors = { [room1.id]: makeAnchorRef('entry') };
    room0.neural.variantAnchors = { 'occ:none|tod:dusk': makeAnchorRef('variant') };
    room0.neural.bakedSplat = makeBakedSplatRef();

    let anchorUploadCalls = 0;
    let resolveUpload!: (resp: Response) => void;
    let anchorDeleteCalls = 0;
    let resolveAnchorDelete!: (resp: Response) => void;
    let splatDeleteCalls = 0;
    let resolveSplatDelete!: (resp: Response) => void;

    const studio = await mountStudioApp(async (url, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/bootstrap') return jsonResponse(200, makeBootstrapResponse());
      if (url.startsWith('/api/worker/probe')) {
        return jsonResponse(200, {
          online: false,
          busy: false,
          workerUrl: 'ws://127.0.0.1:8090',
          launchCommand: 'python bench/colab/ws_worker.py',
        });
      }
      if (url === '/api/projects' && method === 'GET') {
        return jsonResponse(200, { projects: [makeSummary(town)] });
      }
      if (url === '/api/projects/chapel-threshold' && method === 'GET') {
        return jsonResponse(200, makeCompiledBundle(town));
      }
      if (url.endsWith('/anchor') && method === 'POST') {
        anchorUploadCalls++;
        return new Promise<Response>((res) => {
          resolveUpload = res;
        });
      }
      if (url.includes('/anchor/') && method === 'DELETE') {
        anchorDeleteCalls++;
        return new Promise<Response>((res) => {
          resolveAnchorDelete = res;
        });
      }
      if (url.endsWith('/splat') && method === 'DELETE') {
        splatDeleteCalls++;
        return new Promise<Response>((res) => {
          resolveSplatDelete = res;
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    try {
      // Switch RoomInspector to the Anchors tab
      const anchorsTabBtn = findButtonByText(studio.container, 'Anchors');
      await act(async () => {
        anchorsTabBtn.click();
        await flushMicrotasks();
      });

      // --- HW-01: Trigger Canonical Anchor upload and fail with HTTP 413 PAYLOAD_TOO_LARGE ---
      const canonicalFileInput = findByAriaLabel(
        studio.container,
        'Upload canonical room anchor image',
      );
      const mockFile = new File([new Uint8Array([1, 2, 3, 4])], 'oversized.png', {
        type: 'image/png',
      });
      await act(async () => {
        const props = getReactProps(canonicalFileInput);
        (props.onChange as (ev: unknown) => void)({
          target: { files: [mockFile], value: 'C:\\fakepath\\oversized.png' },
        });
        await flushMicrotasks(8);
      });

      expect(anchorUploadCalls).toBe(1);
      const canonicalDropzone = findButtonByText(studio.container, 'Compressing via sharp');
      expect(canonicalDropzone.disabled).toBe(true);
      expect(canonicalDropzone.getAttribute('aria-busy')).toBe('true');

      await act(async () => {
        resolveUpload(
          jsonResponse(413, {
            error: 'PAYLOAD_TOO_LARGE',
            message: 'Anchor image exceeds 44,000 byte limit',
          }),
        );
        await flushMicrotasks(8);
      });

      const resetDropzone = findButtonByText(
        studio.container,
        'Drop 16:9 concept image or click to upload (Canonical Anchor)',
      );
      expect(resetDropzone.disabled).toBe(false);
      expect(resetDropzone.getAttribute('aria-busy')).toBe('false');
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Anchor upload failed: Anchor image exceeds 44,000 byte limit',
        tone: 'error',
      });
      expect(unhandledRejections).toEqual([]);

      // --- HW-02a: Canonical Anchor Remove disables while DELETE is in-flight, blocks double-click, and toasts HTTP 500 ---
      const removeButtons = studio.container.queryAll(
        (el) => el.tagName === 'BUTTON' && el.textContent === 'Remove',
      );
      expect(removeButtons.length).toBe(3); // Canonical, Architectural, and Splat Remove buttons
      const canonicalRemoveBtn = removeButtons[0]!;

      await act(async () => {
        const props = getReactProps(canonicalRemoveBtn);
        // Simulate rapid double-click before state settles
        (props.onClick as () => void)();
        (props.onClick as () => void)();
        await flushMicrotasks(6);
      });

      expect(anchorDeleteCalls).toBe(1);
      expect(canonicalRemoveBtn.disabled).toBe(true);
      expect(canonicalRemoveBtn.getAttribute('aria-busy')).toBe('true');

      await act(async () => {
        resolveAnchorDelete(
          jsonResponse(500, { error: 'IO_ERROR', message: 'Disk write lock on anchor delete' }),
        );
        await flushMicrotasks(8);
      });

      expect(canonicalRemoveBtn.disabled).toBe(false);
      expect(canonicalRemoveBtn.getAttribute('aria-busy')).toBe('false');
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Remove anchor failed: Disk write lock on anchor delete',
        tone: 'error',
      });

      // --- HW-02b: Baked Splat Remove disables while DELETE is in-flight, blocks double-click, and toasts HTTP 500 ---
      const splatRemoveBtn = removeButtons[2]!;
      await act(async () => {
        const props = getReactProps(splatRemoveBtn);
        (props.onClick as () => void)();
        (props.onClick as () => void)();
        await flushMicrotasks(6);
      });

      expect(splatDeleteCalls).toBe(1);
      expect(splatRemoveBtn.disabled).toBe(true);
      expect(splatRemoveBtn.getAttribute('aria-busy')).toBe('true');

      await act(async () => {
        resolveSplatDelete(
          jsonResponse(500, { error: 'SPLAT_BUSY', message: 'Failed to unlink room splat' }),
        );
        await flushMicrotasks(8);
      });

      expect(splatRemoveBtn.disabled).toBe(false);
      expect(splatRemoveBtn.getAttribute('aria-busy')).toBe('false');
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Remove splat failed: Failed to unlink room splat',
        tone: 'error',
      });
      expect(unhandledRejections).toEqual([]);
    } finally {
      await studio.unmount();
    }
  });

  it('HW-03: guards Export Phase 2 Split against double-click + HTTP 500, and confirms dirty state + surfaces load errors on Select World Project', async () => {
    const townA = createStarterTownProject('Chapel Threshold');
    townA.id = 'chapel-threshold';
    const townB = createStarterTownProject('Lantern Harbor');
    townB.id = 'lantern-harbor';

    let splitCalls = 0;
    let resolveSplit!: (resp: Response) => void;
    let loadTownBCalls = 0;
    let shouldFailTownB = true;

    const studio = await mountStudioApp(async (url, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/bootstrap') return jsonResponse(200, makeBootstrapResponse());
      if (url.startsWith('/api/worker/probe')) {
        return jsonResponse(200, {
          online: false,
          busy: false,
          workerUrl: 'ws://127.0.0.1:8090',
          launchCommand: 'python bench/colab/ws_worker.py',
        });
      }
      if (url === '/api/projects' && method === 'GET') {
        return jsonResponse(200, { projects: [makeSummary(townA), makeSummary(townB)] });
      }
      if (url === '/api/projects/chapel-threshold' && method === 'GET') {
        return jsonResponse(200, makeCompiledBundle(townA));
      }
      if (url === '/api/projects/lantern-harbor' && method === 'GET') {
        loadTownBCalls++;
        if (shouldFailTownB) {
          return jsonResponse(500, {
            error: 'CORRUPT_PROJECT',
            message: 'Failed to read lantern-harbor project.charter.json',
          });
        }
        return jsonResponse(200, makeCompiledBundle(townB));
      }
      if (url === '/api/projects/chapel-threshold/export/split' && method === 'GET') {
        splitCalls++;
        return new Promise<Response>((res) => {
          resolveSplit = res;
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    try {
      // --- HW-03a: Export Phase 2 Split busy guard + HTTP 500 error toast ---
      const splitBtn = findButtonByText(studio.container, 'Export Phase 2 Split');
      await act(async () => {
        const props = getReactProps(splitBtn);
        (props.onClick as () => void)();
        (props.onClick as () => void)();
        await flushMicrotasks(6);
      });

      expect(splitCalls).toBe(1);
      expect(splitBtn.disabled).toBe(true);
      expect(splitBtn.getAttribute('aria-busy')).toBe('true');

      await act(async () => {
        resolveSplit(
          jsonResponse(500, {
            error: 'SPLIT_COMPILE_FAILED',
            message: 'Manifest signing failed during split export',
          }),
        );
        await flushMicrotasks(8);
      });

      expect(splitBtn.disabled).toBe(false);
      expect(splitBtn.getAttribute('aria-busy')).toBe('false');
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Phase 2 split export failed: Manifest signing failed during split export',
        tone: 'error',
      });
      expect(unhandledRejections).toEqual([]);

      // --- HW-03b: Mark project dirty by editing Room Name in SpaceTab (#room-name-input) ---
      const roomNameInput = studio.container.find((el) => el.id === 'room-name-input')!;
      expect(roomNameInput).not.toBeNull();
      await act(async () => {
        const props = getReactProps(roomNameInput);
        (props.onChange as (ev: unknown) => void)({ target: { value: 'Edited Chapel Nave' } });
        await flushMicrotasks();
      });
      // Confirm dirty indicator is active on Save button
      expect(findButtonByText(studio.container, 'Save Changes (Ctrl+S)').disabled).toBe(false);

      // Author cancels dirty confirmation -> switch aborts, select stays pinned to chapel-threshold
      studio.confirmMock.mockReturnValueOnce(false);
      const projectSelect = findByAriaLabel(studio.container, 'Select World Project');
      await act(async () => {
        projectSelect.value = 'lantern-harbor';
        const props = getReactProps(projectSelect);
        (props.onChange as (ev: unknown) => void)({ target: projectSelect });
        await flushMicrotasks(6);
      });

      expect(studio.confirmMock).toHaveBeenCalledWith(
        'You have unsaved changes. Discard unsaved edits and switch projects?',
      );
      expect(loadTownBCalls).toBe(0);
      expect(projectSelect.value).toBe('chapel-threshold');
      expect(findButtonByText(studio.container, 'Save Changes (Ctrl+S)').disabled).toBe(false);

      // Author confirms discard, but backend returns HTTP 500 -> error toast, dirty edits & current project preserved
      studio.confirmMock.mockReturnValueOnce(true);
      await act(async () => {
        projectSelect.value = 'lantern-harbor';
        const props = getReactProps(projectSelect);
        (props.onChange as (ev: unknown) => void)({ target: projectSelect });
        await flushMicrotasks(8);
      });

      expect(loadTownBCalls).toBe(1);
      expect(projectSelect.value).toBe('chapel-threshold');
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Switch project failed: Failed to read lantern-harbor project.charter.json',
        tone: 'error',
      });

      // Author confirms discard and backend succeeds -> switches cleanly to lantern-harbor and clears dirty
      shouldFailTownB = false;
      studio.confirmMock.mockReturnValueOnce(true);
      await act(async () => {
        projectSelect.value = 'lantern-harbor';
        const props = getReactProps(projectSelect);
        (props.onChange as (ev: unknown) => void)({ target: projectSelect });
        await flushMicrotasks(8);
      });

      expect(loadTownBCalls).toBe(2);
      expect(projectSelect.value).toBe('lantern-harbor');
      expect(findButtonByText(studio.container, 'Saved').disabled).toBe(true);
      expect(unhandledRejections).toEqual([]);
    } finally {
      await studio.unmount();
    }
  });

  it('HW-04 & HW-05: blocks double-submit on Create Town POST /api/projects, surfaces manual Re-probe :8090 errors, and catches clipboard rejections', async () => {
    const town = createStarterTownProject('Chapel Threshold');
    town.id = 'chapel-threshold';
    const createdTown = createStarterTownProject('Redstone Outpost');
    createdTown.id = 'redstone-outpost';

    let createPostCalls = 0;
    let resolveCreatePost!: (resp: Response) => void;
    let probeCalls = 0;
    let probeMode: 'mount-fail' | 'manual-500' | 'manual-ok' = 'mount-fail';

    const studio = await mountStudioApp(async (url, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/bootstrap') return jsonResponse(200, makeBootstrapResponse());
      if (url.startsWith('/api/worker/probe')) {
        probeCalls++;
        if (probeMode === 'mount-fail') {
          return jsonResponse(503, { error: 'BOOT_PROBE_SKIP', message: 'Mount probe quiet' });
        }
        if (probeMode === 'manual-500') {
          return jsonResponse(500, {
            error: 'PROBE_CRASH',
            message: 'Loopback worker probe socket fault',
          });
        }
        return jsonResponse(200, {
          online: true,
          busy: false,
          workerUrl: 'ws://127.0.0.1:8090',
          worker: {
            type: 'worker.hello',
            modelId: 'zing-0.5',
            nativeWidth: 832,
            nativeHeight: 480,
            targetFps: 16,
            gpuName: 'Tesla T4',
          },
          launchCommand: 'python bench/colab/ws_worker.py --backend zing-0.5',
        });
      }
      if (url === '/api/projects' && method === 'GET') {
        return jsonResponse(200, {
          projects:
            createPostCalls > 0
              ? [makeSummary(town), makeSummary(createdTown)]
              : [makeSummary(town)],
        });
      }
      if (url === '/api/projects/chapel-threshold' && method === 'GET') {
        return jsonResponse(200, makeCompiledBundle(town));
      }
      if (url === '/api/projects' && method === 'POST') {
        createPostCalls++;
        return new Promise<Response>((res) => {
          resolveCreatePost = res;
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    try {
      // Background mount probe failed quietly with zero startup error toast
      expect(probeCalls).toBe(1);
      expect(getToastInfo(studio.container)).toBeNull();

      // --- HW-04: Open "+ New Town" modal and fire rapid double-submit ---
      const newTownBtn = findButtonByText(studio.container, '+ New Town');
      await act(async () => {
        newTownBtn.click();
        await flushMicrotasks();
      });

      const formEl = studio.container.find((el) => el.tagName === 'FORM')!;
      expect(formEl).not.toBeNull();
      const createSubmitBtn = findButtonByText(formEl, 'Create Town');
      expect(createSubmitBtn.disabled).toBe(false);

      await act(async () => {
        const formProps = getReactProps(formEl);
        const submitEv = { preventDefault() {}, stopPropagation() {} };
        // Rapid double-Enter / double-click in the same synchronous turn
        (formProps.onSubmit as (ev: unknown) => void)(submitEv);
        (formProps.onSubmit as (ev: unknown) => void)(submitEv);
        await flushMicrotasks(6);
      });

      expect(createPostCalls).toBe(1);
      expect(createSubmitBtn.disabled).toBe(true);
      expect(createSubmitBtn.getAttribute('aria-busy')).toBe('true');

      await act(async () => {
        resolveCreatePost(jsonResponse(201, makeCompiledBundle(createdTown)));
        await flushMicrotasks(8);
      });

      // Modal closed after creation and success toast rendered
      expect(studio.container.find((el) => el.tagName === 'FORM')).toBeNull();
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Created town: "Redstone Outpost"',
        tone: 'info',
      });

      // --- HW-05: Open Worker Probe modal ("Worker: Offline") ---
      const workerPillBtn = findButtonByText(studio.container, 'Worker: Offline');
      await act(async () => {
        workerPillBtn.click();
        await flushMicrotasks();
      });

      // Manual "Re-probe :8090" surfaces HTTP 500 via error toast
      probeMode = 'manual-500';
      const reprobeBtn = findButtonByText(studio.container, 'Re-probe :8090');
      await act(async () => {
        reprobeBtn.click();
        await flushMicrotasks(8);
      });

      expect(probeCalls).toBe(2);
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Worker probe failed: Loopback worker probe socket fault',
        tone: 'error',
      });

      // Manual "Re-probe :8090" on 200 OK updates status badge and shows confirmation toast
      probeMode = 'manual-ok';
      await act(async () => {
        findButtonByText(studio.container, 'Re-probe :8090').click();
        await flushMicrotasks(8);
      });
      expect(probeCalls).toBe(3);
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Worker online at ws://127.0.0.1:8090 (zing-0.5 · idle).',
        tone: 'info',
      });

      // "Copy Launch Cmd" catches rejected clipboard write without unhandled rejection
      studio.clipboardWriteMock.mockRejectedValueOnce(new Error('NotAllowedError'));
      const copyCmdBtn = findButtonByText(studio.container, 'Copy Launch Cmd');
      await act(async () => {
        copyCmdBtn.click();
        await flushMicrotasks(8);
      });

      expect(studio.clipboardWriteMock).toHaveBeenCalledTimes(1);
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Clipboard write blocked — select and copy the command manually.',
        tone: 'error',
      });
      expect(unhandledRejections).toEqual([]);
    } finally {
      await studio.unmount();
    }
  });

  it('HW-01, HW-02 & HW-05 edge paths: catches FileReader failures, disables Entry/Variant Remove buttons, and handles missing navigator.clipboard', async () => {
    const town = createStarterTownProject('Chapel Threshold');
    town.id = 'chapel-threshold';
    const room0 = town.rooms[0]!;
    const room1 = town.rooms[1]!;
    room0.neural.entryAnchors = { [room1.id]: makeAnchorRef('entry') };
    room0.neural.variantAnchors = { 'occ:none|tod:dusk': makeAnchorRef('variant') };

    let deleteCalls = 0;
    let resolveDelete!: (resp: Response) => void;

    const studio = await mountStudioApp(
      async (url, init) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url === '/api/bootstrap') return jsonResponse(200, makeBootstrapResponse());
        if (url.startsWith('/api/worker/probe')) {
          return jsonResponse(200, {
            online: false,
            busy: false,
            workerUrl: 'ws://127.0.0.1:8090',
            launchCommand: 'python bench/colab/ws_worker.py',
            error: 'ECONNREFUSED',
          });
        }
        if (url === '/api/projects' && method === 'GET') {
          return jsonResponse(200, { projects: [makeSummary(town)] });
        }
        if (url === '/api/projects/chapel-threshold' && method === 'GET') {
          return jsonResponse(200, makeCompiledBundle(town));
        }
        if (url.includes('/anchor/') && method === 'DELETE') {
          deleteCalls++;
          return new Promise<Response>((res) => {
            resolveDelete = res;
          });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      },
      { fileReaderShouldFail: true },
    );

    try {
      await act(async () => {
        findButtonByText(studio.container, 'Anchors').click();
        await flushMicrotasks();
      });

      // FileReader.onerror surfaces error toast via AnchorsTab -> RoomInspector -> App notifyErrorToast
      const archInput = findByAriaLabel(
        studio.container,
        'Upload architectural base plate anchor image',
      );
      await act(async () => {
        const props = getReactProps(archInput);
        (props.onChange as (ev: unknown) => void)({
          target: {
            files: [new File([new Uint8Array([9])], 'corrupt.png', { type: 'image/png' })],
            value: 'corrupt.png',
          },
        });
        await flushMicrotasks(8);
      });
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Anchor upload failed: Failed to read image file',
        tone: 'error',
      });

      // Entry anchor Remove button disables & sets aria-busy while DELETE is pending
      const entryRemoveBtn = findByAriaLabel(
        studio.container,
        `Remove directional entry anchor from ${room1.name}`,
      );
      const variantRemoveBtn = findByAriaLabel(
        studio.container,
        'Remove state variant anchor occ:none|tod:dusk',
      );
      await act(async () => {
        entryRemoveBtn.click();
        await flushMicrotasks(6);
      });
      expect(deleteCalls).toBe(1);
      expect(entryRemoveBtn.disabled).toBe(true);
      expect(entryRemoveBtn.getAttribute('aria-busy')).toBe('true');
      // Sibling anchor remove button is also disabled during active room anchor delete
      expect(variantRemoveBtn.disabled).toBe(true);

      await act(async () => {
        resolveDelete(jsonResponse(403, { error: 'CSRF_INVALID', message: 'Forbidden CSRF token' }));
        await flushMicrotasks(8);
      });
      expect(entryRemoveBtn.disabled).toBe(false);
      expect(variantRemoveBtn.disabled).toBe(false);
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Remove anchor failed: Forbidden CSRF token',
        tone: 'error',
      });

      // Missing navigator.clipboard (insecure context) still surfaces manual-copy error toast
      stubGlobal('navigator', {});
      await act(async () => {
        findButtonByText(studio.container, 'Worker: Offline').click();
        await flushMicrotasks();
      });
      await act(async () => {
        findButtonByText(studio.container, 'Copy Launch Cmd').click();
        await flushMicrotasks(6);
      });
      expect(getToastInfo(studio.container)).toEqual({
        text: 'Clipboard write blocked — select and copy the command manually.',
        tone: 'error',
      });
      expect(unhandledRejections).toEqual([]);
    } finally {
      await studio.unmount();
    }
  });
});
