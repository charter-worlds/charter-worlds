// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/pr12b-encounter-hud-audio.test.ts
// PR 12B verification:
// - AmbientDuckCoordinator activeDucks min-aggregator + LocalFoleySynth numeric ducking
// - RpgAudioController AudioDirector ms clock, +180 ms multi-actor stagger, 15 ms early-advance fade,
//   sfxStingerGain <= 0.22, global Mute compliance, and reset()
// - EncounterHudController WCAG 2.1 AA keyboard invariants (radiogroup ArrowLeft/Right separate from Tab,
//   0-stamina focus preservation never dropping to document.body, consumable picker, \u200B dedup toggle,
//   WCAG 2.3.1 flash-safe vignette + prefers-reduced-motion, Victory & Defeat Recovery bar)
// - DialogueDrawer Disposition Pill (Trusted/Friendly/Neutral/Wary/Feared), [Confront], blockedEquippedOnly
// - InventoryDrawer 5-slot Equipment Loadout + effective stats + Requires: tags
// - LazyPlayerRpgController 10 Hz WalkGrid DDA LOS proximity aggro, retreat truce (+1.5 m), engageOnEntry,
//   mid-encounter Saves block, pre/post autosave, and PortalOverlayController hostile Confront pins
// - Studio Play Mode in-process HTTP parity (equip/unequip/confront/combat/rewind/press-on-wounded)
// - Bundle budget gate (index-*.js <= 30,450 B gz9, rpg-engine-*.js <= 128,000 B / 125.0 KiB gz9)

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalFoleySynth } from '../src/client/foley-synth.js';
import { PortalOverlayController } from '../src/client/portal-overlay.js';
import {
  DialogueDrawerController,
  resolveDispositionPillLabel,
} from '../src/player/dialogue-drawer.js';
import {
  EncounterHudController,
  humanizeCombatStatus,
} from '../src/player/encounter-hud.js';
import {
  AmbientDuckCoordinator,
  RpgAudioController,
  resolveProceduralCue,
  type DuckableAudioBusHost,
} from '../src/player/rpg-audio.js';
import { InventoryDrawerController } from '../src/player/rpg-drawers.js';
import { createLazyPlayerRpgController } from '../src/player/rpg-engine.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import type {
  ActiveDialogueView,
  EncounterStateView,
  EquipmentLoadoutView,
  InventoryItemView,
  RpgSessionState,
} from '../src/shared/rpg-types.js';
import { createStarterTownProject, type WalkWorldProject } from '../src/shared/schema.js';
import { WALK_CELL_BLOCKED, type DecodedWalkGrid } from '../src/shared/walk-grid-runtime.js';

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
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Strict Zero-innerHTML / Zero-Inline-Style Fake DOM Harness
// ---------------------------------------------------------------------------

