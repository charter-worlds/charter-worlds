// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr11b-drawers-and-saves.test.ts
// PR 11B verification:
// - Core dist/player/assets/index-*.js <= 30,450 B gz9 with zero storage/innerHTML/drawer symbols
// - 4-tier sandboxed SaveSlotManager (ephemeral zero-touch, IDB sentinel + onversionchange + late-open db.close(),
//   QuotaExceededError, SecurityError sandbox fallback, 150 ms coalesced autosave, pack-mismatch slot detection)
// - Load hydration determinism (`skipRpgEnterZone: true, skipAutosave: true` -> byte-identical `stateHash`, zero quest double-count)
// - Graceful `SNAPSHOT_PACK_MISMATCH` migrator (flags/items/propStates whitelist, WalkGrid safe-snap, room fallback)
// - XSS `textContent`-only inertness & keyboard UX across all 4 lazy drawers (`Bag`, `Quests`, `Prop Choice`, `Saves`)
// - Studio Play Mode in-process HTTP parity (`use-item`, `prop-transition`, `/rpg/save`, `/rpg/load` + migrate)

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createLazyPlayerRpgController } from '../src/player/rpg-engine.js';
import { SaveSlotManager, type SaveSlotStorageEnv } from '../src/player/save-slot-manager.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { CharterRpgSession } from '../src/shared/rpg-session.js';
import type { RpgSessionState } from '../src/shared/rpg-types.js';
import { createStarterTownProject, type WalkWorldProject } from '../src/shared/schema.js';
import { SnapshotValidationError } from '../src/shared/snapshot-codec.js';