class FakeClassList {
  private readonly set = new Set<string>();
  constructor(private readonly owner: FakeElement) {}
  syncFrom(className: string): void {
    this.set.clear();
    for (const part of className.split(/\s+/)) {
      if (part) this.set.add(part);
    }
  }
  private flush(): void {
    this.owner._syncClassString(Array.from(this.set).join(' '));
  }
  add(...tokens: string[]): void {
    for (const t of tokens) if (t) this.set.add(t);
    this.flush();
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.set.delete(t);
    this.flush();
  }
  toggle(token: string, force?: boolean): boolean {
    const next = force !== undefined ? force : !this.set.has(token);
    if (next) this.set.add(token);
    else this.set.delete(token);
    this.flush();
    return next;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

class FakeElement {
  readonly tagName: string;
  id = '';
  private _className = '';
  readonly classList: FakeClassList;
  hidden = false;
  disabled = false;
  type = '';
  accept = '';
  value = '';
  placeholder = '';
  rows = 0;
  htmlFor = '';
  tabIndex = 0;
  title = '';
  offsetWidth = 100;
  dataset: Record<string, string> = {};
  readonly style: Record<string, string | ((k: string, v: string) => void)> = {
    setProperty: (k: string, v: string) => {
      this.style[k] = v;
    },
  };
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  private _text = '';
  private readonly listeners = new Map<string, Array<(ev: Record<string, unknown>) => void>>();

  constructor(
    tagName: string,
    private readonly doc: FakeDocument,
  ) {
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList(this);
  }

  get className(): string {
    return this._className;
  }
  set className(v: string) {
    this._className = String(v ?? '');
    this.classList.syncFrom(this._className);
  }
  _syncClassString(v: string): void {
    this._className = v;
  }

  get isConnected(): boolean {
    if (this === this.doc.body) return true;
    let cur = this.parentElement;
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
    throw new Error('innerHTML getter forbidden');
  }
  set innerHTML(_v: string) {
    throw new Error('innerHTML setter forbidden — XSS violation');
  }

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  setAttribute(name: string, val: string): void {
    if (name.toLowerCase() === 'style') throw new Error('Inline style attribute forbidden by CSP');
    this.attributes.set(name, String(val));
    if (name === 'id') this.id = String(val);
    if (name === 'tabindex') this.tabIndex = Number(val);
  }

  getAttribute(name: string): string | null {
    if (name === 'tabindex') return String(this.tabIndex);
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
    for (const fn of list) fn({ target: this, stopPropagation() {}, ...ev });
  }

  click(): void {
    if (!this.disabled) this.dispatch('click');
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  closest(selector: string): FakeElement | null {
    const matches = (node: FakeElement): boolean =>
      (selector === '[hidden]' && node.hidden) ||
      (selector.includes('input') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));
    if (matches(this)) return this;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (matches(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  allDescendants(): FakeElement[] {
    const out: FakeElement[] = [];
    for (const c of this.children) {
      out.push(c);
      out.push(...c.allDescendants());
    }
    return out;
  }

  private matchesSimple(sel: string): boolean {
    const s = sel.trim();
    if (s.startsWith('#')) return this.id === s.slice(1);
    if (s.startsWith('.')) return this.classList.contains(s.slice(1));
    if (s === '[role="radio"]') return this.getAttribute('role') === 'radio';
    const verbMatch = s.match(/^\[data-enc-verb="([^"]+)"\]$/);
    if (verbMatch) return this.dataset.encVerb === verbMatch[1];
    const slotMatch = s.match(/^\[data-slot="([^"]+)"\]$/);
    if (slotMatch) return this.dataset.slot === slotMatch[1];
    if (s === 'button') return this.tagName === 'BUTTON';
    if (s.startsWith('button:not(:disabled)')) {
      if (this.tagName !== 'BUTTON' || this.disabled) return false;
      if (s.includes(':not([hidden])') && this.hidden) return false;
      if (s.includes(':not([tabindex="-1"])') && this.tabIndex === -1) return false;
      return true;
    }
    if (s === '[tabindex="0"]') return this.tabIndex === 0;
    if (s === 'input:not(:disabled)') return this.tagName === 'INPUT' && !this.disabled;
    if (s === 'textarea:not(:disabled)') return this.tagName === 'TEXTAREA' && !this.disabled;
    if (s === 'select:not(:disabled)') return this.tagName === 'SELECT' && !this.disabled;
    return false;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const parts = selector.split(',').map((p) => p.trim());
    return this.allDescendants().filter((el) => parts.some((p) => el.matchesSimple(p)));
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeDocument {
  readonly body: FakeElement;
  activeElement: FakeElement | null = null;
  pointerLockElement: FakeElement | null = null;
  exitPointerLockCalls = 0;

  constructor() {
    this.body = new FakeElement('body', this);
    this.activeElement = this.body;
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  exitPointerLock(): void {
    this.exitPointerLockCalls += 1;
    this.pointerLockElement = null;
  }
}

function withFakeDom<T>(
  fn: (doc: FakeDocument, opts: { setReducedMotion: (v: boolean) => void }) => T | Promise<T>,
): Promise<T> {
  const prevDoc = globalThis.document;
  const prevEl = globalThis.Element;
  const prevHtmlEl = globalThis.HTMLElement;
  const prevBtn = globalThis.HTMLButtonElement;
  const prevWin = globalThis.window;

  let reducedMotion = false;
  const doc = new FakeDocument();
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).Element = FakeElement;
  (globalThis as Record<string, unknown>).HTMLElement = FakeElement;
  (globalThis as Record<string, unknown>).HTMLButtonElement = FakeElement;
  (globalThis as Record<string, unknown>).window = {
    matchMedia: (q: string) => ({
      matches: q.includes('prefers-reduced-motion') ? reducedMotion : false,
    }),
  };

  const restore = () => {
    (globalThis as Record<string, unknown>).document = prevDoc;
    (globalThis as Record<string, unknown>).Element = prevEl;
    (globalThis as Record<string, unknown>).HTMLElement = prevHtmlEl;
    (globalThis as Record<string, unknown>).HTMLButtonElement = prevBtn;
    (globalThis as Record<string, unknown>).window = prevWin;
  };

  return Promise.resolve()
    .then(() =>
      fn(doc, {
        setReducedMotion: (v: boolean) => {
          reducedMotion = v;
        },
      }),
    )
    .finally(restore);
}

function keyEv(key: string, code: string, extra: Partial<KeyboardEvent> = {}): KeyboardEvent {
  let prevented = false;
  return {
    key,
    code,
    repeat: false,
    shiftKey: false,
    preventDefault() {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
    ...extra,
  } as unknown as KeyboardEvent;
}

// ---------------------------------------------------------------------------
// Mock WebAudio Graph for AudioDirector / Stinger / Ducking Verification
// ---------------------------------------------------------------------------

interface MockAudioParam {
  value: number;
  setCalls: Array<{ v: number; t: number }>;
  linearRamps: Array<{ v: number; t: number }>;
  expRamps: Array<{ v: number; t: number }>;
  cancelCalls: number[];
  setValueAtTime(v: number, t: number): void;
  linearRampToValueAtTime(v: number, t: number): void;
  exponentialRampToValueAtTime(v: number, t: number): void;
  cancelScheduledValues(t: number): void;
}

function makeParam(initial = 1): MockAudioParam {
  const p: MockAudioParam = {
    value: initial,
    setCalls: [],
    linearRamps: [],
    expRamps: [],
    cancelCalls: [],
    setValueAtTime(v: number, t: number) {
      p.value = v;
      p.setCalls.push({ v, t });
    },
    linearRampToValueAtTime(v: number, t: number) {
      p.value = v;
      p.linearRamps.push({ v, t });
    },
    exponentialRampToValueAtTime(v: number, t: number) {
      p.value = v;
      p.expRamps.push({ v, t });
    },
    cancelScheduledValues(t: number) {
      p.cancelCalls.push(t);
    },
  };
  return p;
}

function createMockAudioBus(initialTime = 10.0) {
  const gains: Array<{ gain: MockAudioParam; connectedTo: unknown[] }> = [];
  const oscillators: Array<{
    type: OscillatorType;
    frequency: MockAudioParam;
    startedAt: number | null;
    stoppedAt: number | null;
    connectedTo: unknown[];
  }> = [];

  const output = {
    gain: makeParam(1),
    connectedTo: [] as unknown[],
    connect(dest: unknown) {
      this.connectedTo.push(dest);
    },
    disconnect() {},
  };

  let curTime = initialTime;
  const ctx = {
    state: 'running' as AudioContextState,
    get currentTime() {
      return curTime;
    },
    setCurrentTime(t: number) {
      curTime = t;
    },
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    createGain() {
      const g = {
        gain: makeParam(1),
        connectedTo: [] as unknown[],
        connect(dest: unknown) {
          g.connectedTo.push(dest);
        },
        disconnect() {},
      };
      gains.push(g);
      return g as unknown as GainNode;
    },
    createOscillator() {
      const o = {
        type: 'sine' as OscillatorType,
        frequency: makeParam(440),
        startedAt: null as number | null,
        stoppedAt: null as number | null,
        connectedTo: [] as unknown[],
        connect(dest: unknown) {
          o.connectedTo.push(dest);
        },
        start(t = 0) {
          o.startedAt = t;
        },
        stop(t = 0) {
          o.stoppedAt = t;
        },
      };
      oscillators.push(o);
      return o as unknown as OscillatorNode;
    },
  };

  const duckLevels: Array<boolean | number> = [];
  let muted = false;
  const host: DuckableAudioBusHost = {
    getAudioBus: () => ({
      ctx: ctx as unknown as AudioContext,
      output: output as unknown as GainNode,
    }),
    setAmbientDuck: (level) => {
      duckLevels.push(level);
    },
    isMuted: () => muted,
  };

  return {
    ctx,
    output,
    gains,
    oscillators,
    duckLevels,
    host,
    setMuted: (m: boolean) => {
      muted = m;
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture Builder for Spatial Aggro, Equipment & Encounter Tests
// ---------------------------------------------------------------------------

function makeCombatFixtureProject(opts: { engageOnEntry?: boolean; aggroRadiusMeters?: number } = {}): WalkWorldProject {
  const base = createStarterTownProject();
  const roomA = base.rooms[0]!;
  const roomB = base.rooms[1]!;

  roomA.id = 'entry-hall';
  roomA.name = 'Entry Hall';
  roomB.id = 'crypt-hall';
  roomB.name = 'Crypt Hall';
  base.startingRoomId = 'entry-hall';
  base.exits = [
    {
      id: 'ex-entry-crypt',
      fromRoomId: 'entry-hall',
      toRoomId: 'crypt-hall',
      bidirectional: true,
      kind: 'archway',
      visualPortalPrompt: 'An iron-framed archway into the crypt.',
      transitionLabel: 'Enter Crypt Hall',
    },
  ];

  roomA.occupants = [
    {
      id: 'warden-npc',
      engineEntityId: 'warden-npc',
      name: 'Brother Anselm',
      role: 'npc',
      appearancePrompt: 'Lantern warden',
      waitForTrigger: true,
      dialogueId: 'dlg-warden',
    },
  ];
  roomB.occupants = [
    {
      id: 'sentinel',
      engineEntityId: 'sentinel',
      name: 'Oathbound Sentinel',
      role: 'hostile',
      appearancePrompt: 'Armored stone guardian',
      waitForTrigger: true,
      dialogueId: 'dlg-sentinel',
      aiProfile: 'territorial',
      faction: 'crypt-guard',
      combatStats: { maxHp: 12, maxStamina: 6, might: 5, agility: 3, will: 3 },
      engageOnEntry: opts.engageOnEntry ?? false,
      ...(opts.aggroRadiusMeters !== undefined ? { aggroRadiusMeters: opts.aggroRadiusMeters } : {}),
      defeatSetsFlag: 'sentinel_cleared',
      lootItemIds: ['warden-relic'],
    },
    {
      id: 'acolyte',
      engineEntityId: 'acolyte',
      name: 'Hollow Acolyte',
      role: 'hostile',
      appearancePrompt: 'Ashen cultist',
      waitForTrigger: true,
      aiProfile: 'aggressive',
      faction: 'crypt-guard',
      combatStats: { maxHp: 10, maxStamina: 6, might: 4, agility: 3, will: 2 },
    },
  ];

  roomB.neural.bakedSplat = {
    relativePath: 'splats/crypt-hall.ply',
    format: 'ply',
    sha256: 'a'.repeat(64),
    byteLength: 128,
    gaussianCount: 10,
    provenance: {
      generatorId: 'procedural',
      license: 'MIT',
      commercialUseAllowed: true,
      bakedAt: '2026-12-13T00:00:00.000Z',
    },
    spawnPose: { position: [0, 1.65, 0], yawDeg: 0, moveRadiusMeters: 6 },
    occupantAnchors: {
      sentinel: {
        position: [0, 0, -3],
        facingYawDeg: 0,
        interactRadiusMeters: 2.0,
        solid: true,
        collisionRadiusMeters: 0.3,
        dialogueId: 'dlg-sentinel',
      },
      acolyte: {
        position: [2, 0, -3],
        facingYawDeg: 0,
        interactRadiusMeters: 2.0,
        solid: true,
        collisionRadiusMeters: 0.3,
      },
    },
  };

  base.rpg = {
    enabled: true,
    seed: 42,
    rulesetId: 'standard-v1',
    playerName: 'Traveler',
    savePersistence: 'opt-in-browser',
    startingInventory: ['iron-mace', 'votive-tonic', 'restricted-blade'],
    items: [
      {
        id: 'iron-mace',
        name: 'Warden Mace',
        description: 'Weighted chapel mace.',
        equipment: {
          slot: 'weapon',
          rarity: 'uncommon',
          statModifiers: { might: 3 },
        },
      },
      {
        id: 'restricted-blade',
        name: 'Archon Blade',
        description: 'Requires archon seal.',
        equipment: {
          slot: 'weapon',
          rarity: 'rare',
          statModifiers: { might: 5 },
          requiredTags: ['archon'],
        },
      },
      {
        id: 'votive-tonic',
        name: 'Monastery Tonic',
        description: 'Restores 6 HP.',
        usable: {
          consumeOnUse: true,
          useText: 'You drink the warm tonic and recover strength.',
          resourceDeltas: { hp: 6 },
        },
      },
      {
        id: 'warden-relic',
        name: 'Crypt Key',
        unique: true,
      },
    ],
    quests: [],
    dialogues: [
      {
        id: 'dlg-warden',
        speakers: ['warden-npc'],
        entryNodeId: 'root',
        nodes: {
          root: {
            id: 'root',
            speaker: 'Brother Anselm',
            text: 'May the lantern light your path.',
            choices: [
              {
                id: 'trade-mace',
                text: 'Offer Warden Mace',
                nextNodeId: 'done',
                effects: [{ type: 'remove-item', params: { itemId: 'iron-mace' } }],
              },
            ],
          },
          done: { id: 'done', speaker: 'Brother Anselm', text: 'Accepted.' },
        },
      },
      {
        id: 'dlg-sentinel',
        speakers: ['sentinel'],
        entryNodeId: 'halt',
        nodes: {
          halt: {
            id: 'halt',
            speaker: 'Oathbound Sentinel',
            text: 'None pass the crypt threshold without trial.',
            choices: [
              {
                id: 'challenge',
                text: 'Draw steel and challenge the Sentinel',
                nextNodeId: 'fight',
                effects: [{ type: 'start-encounter', params: { targetId: 'sentinel' } }],
              },
              {
                id: 'step-back',
                text: 'Step back',
                nextNodeId: 'retreat',
              },
            ],
          },
          retreat: { id: 'retreat', speaker: 'Oathbound Sentinel', text: 'Wise.' },
        },
      },
    ],
  };
  return base;
}

// ---------------------------------------------------------------------------
// 1. AmbientDuckCoordinator Min-Aggregator & LocalFoleySynth Numeric Ducking
// ---------------------------------------------------------------------------

describe('PR 12B — AmbientDuckCoordinator Min-Aggregator & RpgAudioController', () => {
  it('preserves voice -18 LUFS ducking when a shorter AudioDirector stinger ends mid-sentence', () => {
    const mock = createMockAudioBus(10.0);
    const coordinator = new AmbientDuckCoordinator(mock.host);
    const voiceAdapter = coordinator.createVoiceHostAdapter()!;

    // Voice starts -> ducks ambient to 0.28
    voiceAdapter.setAmbientDuck(true);
    expect(coordinator.getEffectiveDuckLevel()).toBeCloseTo(0.28, 3);
    expect(mock.duckLevels.at(-1)).toBeCloseTo(0.28, 3);

    // Director stinger starts -> sets 0.55, min(0.28, 0.55) stays 0.28
    coordinator.setDuck('director', 0.55);
    expect(coordinator.getEffectiveDuckLevel()).toBeCloseTo(0.28, 3);
    expect(coordinator.getActiveSources().size).toBe(2);

    // Director stinger ends after 0.6s -> MUST keep voice's 0.28 duck intact!
    coordinator.setDuck('director', null);
    expect(coordinator.getEffectiveDuckLevel()).toBeCloseTo(0.28, 3);
    expect(mock.duckLevels.at(-1)).toBeCloseTo(0.28, 3);

    // Voice finishes -> restores 1.0
    voiceAdapter.setAmbientDuck(false);
    expect(coordinator.getEffectiveDuckLevel()).toBe(1.0);
    expect(mock.duckLevels.at(-1)).toBe(1.0);

    // LocalFoleySynth numeric + boolean compatibility & clamping
    const foley = new LocalFoleySynth();
    foley.setAmbientDuck(true);
    expect(foley.getAmbientDuckLevel()).toBeCloseTo(0.28, 3);
    foley.setAmbientDuck(0.55);
    expect(foley.getAmbientDuckLevel()).toBeCloseTo(0.55, 3);
    foley.setAmbientDuck(0.01); // clamped to 0.1
    expect(foley.getAmbientDuckLevel()).toBeCloseTo(0.1, 3);
    foley.setAmbientDuck(false);
    expect(foley.getAmbientDuckLevel()).toBe(1.0);
    foley.dispose();
  });

  it('staggers multi-actor stingers by +180 ms under sfxStingerGain <= 0.22, fades early advance in 15 ms, and honors Mute & reset()', () => {
    vi.useFakeTimers();
    const mock = createMockAudioBus(10.0);
    let clock = 1000;
    const audio = new RpgAudioController({
      audioBus: mock.host,
      nowMs: () => clock,
    });

    // All 8 procedural cue aliases resolve deterministically
    expect(resolveProceduralCue('combat.damage.applied')).toBe('combat.hit');
    expect(resolveProceduralCue('combat.contact.miss')).toBe('combat.miss');
    expect(resolveProceduralCue('combat.guard.start')).toBe('combat.guard');
    expect(resolveProceduralCue('combat.victory')).toBe('combat.victory');
    expect(resolveProceduralCue('combat.defeat')).toBe('combat.defeat');
    expect(resolveProceduralCue('combat.disengage.success')).toBe('combat.retreat');
    expect(resolveProceduralCue('item.equipped')).toBe('item.equipped');
    expect(resolveProceduralCue('quest.advanced')).toBe('quest.advanced');
    expect(resolveProceduralCue('unknown.event')).toBeNull();

    // Round with 3 distinct cues -> staggered at 10.00, 10.18, 10.36
    const res = audio.presentEncounterRound({
      sceneText: 'You strike the Sentinel and raise your guard.',
      events: [
        { type: 'combat.damage.applied', actorId: 'player', targetId: 'sentinel', summary: 'Hit' },
        { type: 'combat.guard.start', actorId: 'sentinel', summary: 'Guard' },
      ],
      outcome: 'victory',
      playerId: 'player',
    });

    expect(res.playedCues).toEqual(['combat.hit', 'combat.guard', 'combat.victory']);
    // First created GainNode is sfxStingerGain <= 0.22 connected directly to outputMuteGain
    const stingerBus = mock.gains[0]!;
    expect(stingerBus.gain.value).toBeLessThanOrEqual(0.22);
    expect(stingerBus.connectedTo).toContain(mock.output);

    // Second created GainNode is roundGain #1
    const round1Bus = mock.gains[1]!;
    expect(round1Bus.connectedTo).toContain(stingerBus);

    // Oscillator start times must reflect 0 ms, +180 ms, +360 ms stagger clusters
    const starts = mock.oscillators.map((o) => Number((o.startedAt ?? 0).toFixed(3)));
    expect(starts).toContain(10.0);
    expect(starts).toContain(10.18);
    expect(starts).toContain(10.36);

    // Advancing early triggers a 15 ms pop-free linear fade on round1Bus
    mock.ctx.setCurrentTime(10.25);
    clock = 1500;
    expect(audio.playCue('item.equipped')).toBe(true);
    // Cooldown suppresses immediate duplicate within 120 ms
    expect(audio.playCue('item.equipped')).toBe(false);
    expect(round1Bus.gain.linearRamps.some((r) => Math.abs(r.t - 10.265) < 0.002 && r.v <= 0.001)).toBe(
      true,
    );

    // Reset clears cooldown & director duck immediately
    audio.reset();
    expect(audio.ducks.getEffectiveDuckLevel()).toBe(1.0);
    expect(audio.playCue('item.equipped')).toBe(true);

    // Mute blocks all new oscillators
    const countBeforeMute = mock.oscillators.length;
    mock.setMuted(true);
    clock = 3000;
    audio.playCue('quest.advanced');
    expect(mock.oscillators.length).toBe(countBeforeMute);

    // Director duck timer releases cleanly
    mock.setMuted(false);
    clock = 4000;
    audio.playCue('combat.miss');
    expect(audio.ducks.getEffectiveDuckLevel()).toBeCloseTo(0.55, 3);
    vi.advanceTimersByTime(1000);
    expect(audio.ducks.getEffectiveDuckLevel()).toBe(1.0);

    audio.dispose();
  });
});

// ---------------------------------------------------------------------------
// 2. EncounterHudController, DialogueDrawer & InventoryDrawer WCAG 2.1 AA
// ---------------------------------------------------------------------------

describe('PR 12B — WCAG 2.1 AA Encounter HUD, 5-Slot Loadout & Disposition Pill', () => {
  it('enforces multi-target radiogroup, 0-stamina focus preservation, consumable picker, \\u200B dedup, reduced-motion vignette, and Defeat Recovery', async () => {
    await withFakeDom((doc, { setReducedMotion }) => {
      const mount = doc.createElement('div');
      const fallback = doc.createElement('button');
      doc.body.appendChild(mount);
      doc.body.appendChild(fallback);
      fallback.focus();

      const actions: Array<{ verb: string; targetId?: string; itemId?: string }> = [];
      let rewound = 0;
      let pressedWounded = 0;
      let openedSave = 0;
      let continuedVictory = 0;

      const hud = new EncounterHudController(
        mount as unknown as HTMLElement,
        {
          onAction: (verb, opts) => actions.push({ verb, ...opts }),
          onRewind: () => {
            rewound += 1;
          },
          onPressOnWounded: () => {
            pressedWounded += 1;
          },
          onOpenLoadSave: () => {
            openedSave += 1;
          },
          onContinueAfterVictory: () => {
            continuedVictory += 1;
          },
        },
        fallback as unknown as HTMLElement,
      );

      const baseEnc = (overrides: Partial<EncounterStateView> = {}): EncounterStateView => ({
        active: true,
        roomId: 'crypt-hall',
        round: 1,
        outcome: 'ongoing',
        canRewind: true,
        player: {
          entityId: 'player',
          name: 'Traveler',
          side: 'player',
          hp: 10,
          maxHp: 14,
          stamina: 2,
          maxStamina: 6,
          statuses: ['guarded'],
          defeated: false,
        },
        allies: [
          {
            entityId: 'anselm',
            name: 'Brother Anselm',
            side: 'ally',
            hp: 12,
            maxHp: 12,
            stamina: 4,
            maxStamina: 4,
            statuses: [],
            defeated: false,
          },
        ],
        hostiles: [
          {
            entityId: 'sentinel',
            name: 'Oathbound Sentinel',
            side: 'hostile',
            hp: 12,
            maxHp: 12,
            stamina: 6,
            maxStamina: 6,
            statuses: ['off_balance'],
            defeated: false,
          },
          {
            entityId: 'acolyte',
            name: 'Hollow Acolyte',
            side: 'hostile',
            hp: 8,
            maxHp: 10,
            stamina: 6,
            maxStamina: 6,
            statuses: [],
            defeated: false,
          },
        ],
        recentLog: ['Encounter started.'],
        ...overrides,
      });

      const consumables: InventoryItemView[] = [
        {
          id: 'votive-tonic',
          name: 'Monastery Tonic',
          count: 2,
          usable: { consumeOnUse: true, useText: 'Healed.', canUseHere: true },
        },
      ];

      expect(humanizeCombatStatus('off_balance')).toBe('Off-Balance');
      expect(humanizeCombatStatus('frost_burn')).toBe('Frost Burn');

      // Render ongoing multi-target encounter with damageFlash under reduced-motion = false
      hud.render({
        encounter: baseEnc(),
        consumables,
        summaryText: 'You brace before the stone sentinel.',
        hasSavedSlots: true,
        damageFlash: true,
      });

      const hudEl = hud.getElement() as unknown as FakeElement;
      expect(hudEl.getAttribute('role')).toBe('dialog');
      expect(hudEl.getAttribute('aria-modal')).toBe('true');
      expect(hudEl.textContent).toContain('10 / 14 HP');
      expect(hudEl.textContent).toContain('Guarded');
      expect(hudEl.textContent).toContain('Off-Balance');
      expect(hudEl.querySelector('.cw-enc-vignette')?.classList.contains('active')).toBe(true);

      // Focus moves into radiogroup -> ArrowRight cycles target to acolyte without Tab leaving
      const radios = hudEl.querySelectorAll('[role="radio"]');
      expect(radios).toHaveLength(2);
      radios[0]!.focus();
      expect(hud.handleKeyDown(keyEv('ArrowRight', 'ArrowRight'))).toBe(true);
      expect(hud.getSelectedTargetId()).toBe('acolyte');
      expect(doc.activeElement).toBe(radios[1]);

      // Digit1 strikes selected target (acolyte)
      expect(hud.handleKeyDown(keyEv('1', 'Digit1'))).toBe(true);
      expect(actions.at(-1)).toEqual({ verb: 'attack', targetId: 'acolyte' });

      // KeyB triggers Brace
      expect(hud.handleKeyDown(keyEv('b', 'KeyB'))).toBe(true);
      expect(actions.at(-1)).toEqual({ verb: 'brace' });

      // Digit4 opens inline consumable picker -> Escape closes and returns focus to [4] Use Item
      expect(hud.handleKeyDown(keyEv('4', 'Digit4'))).toBe(true);
      const itemBtns = hudEl.querySelectorAll('.cw-enc-item-btn');
      expect(itemBtns).toHaveLength(1);
      expect(hud.handleKeyDown(keyEv('Escape', 'Escape'))).toBe(true);
      expect(doc.activeElement?.dataset.encVerb).toBe('use');

      // Re-open picker and click consumable
      expect(hud.handleKeyDown(keyEv('4', 'Digit4'))).toBe(true);
      hudEl.querySelector('.cw-enc-item-btn')!.click();
      expect(actions.at(-1)).toEqual({ verb: 'use', itemId: 'votive-tonic' });

      // 0-stamina focus preservation: focus is on Strike -> re-render with stamina=0
      // Strike uses aria-disabled="true" (NOT native disabled) and focus advances to Guard (NEVER body!)
      hudEl.querySelector('[data-enc-verb="attack"]')!.focus();
      setReducedMotion(true);
      hud.render({
        encounter: baseEnc({
          player: { ...baseEnc().player, stamina: 0 },
        }),
        consumables: [],
        summaryText: 'You brace before the stone sentinel.', // identical consecutive string -> \u200B toggle!
        hasSavedSlots: true,
        damageFlash: true,
      });
      const strikeZero = hudEl.querySelector('[data-enc-verb="attack"]')!;
      expect(strikeZero.disabled).toBe(false);
      expect(strikeZero.getAttribute('aria-disabled')).toBe('true');
      expect(doc.activeElement?.dataset.encVerb).toBe('guard');
      expect(doc.activeElement).not.toBe(doc.body);
      expect(hudEl.querySelector('#cw-enc-summary')?.textContent).toBe(
        'You brace before the stone sentinel.\u200B',
      );
      // Clicking aria-disabled Strike announces hint & keeps focus on Guard
      strikeZero.click();
      expect(doc.activeElement?.dataset.encVerb).toBe('guard');

      // Victory screen -> Enter continues
      hud.render({
        encounter: baseEnc({ outcome: 'victory', active: false }),
        consumables: [],
        summaryText: 'All foes defeated.',
        hasSavedSlots: true,
        lootGranted: ['Crypt Key'],
        flagsChanged: ['sentinel_cleared'],
      });
      expect(hudEl.textContent).toContain('Loot: Crypt Key');
      expect(hud.handleKeyDown(keyEv('Enter', 'Enter'))).toBe(true);
      expect(continuedVictory).toBe(1);

      // Defeat Recovery bar -> [1] Rewind, [2] Press On Wounded, [3] Load Save Slot
      hud.render({
        encounter: baseEnc({
          outcome: 'defeat',
          active: false,
          player: { ...baseEnc().player, hp: 0 },
        }),
        consumables: [],
        summaryText: 'You collapse on the flagstones.',
        hasSavedSlots: true,
      });
      expect(hud.handleKeyDown(keyEv('1', 'Digit1'))).toBe(true);
      expect(hud.handleKeyDown(keyEv('2', 'Digit2'))).toBe(true);
      expect(hud.handleKeyDown(keyEv('3', 'Digit3'))).toBe(true);
      expect(rewound).toBe(1);
      expect(pressedWounded).toBe(1);
      expect(openedSave).toBe(1);

      hud.close(true);
      expect(doc.activeElement).toBe(fallback);
      hud.dispose();
    });
  });

  it('renders Disposition Pill, [Confront], blockedEquippedOnly, 5-Slot Loadout, and Hostile Confront pins safely', async () => {
    await withFakeDom((doc) => {
      expect(
        resolveDispositionPillLabel({ entityId: 'a', trust: 0.6, fear: 0, admiration: 0, familiarity: 0, disposition: 'Friendly' }).label,
      ).toBe('Trusted');
      expect(
        resolveDispositionPillLabel({ entityId: 'a', trust: 0.25, fear: 0, admiration: 0, familiarity: 0, disposition: 'Friendly' }).label,
      ).toBe('Friendly');
      expect(
        resolveDispositionPillLabel({ entityId: 'a', trust: -0.25, fear: 0, admiration: 0, familiarity: 0, disposition: 'Wary' }).label,
      ).toBe('Wary');
      expect(
        resolveDispositionPillLabel({ entityId: 'a', trust: 0.8, fear: 0.7, admiration: 0, familiarity: 0, disposition: 'Feared' }).label,
      ).toBe('Feared');
      expect(
        resolveDispositionPillLabel({ entityId: 'a', trust: 0, fear: 0, admiration: 0, familiarity: 0, disposition: 'Neutral' }).label,
      ).toBe('Neutral');

      const mount = doc.createElement('div');
      doc.body.appendChild(mount);

      let confronted = 0;
      const chosen: string[] = [];
      const dlg = new DialogueDrawerController(mount as unknown as HTMLElement, {
        onChoose: (id) => chosen.push(id),
        onContinue: () => {},
        onClose: () => {},
        onConfrontHostile: () => {
          confronted += 1;
        },
      });

      const dlgView: ActiveDialogueView = {
        dialogueId: 'dlg-test',
        nodeId: 'n1',
        speakerId: 'sentinel',
        speakerName: 'Oathbound Sentinel',
        lines: ['State your purpose.'],
        choices: [
          {
            id: 'c-eq',
            index: 0,
            text: 'Offer Warden Mace',
            blockedEquippedOnly: true,
            blockedReason: 'Warden Mace (Equipped — unequip in Bag [I] first)',
          },
          { id: 'c-ok', index: 1, text: 'Step back' },
        ],
        canContinue: false,
        isLeaf: false,
        lastCheck: null,
        flagsChanged: [],
        itemsGranted: [],
      };
      dlg.render(dlgView, {
        attitude: {
          entityId: 'sentinel',
          trust: -0.3,
          fear: 0,
          admiration: 0,
          familiarity: 0,
          disposition: 'Wary',
        },
        canConfrontHostile: true,
      });

      const dlgEl = dlg.getElement() as unknown as FakeElement;
      expect(dlgEl.textContent).toContain('Disposition: Wary');
      expect(dlgEl.textContent).toContain('Equipped — unequip in Bag [I] first');
      // Digit1 blocked on blockedEquippedOnly choice
      dlg.handleKeyDown(keyEv('1', 'Digit1'));
      expect(chosen).toEqual([]);
      // Confront button invokes callback
      dlgEl.querySelector('.cw-dialogue-confront')!.click();
      expect(confronted).toBe(1);
      dlg.dispose();

      // 5-Slot Equipment Loadout in InventoryDrawerController
      const equippedCalls: string[] = [];
      const unequippedCalls: string[] = [];
      const bag = new InventoryDrawerController(mount as unknown as HTMLElement, {
        onUseItem: () => {},
        onEquipItem: (id) => equippedCalls.push(id),
        onUnequipSlot: (sl) => unequippedCalls.push(sl),
        onClose: () => {},
      });
      const loadout: EquipmentLoadoutView = {
        slots: [
          { slot: 'weapon', itemId: 'iron-mace', itemName: 'Warden Mace', statModifiers: { might: 3 } },
          { slot: 'armor', itemId: null, itemName: null },
          { slot: 'accessory', itemId: null, itemName: null },
          { slot: 'tool', itemId: null, itemName: null },
          { slot: 'trinket', itemId: null, itemName: null },
        ],
        baseStats: { might: 3, agility: 3, will: 3 },
        effectiveStats: { might: 6, agility: 3, will: 3 },
        vitals: { hp: 12, maxHp: 12, stamina: 6, maxStamina: 6 },
      };
      const items: InventoryItemView[] = [
        {
          id: 'restricted-blade',
          name: 'Archon Blade',
          count: 1,
          equipment: {
            slot: 'weapon',
            rarity: 'rare',
            statModifiers: { might: 5 },
            requiredTags: ['archon'],
          },
        },
        {
          id: 'cloister-charm',
          name: 'Cloister Charm',
          count: 1,
          equipment: {
            slot: 'trinket',
            rarity: 'uncommon',
            statModifiers: { will: 2 },
          },
        },
      ];
      bag.render(items, undefined, loadout, ['player']);
      const bagEl = bag.getElement() as unknown as FakeElement;
      expect(bagEl.textContent).toContain('Equipped Loadout (5 Slots)');
      expect(bagEl.textContent).toContain('Might 6 (3+3)');
      expect(bagEl.textContent).toContain('Requires: archon');
      const bagBtns = bagEl.querySelectorAll('button');
      expect(bagBtns.find((b) => b.getAttribute('aria-label') === 'Equip Archon Blade')?.disabled).toBe(
        true,
      );
      bagBtns.find((b) => b.getAttribute('aria-label') === 'Equip Cloister Charm')!.click();
      bagBtns.find((b) => b.getAttribute('aria-label')?.startsWith('Unequip Warden Mace'))!.click();
      expect(equippedCalls).toEqual(['cloister-charm']);
      expect(unequippedCalls).toEqual(['weapon']);
      bag.dispose();

      // PortalOverlayController hostile confront pin
      const overlay = new PortalOverlayController(mount as unknown as HTMLElement, {
        onActivatePortal: () => {},
      });
      overlay.setOccupants([
        {
          occupantId: 'acolyte',
          label: 'Hollow Acolyte',
          role: 'hostile',
          position: [0, 1.8, -2],
          interactRadiusMeters: 2.5,
          actionVerb: 'confront',
        },
      ]);
      const pinBtn = mount.querySelector('.occupant-pin')!;
      expect(pinBtn.classList.contains('hostile')).toBe(true);
      expect(pinBtn.title).toBe('Confront Hollow Acolyte');
      expect(pinBtn.textContent).toContain('⚔');
      overlay.dispose();
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Spatial 10 Hz WalkGrid DDA LOS Aggro, Truce, engageOnEntry & Autosave
// ---------------------------------------------------------------------------

describe('PR 12B — Spatial 10 Hz WalkGrid DDA LOS Aggro, Retreat Truce & Modal Lock', () => {
  it('blocks aggro through walls, triggers on clear LOS, enforces +1.5 m truce after retreat, and blocks Saves mid-encounter', async () => {
    await withFakeDom(async (doc) => {
      const mount = doc.createElement('div');
      const topbar = doc.createElement('div');
      doc.body.appendChild(mount);
      doc.body.appendChild(topbar);

      const project = makeCombatFixtureProject({ aggroRadiusMeters: 3.5 });
      const narrations: string[] = [];
      let unlockedCount = 0;
      const yawTargets: Array<readonly [number, number, number]> = [];
      const snappedPoses: Array<{ position: [number, number, number]; yawDeg: number }> = [];

      const ctrl = await createLazyPlayerRpgController({
        project,
        startRoomId: 'crypt-hall',
        mountParent: mount as unknown as HTMLElement,
        topbarEl: topbar as unknown as HTMLElement,
        callbacks: {
          onStateChanged: (n) => {
            if (n) narrations.push(n);
          },
          onPlayChime: () => {},
          onUnlockPointer: () => {
            unlockedCount += 1;
          },
          onFrameYawToward: (pos) => {
            yawTargets.push(pos);
          },
          onSnapToPose: (pose) => {
            snappedPoses.push({ position: [...pose.position], yawDeg: pose.yawDeg });
          },
          getCurrentPose: () => ({ position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 }),
        },
      });
      expect(ctrl).not.toBeNull();

      const entryPose = { position: [0, 1.65, 0] as [number, number, number], yawDeg: 0, pitchDeg: 0 };
      ctrl!.onRoomEntered('crypt-hall', { fromRoomId: 'entry-hall', entryPose });

      // Build a 10x10 WalkGrid (1m cells, origin [-5, -5]) with a solid wall row at z = -1.5 (gz = 3)
      const cells = new Uint16Array(100).fill(0);
      for (let gx = 0; gx < 10; gx++) cells[3 * 10 + gx] = WALK_CELL_BLOCKED;
      const blockedGrid: DecodedWalkGrid = {
        width: 10,
        height: 10,
        cellSizeMeters: 1,
        originX: -5,
        originY: 0,
        originZ: -5,
        heightStepMeters: 0.01,
        cells,
      };

      // 1. Camera at (0, 1.65, -0.5) is 2.5 m from Sentinel at (0, 0, -3) (<= 3.5 m),
      //    but wall at z=-1.5 blocks WalkGrid DDA LOS -> MUST NOT aggro!
      ctrl!.tickSpatialFrame(100, [0, 1.65, -0.5], blockedGrid);
      expect(ctrl!.isEncounterOpen()).toBe(false);

      // 2. Throttle check: 50 ms later (< 100 ms / 10 Hz) even with open grid -> skipped!
      const openGrid: DecodedWalkGrid = { ...blockedGrid, cells: new Uint16Array(100).fill(0) };
      ctrl!.tickSpatialFrame(150, [0, 1.65, -0.5], openGrid);
      expect(ctrl!.isEncounterOpen()).toBe(false);

      // 3. At t=250 ms with clear LOS inside 3.5 m -> aggro triggers, yaw-frames, unlocks pointer!
      ctrl!.tickSpatialFrame(250, [0, 1.65, -0.5], openGrid);
      expect(ctrl!.isEncounterOpen()).toBe(true);
      expect(unlockedCount).toBe(1);
      expect(yawTargets).toHaveLength(1);
      expect(yawTargets[0]).toEqual([0, 0, -3]);

      // 4. Mid-encounter Saves Drawer is blocked
      await ctrl!.openSavesDrawer();
      expect(narrations.at(-1)).toBe('Finish or disengage from the encounter to save.');

      // 5. Disengage -> closes HUD, snaps to lastEntryPose, starts retreat truce
      expect(ctrl!.handleKeyDown(keyEv('5', 'Digit5'))).toBe(true);
      expect(ctrl!.isEncounterOpen()).toBe(false);
      expect(snappedPoses.at(-1)?.position).toEqual([0, 1.65, 0]);

      // 6. Still inside aggroRadiusMeters (2.5 m <= 3.5 m) under truce -> MUST NOT re-aggro!
      ctrl!.tickSpatialFrame(400, [0, 1.65, -0.5], openGrid);
      expect(ctrl!.isEncounterOpen()).toBe(false);

      // 7. Walk past aggroRadiusMeters + 1.5 m (5.5 m > 5.0 m) -> clears truce!
      ctrl!.tickSpatialFrame(600, [0, 1.65, 2.5], openGrid);
      expect(ctrl!.isEncounterOpen()).toBe(false);

      // 8. Re-approach within 3.5 m -> aggros again!
      ctrl!.tickSpatialFrame(800, [0, 1.65, -0.5], openGrid);
      expect(ctrl!.isEncounterOpen()).toBe(true);

      // 9. Equip item & direct confront on non-parleyable hostile (acolyte)
      ctrl!.handleKeyDown(keyEv('5', 'Digit5'));
      const eq = ctrl!.equipItem('iron-mace');
      expect(eq.ok).toBe(true);
      expect(eq.loadout.effectiveStats.might).toBeGreaterThan(eq.loadout.baseStats.might);
      expect(ctrl!.handleOccupantInteract('crypt-hall', 'acolyte')).toBe(true);
      expect(ctrl!.isEncounterOpen()).toBe(true);

      ctrl!.dispose();
    });
  });

  it('triggers engageOnEntry on room entry and falls back to previousRoomId on retreat without infinite loop', async () => {
    await withFakeDom(async (doc) => {
      const mount = doc.createElement('div');
      doc.body.appendChild(mount);

      const project = makeCombatFixtureProject({ engageOnEntry: true });
      const navigated: string[] = [];
      const ctrl = await createLazyPlayerRpgController({
        project,
        startRoomId: 'crypt-hall',
        mountParent: mount as unknown as HTMLElement,
        callbacks: {
          onStateChanged: () => {},
          onPlayChime: () => {},
          onNavigateRoom: (roomId) => {
            navigated.push(roomId);
          },
        },
      });

      ctrl!.onRoomEntered('crypt-hall', {
        fromRoomId: 'entry-hall',
        entryPose: { position: [0, 1.65, 0], yawDeg: 0, pitchDeg: 0 },
      });
      expect(ctrl!.isEncounterOpen()).toBe(true);

      // Retreat from engageOnEntry room navigates back to previousRoomId ('entry-hall')
      ctrl!.handleKeyDown(keyEv('5', 'Digit5'));
      expect(ctrl!.isEncounterOpen()).toBe(false);
      expect(navigated).toEqual(['entry-hall']);

      ctrl!.dispose();
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Studio Play Mode HTTP Parity (`in-process-rpg.ts`) & Bundle Size Gate
// ---------------------------------------------------------------------------

describe('PR 12B — Studio Play Mode HTTP Parity & Player Bundle Gate', () => {
  it('supports equip, unequip, confront, attack/guard/disengage, rewind-encounter & press-on-wounded over real 127.0.0.1 HTTP', async () => {
    const tmp = makeTempDir('cw-pr12b-studio-');
    const server = await createStudioServer({
      worldsDir: join(tmp, 'worlds'),
      ledgerPath: join(tmp, 'ledger.json'),
      port: 0,
    });
    runningServers.push(server);

    const project = makeCombatFixtureProject();
    project.id = 'pr12b-studio-test';
    server.store.saveProject(project);
    const headers = { 'Content-Type': 'application/json', 'X-Charter-Token': server.csrfToken };

    const startRes = await fetch(`${server.url}/api/projects/${project.id}/rpg/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'in-process', seed: 42 }),
    });
    expect(startRes.ok).toBe(true);

    const act = async (body: Record<string, unknown>) => {
      const r = await fetch(`${server.url}/api/projects/${project.id}/rpg/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      expect(r.ok).toBe(true);
      return (await r.json()) as { state: RpgSessionState };
    };

    // Move to crypt-hall, equip Warden Mace, verify combat chips & loadout
    const moved = await act({ verb: 'move', targetIds: ['crypt-hall'] });
    expect(moved.state.locationId).toBe('crypt-hall');
    expect(moved.state.availableActions.some((c) => c.verb === 'confront' && c.group === 'combat')).toBe(
      true,
    );

    const eq = await act({ verb: 'equip', toolId: 'iron-mace' });
    expect(eq.state.equipmentLoadout?.slots.find((s) => s.slot === 'weapon')?.itemId).toBe('iron-mace');

    // Confront Sentinel -> activeEncounter opens -> attack / brace / reposition / encounter-use / guard -> rewind
    const conf = await act({ verb: 'confront', targetIds: ['sentinel'] });
    expect(conf.state.activeEncounter?.active).toBe(true);
    expect(conf.state.availableActions.filter((c) => c.group === 'move').every((c) => !c.available)).toBe(
      true,
    );

    const struck = await act({ verb: 'attack', targetIds: ['sentinel'] });
    expect(struck.state.activeEncounter?.round).toBeGreaterThanOrEqual(2);
    await act({ verb: 'brace' });
    await act({ verb: 'reposition', targetIds: ['sentinel'] });
    await act({ verb: 'encounter-use', toolId: 'votive-tonic' });
    await act({ verb: 'guard' });

    const rewound = await act({ verb: 'rewind-encounter' });
    expect(rewound.state.activeEncounter).toBeNull();

    const conf2 = await act({ verb: 'confront', targetIds: ['sentinel'] });
    expect(conf2.state.activeEncounter?.active).toBe(true);
    const wounded = await act({ verb: 'press-on-wounded' });
    expect(wounded.state.activeEncounter?.active).toBe(false);

    const conf3 = await act({ verb: 'speak', targetIds: ['acolyte'] }); // direct hostile without dialogue starts encounter
    expect(conf3.state.activeEncounter?.active).toBe(true);
    const dis = await act({ verb: 'disengage' });
    expect(dis.state.activeEncounter?.outcome).toBe('retreat');
    expect(dis.state.activeEncounter?.active).toBe(false);

    const un = await act({ verb: 'unequip', toolId: 'weapon' });
    expect(un.state.equipmentLoadout?.slots.find((s) => s.slot === 'weapon')?.itemId).toBeNull();
  });

  it('enforces PR 12B standalone player bundle ceilings (index-*.js <= 30,450 B, rpg-engine-*.js <= 128,000 B gz9)', () => {
    const assetsDir = join(PLAYER_DIST_DIR, 'assets');
    const files = readdirSync(assetsDir);
    const mainJs = files.find((f) => /^index-.*\.js$/.test(f));
    const rpgJs = files.find((f) => /^rpg-engine-.*\.js$/.test(f));
    expect(mainJs).toBeTruthy();
    expect(rpgJs).toBeTruthy();

    const mainGz = gzipSync(readFileSync(join(assetsDir, mainJs!)), { level: 9 }).byteLength;
    const rpgGz = gzipSync(readFileSync(join(assetsDir, rpgJs!)), { level: 9 }).byteLength;

    expect(mainGz).toBeLessThanOrEqual(30_450);
    expect(rpgGz).toBeLessThanOrEqual(128_000);
  });
});