const PLAYER_DIST_DIR = resolve(process.cwd(), 'dist/player');
const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function makeTempDir(prefix: string): string {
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

// ---------------------------------------------------------------------------
// Zero-jsdom Fake DOM Harness (strictly throws on `.innerHTML` & inline style)
// ---------------------------------------------------------------------------

class FakeElement {
  readonly tagName: string;
  id = '';
  className = '';
  hidden = false;
  disabled = false;
  type = '';
  accept = '';
  value = '';
  placeholder = '';
  rows = 0;
  htmlFor = '';
  tabIndex = 0;
  files: File[] | null = null;
  dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  private _text = '';
  private readonly listeners = new Map<string, Array<(ev: Record<string, unknown>) => void>>();
  focused = false;

  constructor(
    tagName: string,
    private readonly doc: FakeDocument,
  ) {
    this.tagName = tagName.toUpperCase();
  }

  get isConnected(): boolean {
    if (this === this.doc.body) return true;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (cur === this.doc.body) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    this._text = String(v ?? '');
    this.children.length = 0;
  }

  get innerHTML(): string {
    throw new Error('innerHTML getter forbidden in strict textContent-only drawer test');
  }

  set innerHTML(_v: string) {
    throw new Error('innerHTML setter forbidden — XSS violation');
  }

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  setAttribute(name: string, val: string): void {
    if (name.toLowerCase() === 'style') {
      throw new Error('Inline style attribute forbidden by strict style-src CSP');
    }
    this.attributes.set(name, String(val));
    if (name === 'id') this.id = String(val);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    if (name === 'hidden') return this.hidden;
    return this.attributes.has(name);
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, ref: FakeElement | null): FakeElement {
    child.parentElement = this;
    if (!ref) {
      this.children.push(child);
      return child;
    }
    const idx = this.children.indexOf(ref);
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  addEventListener(type: string, fn: (ev: Record<string, unknown>) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) fn({ target: this, ...ev });
  }

  click(): void {
    if (!this.disabled) this.dispatch('click');
  }

  focus(): void {
    this.focused = true;
    this.doc.activeElement = this;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  closest(selector: string): FakeElement | null {
    const matchesSelf = (node: FakeElement): boolean =>
      (selector === '[hidden]' && node.hidden) ||
      (selector.includes('input') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));
    if (matchesSelf(this)) return this;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (matchesSelf(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const parts = selector.split(',').map((s) => s.trim());
    const matches = (el: FakeElement): boolean => {
      for (const p of parts) {
        if (p.startsWith('#') && el.id === p.slice(1)) return true;
        const excludeNegTab = p.includes(':not([tabindex="-1"])');
        if (excludeNegTab && (el.tabIndex === -1 || el.getAttribute('tabindex') === '-1')) continue;
        const base = p.replace(/:not\(\[tabindex="-1"\]\)/g, '');
        if (base === 'button:not(:disabled)' && el.tagName === 'BUTTON' && !el.disabled) return true;
        if (base === 'input:not(:disabled)' && el.tagName === 'INPUT' && !el.disabled) return true;
        if (base === 'textarea:not(:disabled)' && el.tagName === 'TEXTAREA' && !el.disabled) return true;
        if (base === 'select:not(:disabled)' && el.tagName === 'SELECT' && !el.disabled) return true;
        if (base === '[tabindex="0"]' && el.tabIndex === 0 && el.getAttribute('tabindex') === '0') return true;
        if (base === 'button' && el.tagName === 'BUTTON') return true;
      }
      return false;
    };
    const walk = (node: FakeElement) => {
      for (const ch of node.children) {
        if (matches(ch)) results.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return results;
  }

  allDescendants(): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const ch of node.children) {
        out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
}

class FakeDocument {
  readonly body: FakeElement;
  activeElement: FakeElement | null = null;
  pointerLockElement: FakeElement | null = null;
  exitPointerLockCalls = 0;

  constructor() {
    this.body = new FakeElement('body', this);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  exitPointerLock(): void {
    this.exitPointerLockCalls += 1;
    this.pointerLockElement = null;
  }
}

function installFakeDom(): { doc: FakeDocument; restore: () => void } {
  const prevDoc = globalThis.document;
  const prevEl = globalThis.Element;
  const prevHtmlEl = globalThis.HTMLElement;
  const prevBtn = globalThis.HTMLButtonElement;
  const prevInput = globalThis.HTMLInputElement;
  const prevTextArea = globalThis.HTMLTextAreaElement;

  const doc = new FakeDocument();
  (globalThis as unknown as Record<string, unknown>).document = doc;
  (globalThis as unknown as Record<string, unknown>).Element = FakeElement;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = FakeElement;
  (globalThis as unknown as Record<string, unknown>).HTMLButtonElement = FakeElement;
  (globalThis as unknown as Record<string, unknown>).HTMLInputElement = FakeElement;
  (globalThis as unknown as Record<string, unknown>).HTMLTextAreaElement = FakeElement;

  return {
    doc,
    restore: () => {
      (globalThis as unknown as Record<string, unknown>).document = prevDoc;
      (globalThis as unknown as Record<string, unknown>).Element = prevEl;
      (globalThis as unknown as Record<string, unknown>).HTMLElement = prevHtmlEl;
      (globalThis as unknown as Record<string, unknown>).HTMLButtonElement = prevBtn;
      (globalThis as unknown as Record<string, unknown>).HTMLInputElement = prevInput;
      (globalThis as unknown as Record<string, unknown>).HTMLTextAreaElement = prevTextArea;
    },
  };
}

// ---------------------------------------------------------------------------
// Mock IndexedDB + Storage Helpers for Deterministic 4-Tier Testing
// ---------------------------------------------------------------------------

interface MockIdbControl {
  factory: IDBFactory;
  store: Map<string, string>;
  closedCount: number;
  versionChangeHandlers: Array<() => void>;
  triggerLateSuccess?: () => void;
}

function createMockIdb(opts?: {
  delaySuccessUntilManual?: boolean;
  failSentinelWithQuota?: boolean;
  failWriteWithQuota?: boolean;
  throwSecurityOnOpen?: boolean;
}): MockIdbControl {
  const data = new Map<string, string>();
  const control: MockIdbControl = {
    factory: null as unknown as IDBFactory,
    store: data,
    closedCount: 0,
    versionChangeHandlers: [],
  };

  control.factory = {
    open: () => {
      if (opts?.throwSecurityOnOpen) {
        const err = new Error('The operation is insecure.');
        err.name = 'SecurityError';
        throw err;
      }
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const dbObj: Record<string, unknown> = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        onversionchange: null as (() => void) | null,
        close: () => {
          control.closedCount += 1;
        },
        transaction: (_storeName: string, mode: string) => {
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            error: null,
            objectStore: () => ({
              put: (val: string, key: string) => {
                if (opts?.failSentinelWithQuota && key.startsWith('__cw_probe__:')) {
                  const err = new Error('Quota exceeded');
                  err.name = 'QuotaExceededError';
                  tx.error = err;
                  queueMicrotask(() => (tx.onerror as (() => void) | null)?.());
                  return {};
                }
                if (opts?.failWriteWithQuota && !key.startsWith('__cw_probe__:')) {
                  const err = new Error('Quota exceeded');
                  err.name = 'QuotaExceededError';
                  tx.error = err;
                  queueMicrotask(() => (tx.onerror as (() => void) | null)?.());
                  return {};
                }
                data.set(key, val);
                return {};
              },
              delete: (key: string) => {
                data.delete(key);
                return {};
              },
              get: (key: string) => {
                const gReq: Record<string, unknown> = {
                  result: data.get(key),
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => (gReq.onsuccess as (() => void) | null)?.());
                return gReq;
              },
            }),
          };
          if (mode === 'readwrite') {
            queueMicrotask(() => {
              if (!tx.error) {
                (tx.oncomplete as (() => void) | null)?.();
              }
            });
          }
          return tx;
        },
      };

      const fireSuccess = () => {
        req.result = dbObj;
        (req.onupgradeneeded as (() => void) | null)?.();
        (req.onsuccess as (() => void) | null)?.();
        if (typeof dbObj.onversionchange === 'function') {
          control.versionChangeHandlers.push(dbObj.onversionchange as () => void);
        }
      };

      if (opts?.delaySuccessUntilManual) {
        control.triggerLateSuccess = fireSuccess;
      } else {
        queueMicrotask(fireSuccess);
      }
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return control;
}

function createMemoryStorage(opts?: {
  throwSecurity?: boolean;
  failWriteAfterProbeWithQuota?: boolean;
}): { storage: Storage; map: Map<string, string> } {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k: string) {
      if (opts?.throwSecurity) {
        const err = new Error('SecurityError');
        err.name = 'SecurityError';
        throw err;
      }
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      if (opts?.throwSecurity) {
        const err = new Error('SecurityError');
        err.name = 'SecurityError';
        throw err;
      }
      if (opts?.failWriteAfterProbeWithQuota && !k.startsWith('__cw_probe__:')) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  } as Storage;
  return { storage, map };
}

function buildPr11bWorld(opts?: {
  savePersistence?: 'ephemeral' | 'opt-in-browser';
  withXssPayloads?: boolean;
}): WalkWorldProject {
  const xss = opts?.withXssPayloads ? '<img src=x onerror=alert(1)><script>evil()</script>' : '';
  const town = createStarterTownProject(`Lantern Abbey ${xss}`.trim(), 'dark gothic');
  const roomA = town.rooms[0]!;
  const roomB = town.rooms[1]!;

  roomA.interactables = [
    {
      id: 'stone-plaque',
      name: `Stone Plaque ${xss}`.trim(),
      visualPrompt: 'carved stone plaque',
      distanceHint: 'midground',
      inspectText: `Ancient runes read clearly. ${xss}`.trim(),
      setsFlag: 'read_plaque',
    },
    {
      id: 'torch-sconce',
      name: 'Torch Sconce',
      visualPrompt: 'unlit wall sconce',
      distanceHint: 'midground',
      inspectText: 'An unlit sconce.',
    },
    {
      id: 'iron-chest',
      name: `Iron Chest ${xss}`.trim(),
      visualPrompt: 'bound iron chest',
      distanceHint: 'midground',
      inspectText: `A heavy locked chest. ${xss}`.trim(),
    },
    {
      id: 'locked-shrine',
      name: 'Sealed Shrine',
      visualPrompt: 'sealed relic shrine',
      distanceHint: 'midground',
      inspectText: 'Sealed tight behind an iron clasp.',
    },
  ];

  roomA.neural.bakedSplat = {
    relativePath: 'splats/room-a.spz',
    format: 'spz',
    byteLength: 128,
    sha256: 'a'.repeat(64),
    hotspotAnchors: {
      'torch-sconce': {
        position: [0.5, 1.2, -1.5],
        propMachine: {
          initialState: 'unlit',
          states: [
            { id: 'unlit', label: 'Unlit Sconce', inspectText: 'Cold oil wicks.', visible: true },
            { id: 'lit', label: 'Lit Sconce', inspectText: 'Warm amber flame dances.', visible: true },
          ],
          transitions: [
            {
              id: 'light-torch',
              fromState: 'unlit',
              toState: 'lit',
              actionLabel: 'Light Sconce',
              setsFlags: ['sconce_lit'],
              narration: 'The sconce bursts into steady amber flame.',
            },
          ],
        },
      },
      'iron-chest': {
        position: [-0.8, 0.8, -1.8],
        propMachine: {
          initialState: 'locked',
          states: [
            {
              id: 'locked',
              label: `Locked Chest ${xss}`.trim(),
              inspectText: `Heavy iron bands hold the lid shut. ${xss}`.trim(),
              visible: true,
            },
            {
              id: 'open',
              label: 'Opened Chest',
              inspectText: 'The chest stands open and empty.',
              visible: true,
            },
          ],
          transitions: [
            {
              id: 'unlock-key',
              fromState: 'locked',
              toState: 'open',
              actionLabel: `Unlock Chest ${xss}`.trim(),
              requiresItems: ['iron-key'],
              consumesItems: ['iron-key'],
              grantsItems: ['sanctum-relic'],
              setsFlags: ['chest_opened'],
              narration: 'The iron key turns smoothly; you claim the Sanctum Relic.',
            },
            {
              id: 'force-lid',
              fromState: 'locked',
              toState: 'open',
              actionLabel: 'Force the Latch',
              skillCheck: { expression: '1d4', dc: 99, retryable: true },
              grantsItems: ['sanctum-relic'],
              setsFlags: ['chest_opened'],
            },
          ],
        },
      },
      'locked-shrine': {
        position: [1.1, 1.0, -1.2],
        propMachine: {
          initialState: 'sealed',
          states: [
            { id: 'sealed', inspectText: 'A sealed silver shrine.', visible: true },
            { id: 'unsealed', inspectText: 'The shrine stands open.', visible: true },
          ],
          transitions: [
            {
              id: 'open-shrine',
              fromState: 'sealed',
              toState: 'unsealed',
              actionLabel: 'Unlock Shrine',
              requiresItems: ['missing-master-key'],
            },
          ],
        },
      },
    },
    provenance: {
      generatorId: 'local-upload',
      bakedAt: '2026-12-13T00:00:00.000Z',
      license: 'MIT',
      commercialUseAllowed: true,
    },
  };

  town.rpg = {
    enabled: true,
    seed: 101,
    rulesetId: 'standard-v1',
    playerName: 'Traveler',
    savePersistence: opts?.savePersistence ?? 'opt-in-browser',
    startingFlags: ['abbey_entered'],
    startingInventory: ['iron-key', 'healing-draught', 'chapel-bell', 'silver-coin', 'silver-coin'],
    items: [
      {
        id: 'iron-key',
        name: `Iron Key ${xss}`.trim(),
        description: `Heavy wrought-iron key. ${xss}`.trim(),
        unique: true,
      },
      {
        id: 'missing-master-key',
        name: 'Master Key',
      },
      {
        id: 'sanctum-relic',
        name: 'Sanctum Relic',
        unique: true,
      },
      {
        id: 'silver-coin',
        name: 'Silver Coin',
      },
      {
        id: 'healing-draught',
        name: `Healing Draught ${xss}`.trim(),
        description: `Restores vitality. ${xss}`.trim(),
        usable: {
          consumeOnUse: true,
          setsFlag: 'drank_draught',
          useText: `Warm herbs steady your breath. ${xss}`.trim(),
        },
      },
      {
        id: 'chapel-bell',
        name: 'Chapel Bell',
        description: 'Rings only in the inner chamber.',
        usable: {
          consumeOnUse: false,
          requiresRoomId: roomB.id,
          setsFlag: 'bell_rung',
          useText: 'A clear bronze tone fills the inner chamber.',
        },
      },
    ],
    quests: [
      {
        id: 'patrol-rounds',
        name: `Abbey Patrol ${xss}`.trim(),
        description: `Walk the abbey chambers twice. ${xss}`.trim(),
        activeFromStart: true,
        stages: [
          {
            id: 'visit-b',
            name: `Inspect Inner Hall ${xss}`.trim(),
            description: `Enter the second room twice. ${xss}`.trim(),
            objectives: [`Enter ${roomB.name} twice ${xss}`.trim()],
            triggers: [
              {
                event: 'zone-entered',
                params: { zoneId: roomB.id },
                effect: { type: 'progress', params: { count: 2 } },
              },
            ],
          },
        ],
      },
    ],
    dialogues: [],
  };

  return town;
}

describe('PR 11B Core Web Player Byte Reclamation (<= 30,450 B gz9) & Hygiene', () => {
  it('keeps dist/player/assets/index-*.js <= 30,450 B gz9 with zero storage, innerHTML, or drawer symbols', () => {
    const assetsDir = resolve(PLAYER_DIST_DIR, 'assets');
    expect(existsSync(assetsDir)).toBe(true);
    const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    const mainJs = jsFiles.find((f) => f.startsWith('index-'))!;
    expect(mainJs).toBeTruthy();

    const buf = readFileSync(join(assetsDir, mainJs));
    const gz = gzipSync(buf, { level: 9 }).byteLength;
    expect(gz).toBeLessThanOrEqual(30_450);

    const text = buf.toString('utf8');
    expect(text).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\.innerHTML\b/);
    expect(text).not.toContain('SaveSlotManager');
    expect(text).not.toContain('InventoryDrawerController');
    expect(text).not.toContain('QuestJournalDrawerController');
    expect(text).not.toContain('PropChoiceDrawerController');
    expect(text).not.toContain('SavesDrawerController');
  });
});

describe('PR 11B 4-Tier Sandboxed SaveSlotManager', () => {
  it('never touches indexedDB or localStorage getters in ephemeral mode', async () => {
    let getterTouches = 0;
    const hostileEnv: SaveSlotStorageEnv = {};
    Object.defineProperty(hostileEnv, 'indexedDB', {
      get() {
        getterTouches += 1;
        throw new Error('indexedDB getter touched in ephemeral mode!');
      },
    });
    Object.defineProperty(hostileEnv, 'localStorage', {
      get() {
        getterTouches += 1;
        throw new Error('localStorage getter touched in ephemeral mode!');
      },
    });

    const mgr = new SaveSlotManager({
      worldId: 'ephemeral-town',
      contentPackHash: 'a'.repeat(64),
      savePersistence: 'ephemeral',
      env: hostileEnv,
      autosaveDebounceMs: 20,
    });

    expect(await mgr.startBackgroundProbe()).toBe('portable-only');
    expect(mgr.getStatusLabel()).toContain('Ephemeral');
    expect(await mgr.listSlots()).toHaveLength(4);
    expect(await mgr.readSlotRaw('slot-1')).toBeNull();
    expect((await mgr.writeSlotRaw('slot-1', '{}')).ok).toBe(false);
    expect(await mgr.deleteSlot('slot-1')).toBe(false);
    mgr.scheduleAutosave(() => '{}');
    await new Promise((r) => setTimeout(r, 40));
    mgr.dispose();

    expect(getterTouches).toBe(0);
  });

  it('certifies Tier 1 IndexedDB with sentinel write/delete, handles onversionchange, coalesces 150ms autosaves, and detects pack mismatch', async () => {
    const mockIdb = createMockIdb();
    const project = buildPr11bWorld();
    const session = CharterRpgSession.create(project)!;
    const mgr = new SaveSlotManager({
      worldId: session.compiled.worldId,
      contentPackHash: session.compiled.contentPackHash,
      savePersistence: 'opt-in-browser',
      env: { indexedDB: mockIdb.factory },
      autosaveDebounceMs: 40,
    });

    expect(await mgr.startBackgroundProbe()).toBe('indexeddb');
    expect(mgr.getStatusLabel()).toContain('IndexedDB');
    // Sentinel key must have been deleted cleanly after probe
    expect(Array.from(mockIdb.store.keys()).some((k) => k.startsWith('__cw_probe__:'))).toBe(false);

    // Coalesced autosave: 5 rapid calls produce 1 write with the latest snapshot
    let providerCalls = 0;
    const snapJson = session.exportSnapshot({ position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 }).json;
    for (let i = 0; i < 5; i++) {
      mgr.scheduleAutosave(() => {
        providerCalls += 1;
        return snapJson;
      });
    }
    await new Promise((r) => setTimeout(r, 90));
    expect(providerCalls).toBe(1);
    expect(await mgr.readSlotRaw('autosave')).toBe(snapJson);

    // Cancel pending autosave prevents stale overwrite
    mgr.scheduleAutosave(() => {
      providerCalls += 1;
      return '{}';
    });
    mgr.cancelPendingAutosave();
    await new Promise((r) => setTimeout(r, 70));
    expect(providerCalls).toBe(1);

    // Store an older-pack snapshot in slot-1 and verify listSlots flags packMismatch: true
    const olderSnap = JSON.parse(snapJson) as Record<string, unknown>;
    olderSnap.contentPackHash = 'b'.repeat(64);
    const olderJson = JSON.stringify(olderSnap);
    expect((await mgr.writeSlotRaw('slot-1', olderJson)).ok).toBe(true);

    const slots = await mgr.listSlots(new Map(project.rooms.map((r) => [r.id, r.name])));
    const slot1 = slots.find((s) => s.slotId === 'slot-1')!;
    expect(slot1.empty).toBe(false);
    expect(slot1.packMismatch).toBe(true);
    expect(slot1.savedPackHash).toBe('b'.repeat(64));
    expect(slot1.rawJson).toBe(olderJson);

    // onversionchange closes DB cleanly; dispose closes cleanly
    expect(mockIdb.versionChangeHandlers.length).toBe(1);
    mockIdb.versionChangeHandlers[0]!();
    expect(mockIdb.closedCount).toBe(1);

    mgr.dispose();
    session.dispose();
  });

  it('closes late IndexedDB handles after probe timeout and cascades QuotaExceededError / SecurityError cleanly', async () => {
    // 1. Late IDB open -> times out to localStorage, then late onsuccess MUST call db.close()
    const lateIdb = createMockIdb({ delaySuccessUntilManual: true });
    const ls = createMemoryStorage();
    const mgr1 = new SaveSlotManager({
      worldId: 'late-world',
      contentPackHash: 'c'.repeat(64),
      savePersistence: 'opt-in-browser',
      probeTimeoutMs: 25,
      env: { indexedDB: lateIdb.factory, localStorage: ls.storage },
    });

    expect(await mgr1.startBackgroundProbe()).toBe('localstorage');
    expect(lateIdb.closedCount).toBe(0);
    lateIdb.triggerLateSuccess?.();
    expect(lateIdb.closedCount).toBe(1);
    mgr1.dispose();

    // 2. IDB sentinel fails with QuotaExceededError -> falls back to localStorage; runtime write QuotaExceededError handled gracefully
    const quotaIdb = createMockIdb({ failSentinelWithQuota: true });
    const quotaLs = createMemoryStorage({ failWriteAfterProbeWithQuota: true });
    const mgr2 = new SaveSlotManager({
      worldId: 'quota-world',
      contentPackHash: 'c'.repeat(64),
      savePersistence: 'opt-in-browser',
      env: { indexedDB: quotaIdb.factory, localStorage: quotaLs.storage },
    });
    expect(await mgr2.startBackgroundProbe()).toBe('localstorage');
    const writeRes = await mgr2.writeSlotRaw('slot-1', '{"test":1}');
    expect(writeRes.ok).toBe(false);
    expect(writeRes.error).toMatch(/quota exceeded/i);
    mgr2.dispose();

    // 3. Both IDB & localStorage throw SecurityError (null-origin sandbox iframe) -> Tier 3/4 portable-only
    const secIdb = createMockIdb({ throwSecurityOnOpen: true });
    const secLs = createMemoryStorage({ throwSecurity: true });
    const mgr3 = new SaveSlotManager({
      worldId: 'sandbox-world',
      contentPackHash: 'c'.repeat(64),
      savePersistence: 'opt-in-browser',
      env: { indexedDB: secIdb.factory, localStorage: secLs.storage },
    });
    expect(await mgr3.startBackgroundProbe()).toBe('portable-only');
    expect(mgr3.getStatusLabel()).toBe('Portable Saves Only (Sandboxed Browser)');
    mgr3.dispose();
  });
});

describe('PR 11B Hydration Determinism Guard & SNAPSHOT_PACK_MISMATCH Migrator', () => {
  it('preserves saved stateHash byte-for-byte on snapshot load and never double-increments zone-entered quest progress', async () => {
    const project = buildPr11bWorld();
    const roomA = project.rooms[0]!;
    const roomB = project.rooms[1]!;
    const session = CharterRpgSession.create(project)!;

    // Enter room B once -> progress 1 / 2
    expect(session.moveToRoom(roomB.id).allowed).toBe(true);
    const beforeQuest = session.getQuestJournalView().find((q) => q.questId === 'patrol-rounds')!;
    expect(beforeQuest.status).toBe('active');
    expect(beforeQuest.stages[0]!.progressCount).toBe(1);
    expect(beforeQuest.stages[0]!.progressRequired).toBe(2);

    const savedHash = session.getStateHash();
    const pose = { position: [1.2, 1.65, -0.5] as [number, number, number], yawDeg: 42, pitchDeg: -8 };
    const snapJson = session.exportSnapshot(pose, [`${roomA.id}:stone-plaque`]).json;
    const clipCode = await session.exportClipboardCode(pose, [`${roomA.id}:stone-plaque`]);

    // Mutate session further (move back and forth to complete quest)
    session.moveToRoom(roomA.id);
    session.moveToRoom(roomB.id);
    expect(session.getQuestJournalView().find((q) => q.questId === 'patrol-rounds')!.status).toBe(
      'completed',
    );
    expect(session.getStateHash()).not.toBe(savedHash);

    // Load snapshot back -> stateHash MUST match savedHash byte-for-byte & progress MUST stay 1/2
    const loaded = session.importSnapshotJson(snapJson);
    expect(loaded.snapshot.roomId).toBe(roomB.id);
    expect(session.getStateHash()).toBe(savedHash);
    const afterQuest = session.getQuestJournalView().find((q) => q.questId === 'patrol-rounds')!;
    expect(afterQuest.status).toBe('active');
    expect(afterQuest.stages[0]!.progressCount).toBe(1);

    // Same guarantee for CW1. clipboard code restore
    session.useInventoryItem('healing-draught');
    expect(session.getStateHash()).not.toBe(savedHash);
    await session.importClipboardCode(clipCode);
    expect(session.getStateHash()).toBe(savedHash);

    session.dispose();
  });

  it('migrates older-pack snapshots safely while rejecting tampered hashes and wrong worlds', async () => {
    const v1 = buildPr11bWorld();
    const roomA = v1.rooms[0]!;
    const roomB = v1.rooms[1]!;
    // Add a flag & item & extra prop that will be removed in v2
    v1.rpg!.startingFlags!.push('obsolete_v1_flag');
    v1.rpg!.startingInventory!.push('deleted_v1_trinket');
    v1.rpg!.items.push({ id: 'deleted_v1_trinket', name: 'Old Trinket' });

    const s1 = CharterRpgSession.create(v1)!;
    // Trigger torch-sconce -> lit, drink draught -> sets drank_draught, move to roomB
    s1.inspectHotspot(roomA.id, roomA.interactables.find((i) => i.id === 'torch-sconce')!);
    s1.useInventoryItem('healing-draught');
    s1.moveToRoom(roomB.id);

    const v1Pose = { position: [0.4, 1.65, -0.4] as [number, number, number], yawDeg: 15, pitchDeg: 0 };
    const { json: v1Json, snapshot: v1Snap } = s1.exportSnapshot(v1Pose, [
      `${roomA.id}:stone-plaque`,
      `${roomB.id}:gone-hotspot`,
    ]);
    const v1Code = await s1.exportClipboardCode(v1Pose);
    s1.dispose();

    // Evolve world to v2: remove roomB, remove obsolete_v1_flag & deleted_v1_trinket, add a new item (changes contentPackHash)
    const v2 = buildPr11bWorld();
    v2.id = v1.id;
    v2.rooms = [v2.rooms[0]!];
    v2.exits = [];
    v2.rpg!.quests = [];
    v2.rpg!.items.push({ id: 'v2-lantern', name: 'V2 Lantern' });

    const s2 = CharterRpgSession.create(v2)!;
    expect(s2.compiled.contentPackHash).not.toBe(v1Snap.contentPackHash);

    // Normal import MUST refuse with SNAPSHOT_PACK_MISMATCH (no silent auto-load)
    expect(() => s2.importSnapshotJson(v1Json)).toThrow(SnapshotValidationError);
    try {
      s2.importSnapshotJson(v1Json);
    } catch (err) {
      expect((err as SnapshotValidationError).code).toBe('SNAPSHOT_PACK_MISMATCH');
    }

    // Tampered stateHash STILL fails closed under migrateSnapshotJson
    const tampered = JSON.parse(v1Json) as Record<string, unknown>;
    tampered.stateHash = '0'.repeat(32);
    expect(() => s2.migrateSnapshotJson(JSON.stringify(tampered))).toThrow(SnapshotValidationError);

    // Wrong worldId STILL fails closed under migrateSnapshotJson
    const wrongWorld = JSON.parse(v1Json) as Record<string, unknown>;
    wrongWorld.worldId = 'other-world-id';
    expect(() => s2.migrateSnapshotJson(JSON.stringify(wrongWorld))).toThrow(SnapshotValidationError);

    // Valid migration succeeds, keeps whitelisted flags/items/props, drops obsolete ones, falls back to startingRoomId!
    const migrated = s2.migrateSnapshotJson(v1Json);
    expect(migrated.roomFallback).toBe(true);
    expect(migrated.snapshot.roomId).toBe(v2.startingRoomId);
    expect(migrated.snapshot.contentPackHash).toBe(s2.compiled.contentPackHash);
    expect(migrated.snapshot.stateHash).toMatch(/^[a-f0-9]{32}$/);
    expect(migrated.migrated.flagsKept).toContain('drank_draught');
    expect(migrated.migrated.flagsKept).toContain('sconce_lit');
    expect(migrated.migrated.flagsDropped).toContain('obsolete_v1_flag');
    expect(migrated.migrated.itemsKept).toContain('iron-key');
    expect(migrated.migrated.itemsDropped).toContain('deleted_v1_trinket');
    expect(migrated.migrated.propsKept).toContain(`${roomA.id}:torch-sconce`);
    expect(s2.hasFlag('drank_draught')).toBe(true);
    expect(s2.hasFlag('obsolete_v1_flag')).toBe(false);
    expect(s2.getPropStates()[`${roomA.id}:torch-sconce`]).toBe('lit');
    expect(migrated.snapshot.inspectedHotspots).toEqual([`${roomA.id}:stone-plaque`]);

    // Clipboard code migration also works cleanly
    const migratedClip = await s2.migrateClipboardCode(v1Code);
    expect(migratedClip.roomFallback).toBe(true);
    expect(migratedClip.snapshot.contentPackHash).toBe(s2.compiled.contentPackHash);

    s2.dispose();

    // 3. Surviving room with WalkGrid + solid occupant + dialogues/quests -> tests auto-spatial snap & flag whitelist
    const v3 = buildPr11bWorld();
    v3.id = v1.id;
    const room0 = v3.rooms[0]!;
    const rleBuf = Buffer.alloc(4);
    rleBuf.writeUInt16LE(0, 0);
    rleBuf.writeUInt16LE(64, 2);
    room0.neural.bakedSplat!.walkGrid = {
      version: 1,
      cellSizeMeters: 0.5,
      originX: -2,
      originZ: -2,
      originY: 0,
      heightStepMeters: 0.05,
      width: 8,
      height: 8,
      reachableCellCount: 64,
      rleBase64: rleBuf.toString('base64'),
      sourceTransformHash: '0'.repeat(16),
    };
    room0.neural.bakedSplat!.occupantAnchors = {
      warden: {
        position: [0.2, 0, 0.2],
        facingYawDeg: 0,
        solid: true,
        collisionRadiusMeters: 0.35,
        interactRadiusMeters: 2.0,
      },
    };
    v3.rpg!.dialogues.push({
      id: 'mig-dlg',
      speakers: ['warden'],
      entryNodeId: 'n1',
      nodes: {
        n1: {
          id: 'n1',
          speaker: 'Warden',
          text: [{ text: 'Hi', condition: { type: 'has-flag', params: { flag: 'dlg_flag' } } }],
          choices: [
            {
              id: 'c1',
              text: 'Rep',
              nextNodeId: 'n1',
              condition: { type: 'not-flag', params: { flag: 'other_flag' } },
              skillCheck: { expression: '1d4', dc: 2, retryable: true, failSetsFlags: ['fail_flag'] },
              effects: [{ type: 'reputation-adjust', params: { factionId: 'abbey', delta: 2 } }],
            },
          ],
        },
      },
    });
    v3.rpg!.quests[0]!.rewards = [{ type: 'set-flag', params: { flag: 'quest_done_flag' } }];
    v3.rpg!.quests[0]!.stages[0]!.triggers![0]!.condition = {
      type: 'global-equals',
      params: { key: 'abbey_entered', value: true },
    };

    const s3 = CharterRpgSession.create(v3)!;
    // Save inside room0 on top of solid occupant -> auto-snap on normal importSnapshotJson!
    const overlapped = s3.exportSnapshot({ position: [0.2, 1.65, 0.2], yawDeg: 0, pitchDeg: 0 });
    const autoSnapped = s3.importSnapshotJson(overlapped.json);
    expect(autoSnapped.poseSnapped).toBe(true);

    // Craft older-pack save with duplicate unique item + surviving room0 + reputation_abbey + open dialogue
    const v3OldObj = JSON.parse(overlapped.json) as Record<string, unknown>;
    v3OldObj.contentPackHash = 'e'.repeat(64);
    const wState = (v3OldObj.engineState as { world: { state: Record<string, unknown> } }).world.state;
    (wState.globals as Record<string, unknown>).reputation_abbey = 4;
    (wState.globals as Record<string, unknown>).dlg_flag = true;
    const pEnt = (wState.entities as Record<string, { inventory: unknown[] }>)[s3.playerId]!;
    pEnt.inventory = ['iron-key', 'iron-key', 'silver-coin', 123, 'unknown-item'];
    const { computeCanonicalStateHash } = await import('../src/shared/sha256.js');
    v3OldObj.stateHash = computeCanonicalStateHash(v3OldObj.engineState);
    const migV3 = s3.migrateSnapshotJson(JSON.stringify(v3OldObj));
    expect(migV3.roomFallback).toBe(false);
    expect(migV3.poseSnapped).toBe(true);
    expect(s3.getItemCount('iron-key')).toBe(1);
    expect(s3.getGlobals().reputation_abbey).toBe(4);
    expect(s3.hasFlag('dlg_flag')).toBe(true);
    s3.dispose();
  });
});

describe('PR 11B Lazy Web Player Drawers — XSS textContent Inertness & Prop/Bag/Quest/Saves UX', () => {
  it('renders all 4 drawers safely with zero innerHTML, exercises 4-branch Prop Choice rules, Bag Use, Quests, and Saves hydration', async () => {
    const { doc, restore } = installFakeDom();
    try {
      const mountParent = doc.createElement('div');
      const topbarEl = doc.createElement('div');
      const mapBtn = doc.createElement('button');
      mapBtn.id = 'map-toggle-btn';
      topbarEl.appendChild(mapBtn);
      doc.body.appendChild(topbarEl);
      doc.body.appendChild(mountParent);

      const loreCalls: Array<{ title: string; body: string; note?: string }> = [];
      const hydrateCalls: Array<{ roomId: string; skipRpgEnterZone: boolean; skipAutosave: boolean }> = [];
      const mockIdb = createMockIdb();

      const project = buildPr11bWorld({ withXssPayloads: true });
      const roomA = project.rooms[0]!;
      const ctrl = await createLazyPlayerRpgController({
        project,
        mountParent: mountParent as unknown as HTMLElement,
        topbarEl: topbarEl as unknown as HTMLElement,
        storageEnv: { indexedDB: mockIdb.factory },
        autosaveDebounceMs: 20,
        callbacks: {
          onStateChanged: () => {},
          onPlayChime: () => {},
          onShowLore: (title, body, note) => loreCalls.push({ title, body, note }),
          onApplySnapshot: (req) => {
            hydrateCalls.push({
              roomId: req.roomId,
              skipRpgEnterZone: req.skipRpgEnterZone,
              skipAutosave: req.skipAutosave,
            });
          },
        },
      });
      expect(ctrl).not.toBeNull();

      // Dynamic RPG topbar buttons mounted cleanly
      const bagBtn = topbarEl.querySelector('#rpg-bag-btn');
      const questsBtn = topbarEl.querySelector('#rpg-quests-btn');
      const savesBtn = topbarEl.querySelector('#rpg-saves-btn');
      expect(bagBtn?.textContent).toContain('Bag (I)');
      expect(questsBtn?.textContent).toContain('Quests (J)');
      expect(savesBtn?.textContent).toBe('Saves');

      // 1. KeyI opens Inventory Drawer -> XSS string inert, Chapel Bell disabled (wrong room), Healing Draught Use works!
      expect(
        ctrl!.handleKeyDown({
          code: 'KeyI',
          key: 'i',
          repeat: false,
          preventDefault() {},
        } as unknown as KeyboardEvent),
      ).toBe(true);
      const bagDrawer = mountParent.querySelector('#rpg-bag-drawer')!;
      expect(bagDrawer.hidden).toBe(false);
      expect(bagDrawer.textContent).toContain('<img src=x onerror=alert(1)>');
      // Ensure ZERO <img> or <script> elements were ever instantiated
      expect(bagDrawer.allDescendants().some((e) => e.tagName === 'IMG' || e.tagName === 'SCRIPT')).toBe(
        false,
      );
      const bagButtons = bagDrawer.querySelectorAll('button');
      const useDraught = bagButtons.find((b) => b.getAttribute('aria-label')?.startsWith('Use Healing Draught'));
      const useBell = bagButtons.find((b) => b.getAttribute('aria-label') === 'Use Chapel Bell');
      expect(useDraught?.disabled).toBe(false);
      expect(useBell?.disabled).toBe(true);
      useDraught!.click();
      expect(ctrl!.session.hasFlag('drank_draught')).toBe(true);
      expect(bagDrawer.textContent).toContain('Warm herbs steady your breath');

      // Escape closes Bag Drawer
      expect(
        ctrl!.handleKeyDown({
          code: 'Escape',
          key: 'Escape',
          repeat: false,
          preventDefault() {},
        } as unknown as KeyboardEvent),
      ).toBe(true);
      expect(bagDrawer.hidden).toBe(true);

      // 2. KeyJ opens Quest Journal -> active quest with 0 / 2 progress, XSS inert
      expect(
        ctrl!.handleKeyDown({
          code: 'KeyJ',
          key: 'j',
          repeat: false,
          preventDefault() {},
        } as unknown as KeyboardEvent),
      ).toBe(true);
      const questsDrawer = mountParent.querySelector('#rpg-quests-drawer')!;
      expect(questsDrawer.hidden).toBe(false);
      expect(questsDrawer.textContent).toContain('0 / 2');
      expect(questsDrawer.textContent).toContain('<script>evil()</script>');
      expect(questsDrawer.allDescendants().some((e) => e.tagName === 'SCRIPT')).toBe(false);
      ctrl!.closeAllDrawers();

      // 3. Prop Action Choice 4-branch rules:
      // 3a. 0 defined transitions -> Lore Card directly
      const plaque = roomA.interactables.find((i) => i.id === 'stone-plaque')!;
      expect(ctrl!.handleHotspotInteract(roomA.id, plaque)).toBe(true);
      expect(loreCalls).toHaveLength(1);
      expect(mountParent.querySelector('#rpg-prop-drawer')!.hidden).toBe(true);

      // 3b. 1 deterministic costless transition -> instant 1-click execute without modal
      const torch = roomA.interactables.find((i) => i.id === 'torch-sconce')!;
      expect(ctrl!.handleHotspotInteract(roomA.id, torch)).toBe(true);
      expect(ctrl!.getPropStates()[`${roomA.id}:torch-sconce`]).toBe('lit');
      expect(mountParent.querySelector('#rpg-prop-drawer')!.hidden).toBe(true);

      // 3c. 0 eligible & >= 1 locked transition -> Prop Choice modal with disabled requirement pill (no silent no-op!)
      const shrine = roomA.interactables.find((i) => i.id === 'locked-shrine')!;
      expect(ctrl!.handleHotspotInteract(roomA.id, shrine)).toBe(true);
      const propDrawer = mountParent.querySelector('#rpg-prop-drawer')!;
      expect(propDrawer.hidden).toBe(false);
      const lockedBtn = propDrawer.querySelectorAll('button').find((b) => b.dataset.transitionId === 'open-shrine');
      expect(lockedBtn?.disabled).toBe(true);
      expect(lockedBtn?.textContent).toContain('Requires: Master Key');
      ctrl!.closeAllDrawers();

      // 3d. >= 2 transitions (consumesItems + skillCheck) -> Prop Choice modal -> Digit1 executes Unlock Chest
      const chest = roomA.interactables.find((i) => i.id === 'iron-chest')!;
      expect(ctrl!.handleHotspotInteract(roomA.id, chest)).toBe(true);
      expect(propDrawer.hidden).toBe(false);
      expect(propDrawer.textContent).toContain('Consumes:');
      expect(propDrawer.textContent).toContain('[1d4 vs DC 99]');
      expect(propDrawer.allDescendants().some((e) => e.tagName === 'IMG')).toBe(false);

      // Press Digit1 -> Unlock Chest consumes iron-key, opens chest, grants sanctum-relic!
      expect(
        ctrl!.handleKeyDown({
          code: 'Digit1',
          key: '1',
          repeat: false,
          preventDefault() {},
        } as unknown as KeyboardEvent),
      ).toBe(true);
      expect(propDrawer.hidden).toBe(true);
      expect(ctrl!.getPropStates()[`${roomA.id}:iron-chest`]).toBe('open');
      expect(ctrl!.session.hasItem('sanctum-relic')).toBe(true);
      expect(ctrl!.session.hasItem('iron-key')).toBe(false);

      // 4. Saves Drawer -> Save Slot 1 -> Load Slot 1 triggers skipRpgEnterZone: true & skipAutosave: true
      await ctrl!.openSavesDrawer();
      const savesDrawer = mountParent.querySelector('#rpg-saves-drawer')!;
      expect(savesDrawer.hidden).toBe(false);
      const saveSlot1Btn = savesDrawer
        .querySelectorAll('button')
        .find((b) => b.getAttribute('aria-label') === 'Save to Slot 1');
      expect(saveSlot1Btn).toBeDefined();
      saveSlot1Btn!.click();
      await new Promise((r) => setTimeout(r, 30));

      const loadSlot1Btn = savesDrawer
        .querySelectorAll('button')
        .find((b) => b.getAttribute('aria-label') === 'Load Slot 1');
      expect(loadSlot1Btn).toBeDefined();
      loadSlot1Btn!.click();
      await new Promise((r) => setTimeout(r, 30));
      expect(hydrateCalls).toHaveLength(1);
      expect(hydrateCalls[0]).toEqual({
        roomId: roomA.id,
        skipRpgEnterZone: true,
        skipAutosave: true,
      });

      ctrl!.dispose();
      expect(topbarEl.querySelector('#rpg-bag-btn')).toBeNull();
    } finally {
      restore();
    }
  });
});

describe('PR 11B Studio In-Process Play Mode Parity (Real 127.0.0.1 HTTP)', () => {
  it('supports inventoryView, questJournal, prop-transition, use-item, save CW1., load, and 409 SNAPSHOT_PACK_MISMATCH migrate', async () => {
    const base = makeTempDir('cw-pr11b-studio-');
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
    });
    runningServers.push(srv);

    const project = buildPr11bWorld();
    srv.store.saveProject(project);

    const headers = {
      'Content-Type': 'application/json',
      'X-Charter-Token': srv.csrfToken,
    };

    // Start in-process Play Mode
    const startRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'in-process', seed: 101 }),
    });
    expect(startRes.status).toBe(200);
    const startState = (await startRes.json()) as RpgSessionState;
    expect(startState.inventoryView?.length).toBeGreaterThanOrEqual(4);
    expect(startState.questJournal?.find((q) => q.questId === 'patrol-rounds')?.status).toBe('active');

    // Inspect multi-transition iron-chest -> populates activeHotspotPrompt instead of silently firing
    const inspRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ verb: 'inspect', targetIds: ['iron-chest'] }),
    });
    const inspBody = (await inspRes.json()) as { state: RpgSessionState };
    expect(inspBody.state.activeHotspotPrompt?.interactableId).toBe('iron-chest');
    expect(inspBody.state.activeHotspotPrompt?.transitions).toHaveLength(2);

    // Execute prop-transition unlock-key -> opens chest, clears activeHotspotPrompt, grants sanctum-relic
    const trRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        verb: 'prop-transition',
        targetIds: ['iron-chest'],
        parameters: { transitionId: 'unlock-key' },
      }),
    });
    const trBody = (await trRes.json()) as { state: RpgSessionState };
    expect(trBody.state.activeHotspotPrompt).toBeNull();
    expect(trBody.state.inventory).toContain('sanctum-relic');

    // Use consumable item via verb: 'use-item'
    const useRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ verb: 'use-item', toolId: 'healing-draught' }),
    });
    const useBody = (await useRes.json()) as { state: RpgSessionState };
    expect(useBody.state.globals?.drank_draught).toBe(true);

    // Save returns both serialized .cwsave.json and CW1. clipboardCode
    const saveRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/save`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as {
      serialized: string;
      clipboardCode: string;
      tick: number;
    };
    expect(saved.clipboardCode.startsWith('CW1.')).toBe(true);

    // Load CW1. clipboard code cleanly restores exact stateHash
    const savedHash = useBody.state.stateHash;
    const loadClipRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ clipboardCode: saved.clipboardCode }),
    });
    expect(loadClipRes.status).toBe(200);
    const loadClipBody = (await loadClipRes.json()) as { state: RpgSessionState };
    expect(loadClipBody.state.stateHash).toBe(savedHash);

    // Simulate older-pack checkpoint -> returns 409 SNAPSHOT_PACK_MISMATCH, then migrate: true returns 200!
    const oldSnap = JSON.parse(saved.serialized) as Record<string, unknown>;
    oldSnap.contentPackHash = 'd'.repeat(64);
    const oldJson = JSON.stringify(oldSnap);

    const mismatchRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson: oldJson }),
    });
    expect(mismatchRes.status).toBe(409);
    const mismatchBody = (await mismatchRes.json()) as { error: string; backupJson?: string };
    expect(mismatchBody.error).toBe('SNAPSHOT_PACK_MISMATCH');
    expect(mismatchBody.backupJson).toBe(oldJson);

    const migrateRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson: oldJson, migrate: true }),
    });
    expect(migrateRes.status).toBe(200);
    const migrateBody = (await migrateRes.json()) as {
      state: RpgSessionState;
      migrated?: { flagsKept: string[]; itemsKept: string[] };
    };
    expect(migrateBody.migrated?.flagsKept).toContain('drank_draught');
    expect(migrateBody.migrated?.itemsKept).toContain('sanctum-relic');

    // Exercise additional in-process Studio parity branches: retryable fail, close-prop-prompt, bad use-item,
    // missing prop target, load rawJson, bad load inputs, and 409 when stopped
    const failTr = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        verb: 'prop-transition',
        targetIds: ['locked-shrine'],
        parameters: { transitionId: 'open-shrine' },
      }),
    });
    expect(failTr.status).toBe(200);
    expect(((await failTr.json()) as { state: RpgSessionState }).state.activeHotspotPrompt?.interactableId).toBe(
      'locked-shrine',
    );

    const closePrompt = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ verb: 'close-prop-prompt' }),
    });
    expect(((await closePrompt.json()) as { state: RpgSessionState }).state.activeHotspotPrompt).toBeNull();

    const missingTr = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ verb: 'prop-transition', targetIds: ['no-prop'], parameters: { transitionId: 'x' } }),
    });
    expect(missingTr.status).toBe(200);

    const badUse = await fetch(`${srv.url}/api/projects/${project.id}/rpg/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ verb: 'use-item', toolId: 'nonexistent-potion' }),
    });
    expect(badUse.status).toBe(200);

    const loadJsonOk = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson: saved.serialized }),
    });
    expect(loadJsonOk.status).toBe(200);

    const emptyLoad = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(emptyLoad.status).toBe(400);

    const corruptLoad = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson: '{not-json' }),
    });
    expect(corruptLoad.status).toBe(400);

    const tamperedOld = JSON.parse(oldJson) as Record<string, unknown>;
    tamperedOld.stateHash = '0'.repeat(32);
    const badOldRes = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson: JSON.stringify(tamperedOld) }),
    });
    expect(badOldRes.status).toBe(400);

    await fetch(`${srv.url}/api/projects/${project.id}/rpg/stop`, { method: 'POST', headers, body: '{}' });
    const stoppedLoad = await fetch(`${srv.url}/api/projects/${project.id}/rpg/load`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson: saved.serialized }),
    });
    expect(stoppedLoad.status).toBe(409);
  });
});
