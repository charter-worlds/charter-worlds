// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/sidecar-bridge.ts
// Live Phase 2 @ai-rpg-engine/sidecar (v3.12.0) stdio JSON-RPC bridge.
// Speaks byte-exact LSP Content-Length framing over Buffer chunks, enforces the strict
// 5-key submitAction allowlist, drains child stderr, deduplicates submitAction vs sim/tick,
// and cleans up subprocesses cleanly on re-start or process exit.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { computeRoomVisualKey, resolveRoomAnchor } from '../shared/anchor-resolver.js';
import type {
  RpgAvailableActionChip,
  RpgEntitySummary,
  RpgNarrationEntry,
  RpgPackIntakeSummary,
  RpgSessionState,
  RpgVisualBeat,
} from '../shared/rpg-types.js';
import {
  translateRpgEventsToVisualBeat,
  type SidecarFeltLike,
  type SidecarWireEventLike,
} from '../shared/rpg-visual-translator.js';
import {
  StrictSidecarSubmitActionParamsSchema,
  type StrictSidecarSubmitActionParams,
  type WalkWorldProject,
} from '../shared/schema.js';
import { buildSignedPhase2Bundle } from './phase2-manifest.js';

export const DEFAULT_AI_RPG_ENGINE_CLI_PATH = resolve(
  process.cwd(),
  '../../ai-rpg-engine/packages/cli/dist/bin.js',
);

/** JSON pack boot is available on the 4.3 CLI line. Unknown wrappers keep starter semantics. */
export function supportsStandaloneSidecar(cliPath: string): boolean {
  try {
    const path = resolve(dirname(cliPath), '../package.json');
    const pkg = JSON.parse(readFileSync(path, 'utf8')) as { name?: string; version?: string };
    const version = /^4\.(\d+)\.\d+$/.exec(pkg.version ?? '');
    return pkg.name === '@ai-rpg-engine/cli' && version !== null && Number(version[1]) >= 3;
  } catch {
    return false;
  }
}

export class SidecarNotFoundError extends Error {
  readonly code = 'SIDECAR_NOT_FOUND';
  readonly expectedPath: string;
  constructor(expectedPath: string) {
    super(`@ai-rpg-engine CLI binary not found at ${expectedPath}`);
    this.name = 'SidecarNotFoundError';
    this.expectedPath = expectedPath;
  }
}

export function resolveAiRpgEngineCliPath(): string {
  const configured = process.env.AI_RPG_ENGINE_CLI_PATH?.trim();
  if (configured) return resolve(configured);
  for (const rel of [
    '../ai-rpg-engine/packages/cli/dist/bin.js',
    '../../ai-rpg-engine/packages/cli/dist/bin.js',
  ]) {
    const candidate = resolve(process.cwd(), rel);
    if (existsSync(candidate)) return candidate;
  }
  return DEFAULT_AI_RPG_ENGINE_CLI_PATH;
}

export const MAX_LSP_HEADER_BYTES = 8_192;
export const MAX_LSP_FRAME_BYTES = 16_777_216; // 16 MiB

export const SAFE_SUBPROCESS_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'WINDIR',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'LANG',
  'NODE_ENV',
  'NO_COLOR',
] as const;

const SAFE_SUBPROCESS_ENV_UPPER = new Set(SAFE_SUBPROCESS_ENV_KEYS.map((k) => k.toUpperCase()));

/**
 * Builds a minimal, secret-free environment map for spawned sidecar processes.
 * Matches allowlisted keys case-insensitively (for Windows Path/SystemRoot/windir) while
 * stripping GEMINI_API_KEY, GOOGLE_API_KEY, GITHUB_TOKEN, and all other unlisted variables.
 */
export function buildSafeSubprocessEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (SAFE_SUBPROCESS_ENV_UPPER.has(key.toUpperCase())) {
      safe[key] = value;
    }
  }
  return safe;
}

export class LspFrameError extends Error {
  readonly code = 'LSP_FRAME_LIMIT_EXCEEDED';
  constructor(message: string) {
    super(message);
    this.name = 'LspFrameError';
  }
}

/** Byte-exact LSP Content-Length encoder (UTF-8 byte length, never string.length). */
export function encodeLspFrame(message: Record<string, unknown>): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const header = Buffer.from(`Content-Length: ${body.byteLength}\r\n\r\n`, 'ascii');
  return Buffer.concat([header, body]);
}

/** Incremental Buffer-based LSP Content-Length decoder safe against multi-byte UTF-8 splits and OOM floods. */
export class LspFrameReader {
  private buf: Buffer = Buffer.alloc(0);

  constructor(
    private readonly onMessage: (msg: Record<string, unknown>) => void,
    private readonly onError?: (err: Error) => void,
  ) {}

  get bufferedBytes(): number {
    return this.buf.byteLength;
  }

  private fail(err: Error): void {
    this.buf = Buffer.alloc(0);
    if (this.onError) {
      this.onError(err);
      return;
    }
    throw err;
  }

  push(chunk: Buffer): void {
    if (chunk.byteLength === 0) return;
    // Fast pre-concat guard against headerless floods exceeding MAX_LSP_HEADER_BYTES
    if (
      this.buf.byteLength > 0 &&
      this.buf.indexOf('\r\n\r\n') < 0 &&
      chunk.indexOf('\r\n\r\n') < 0 &&
      this.buf.byteLength + chunk.byteLength > MAX_LSP_HEADER_BYTES + 4
    ) {
      this.fail(
        new LspFrameError(
          `LSP header exceeded ${MAX_LSP_HEADER_BYTES} bytes without terminator`,
        ),
      );
      return;
    }

    this.buf = this.buf.byteLength === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    for (;;) {
      const headerEnd = this.buf.indexOf('\r\n\r\n');
      if (headerEnd < 0) {
        if (this.buf.byteLength > MAX_LSP_HEADER_BYTES) {
          this.fail(
            new LspFrameError(
              `LSP header exceeded ${MAX_LSP_HEADER_BYTES} bytes without terminator`,
            ),
          );
        }
        return;
      }
      if (headerEnd > MAX_LSP_HEADER_BYTES) {
        this.fail(
          new LspFrameError(
            `LSP header length ${headerEnd} exceeds ${MAX_LSP_HEADER_BYTES} byte limit`,
          ),
        );
        return;
      }
      const headerStr = this.buf.subarray(0, headerEnd).toString('ascii');
      const match = /Content-Length:\s*(\d+)/i.exec(headerStr);
      if (!match) {
        this.buf = this.buf.subarray(headerEnd + 4);
        continue;
      }
      const byteLen = Number(match[1]);
      if (!Number.isSafeInteger(byteLen) || byteLen < 0 || byteLen > MAX_LSP_FRAME_BYTES) {
        this.fail(
          new LspFrameError(
            `LSP Content-Length ${match[1]} exceeds ${MAX_LSP_FRAME_BYTES} byte limit`,
          ),
        );
        return;
      }
      const bodyStart = headerEnd + 4;
      if (this.buf.byteLength < bodyStart + byteLen) return;
      const bodyStr = this.buf.subarray(bodyStart, bodyStart + byteLen).toString('utf8');
      this.buf = this.buf.subarray(bodyStart + byteLen);
      try {
        const parsed = JSON.parse(bodyStr);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          this.onMessage(parsed as Record<string, unknown>);
        }
      } catch {
        // ignore malformed frame
      }
    }
  }
}

export type StatePatch =
  | { op: 'set'; path: readonly (string | number)[]; value: unknown }
  | { op: 'remove'; path: readonly (string | number)[] };

const FORBIDDEN_PATCH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function applyStatePatches(root: Record<string, unknown>, patches: readonly StatePatch[]): void {
  for (const patch of patches) {
    if (patch.path.length === 0) continue;
    if (patch.path.some((seg) => FORBIDDEN_PATCH_KEYS.has(String(seg)))) {
      continue;
    }
    let cursor: Record<string, unknown> | unknown[] = root;
    let validPath = true;
    for (let i = 0; i < patch.path.length - 1; i++) {
      const seg = patch.path[i]!;
      if (Array.isArray(cursor)) {
        const idx = Number(seg);
        if (!Number.isInteger(idx) || idx < 0) {
          validPath = false;
          break;
        }
        if (cursor[idx] === undefined || cursor[idx] === null || typeof cursor[idx] !== 'object') {
          cursor[idx] = typeof patch.path[i + 1] === 'number' ? [] : {};
        }
        cursor = cursor[idx] as Record<string, unknown> | unknown[];
      } else {
        const key = String(seg);
        if (
          !Object.prototype.hasOwnProperty.call(cursor, key) ||
          cursor[key] === undefined ||
          cursor[key] === null ||
          typeof cursor[key] !== 'object'
        ) {
          cursor[key] = typeof patch.path[i + 1] === 'number' ? [] : {};
        }
        cursor = cursor[key] as Record<string, unknown> | unknown[];
      }
    }
    if (!validPath) continue;
    const last = patch.path[patch.path.length - 1]!;
    if (patch.op === 'set') {
      if (Array.isArray(cursor)) {
        const idx = Number(last);
        if (Number.isInteger(idx) && idx >= 0) {
          cursor[idx] = patch.value;
        }
      } else {
        cursor[String(last)] = patch.value;
      }
    } else if (patch.op === 'remove') {
      if (Array.isArray(cursor)) {
        const idx = Number(last);
        if (Number.isInteger(idx) && idx >= 0) {
          cursor.splice(idx, 1);
        }
      } else {
        const key = String(last);
        if (Object.prototype.hasOwnProperty.call(cursor, key)) {
          delete cursor[key];
        }
      }
    }
  }
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface RawAvailableAction {
  verb: string;
  available: boolean;
  reason?: string;
  expansions?: Array<{
    targetIds?: string[];
    toolId?: string;
    parameters?: Record<string, string | number | boolean>;
    label?: string;
  }>;
}

const INTERNAL_SYSTEM_VERBS = new Set([
  'cognition-tick',
  'environment-tick',
  'faction-tick',
  'district-tick',
  'rumor-tick',
  'economy-tick',
  'resolve-pressure',
  'opportunity',
]);

function classifyActionGroup(verb: string): RpgAvailableActionChip['group'] {
  const v = verb.toLowerCase();
  if (v === 'move' || v === 'travel' || v === 'go') return 'move';
  if (v === 'attack' || v === 'strike' || v === 'defend' || v === 'guard' || v === 'disengage' || v === 'brace') {
    return 'combat';
  }
  if (v === 'inspect' || v === 'look' || v === 'speak' || v === 'talk' || v === 'use' || v === 'interact') {
    return 'interact';
  }
  return 'other';
}

function formatActionChips(
  rawActions: readonly RawAvailableAction[],
  zoneNames: Record<string, string>,
  entityNames: Record<string, string>,
  context: {
    currentNeighbors: readonly string[];
    presentEntities: readonly RpgEntitySummary[];
    dialogueSpeakers: ReadonlySet<string> | undefined;
  },
): RpgAvailableActionChip[] {
  const chips: RpgAvailableActionChip[] = [];
  const hostilesPresent = context.presentEntities.filter(
    (e) => e.type === 'enemy' || e.tags.includes('hostile'),
  );

  for (const act of rawActions) {
    const lower = act.verb.toLowerCase();
    // Skip internal engine maintenance tick verbs from player HUD chips
    if (INTERNAL_SYSTEM_VERBS.has(lower) || lower.endsWith('-tick')) {
      continue;
    }

    const group = classifyActionGroup(act.verb);
    if (act.expansions && act.expansions.length > 0) {
      for (const exp of act.expansions) {
        const firstTarget = exp.targetIds?.[0];
        const targetLabel = firstTarget ? zoneNames[firstTarget] ?? entityNames[firstTarget] ?? firstTarget : '';
        const fallbackLabel = targetLabel ? `${act.verb} -> ${targetLabel}` : act.verb;
        chips.push({
          verb: act.verb,
          label: exp.label?.trim() || fallbackLabel,
          group,
          targetIds: exp.targetIds,
          toolId: exp.toolId,
          parameters: exp.parameters,
          available: act.available,
          reason: act.reason,
        });
      }
      continue;
    }

    if (!act.available) continue;

    if (lower === 'move') {
      // Expand legal movement against authoritative WorldState.zones[locationId].neighbors
      for (const neighborId of context.currentNeighbors) {
        chips.push({
          verb: act.verb,
          label: zoneNames[neighborId] ?? neighborId,
          group: 'move',
          targetIds: [neighborId],
          available: true,
        });
      }
      continue;
    }

    if (lower === 'speak' || lower === 'talk') {
      const speakers = context.presentEntities.filter(
        (e) => e.type !== 'enemy' && !e.tags.includes('hostile'),
      );
      for (const npc of speakers) {
        chips.push({
          verb: act.verb,
          label: `Speak: ${npc.name}`,
          group: 'interact',
          targetIds: [npc.id],
          available: true,
        });
      }
      continue;
    }

    if (lower === 'attack' || lower === 'strike') {
      for (const foe of hostilesPresent) {
        chips.push({
          verb: act.verb,
          label: `Attack ${foe.name}`,
          group: 'combat',
          targetIds: [foe.id],
          available: true,
        });
      }
      continue;
    }

    // Defensive combat stances only belong in primary Combat strip when hostiles are present
    if (group === 'combat' && hostilesPresent.length === 0) {
      chips.push({
        verb: act.verb,
        label: act.verb.charAt(0).toUpperCase() + act.verb.slice(1),
        group: 'other',
        available: act.available,
        reason: act.reason,
      });
      continue;
    }

    chips.push({
      verb: act.verb,
      label: act.verb.charAt(0).toUpperCase() + act.verb.slice(1),
      group,
      available: act.available,
      reason: act.reason,
    });
  }
  // Apply the same rule to explicit action expansions and generic Speak verbs.
  const allowed = context.dialogueSpeakers;
  if (!allowed) return chips;
  return chips.filter(chip => {
    if (!/^(speak|talk)$/i.test(chip.verb)) return true;
    const target = chip.targetIds?.[0];
    return target !== undefined && allowed.has(target) && context.presentEntities.some(e => e.id === target);
  });
}

export class ActiveSidecarSession {
  readonly sessionId: string;
  readonly projectId: string;
  readonly hostPackId: string;
  readonly seed: number;
  readonly tempDir: string;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingRpc>();
  private readonly stderrRing: string[] = [];
  private nextRpcId = 1;
  private closed = false;

  private engineVersion = 'unknown';
  private tick = 0;
  private stateHash = '';
  private snapshotSeq = 0;
  private playerId = '';
  private locationId = '';
  private packIntake: RpgPackIntakeSummary = { dropped: [], advisories: [] };
  private world: Record<string, unknown> = {};
  private availableActions: RpgAvailableActionChip[] = [];
  private narrationLog: RpgNarrationEntry[] = [];
  private lastHandledTick = -1;
  private project: WalkWorldProject;
  private dialogueSpeakers: ReadonlySet<string> | undefined;

  constructor(params: {
    sessionId: string;
    project: WalkWorldProject;
    hostPackId: string;
    seed: number;
    tempDir: string;
    child: ChildProcessWithoutNullStreams;
    dialogueSpeakers?: ReadonlySet<string>;
  }) {
    this.dialogueSpeakers = params.dialogueSpeakers;
    this.sessionId = params.sessionId;
    this.project = params.project;
    this.projectId = params.project.id;
    this.hostPackId = params.hostPackId;
    this.seed = params.seed;
    this.tempDir = params.tempDir;
    this.child = params.child;

    const reader = new LspFrameReader(
      (msg) => this.handleIncoming(msg),
      (err) => {
        this.closed = true;
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(err);
          this.pending.delete(id);
        }
        try {
          if (!this.child.killed) this.child.kill();
        } catch {
          // ignore
        }
      },
    );
    this.child.stdout.on('data', (chunk: Buffer) => reader.push(chunk));
    this.child.stderr.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
      for (const line of lines) {
        this.stderrRing.push(line);
        if (this.stderrRing.length > 60) this.stderrRing.shift();
      }
    });
    this.child.on('exit', () => {
      this.closed = true;
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(
          new Error(
            `Sidecar process exited prematurely. stderr: ${this.stderrRing.slice(-6).join(' | ') || '(empty)'}`,
          ),
        );
        this.pending.delete(id);
      }
    });
  }

  updateProjectSnapshot(project: WalkWorldProject): void {
    this.project = project;
  }

  private handleIncoming(msg: Record<string, unknown>): void {
    if (msg.id !== undefined && msg.id !== null) {
      const id = Number(msg.id);
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      if (msg.error && typeof msg.error === 'object') {
        const errObj = msg.error as { code?: number; message?: string };
        pending.reject(new Error(`RPC error (${errObj.code ?? -1}): ${errObj.message ?? 'unknown'}`));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Server push notification (sim/tick or sim/closing)
    if (msg.method === 'sim/tick' && msg.params && typeof msg.params === 'object') {
      const p = msg.params as {
        tick?: number;
        hash?: string;
        snapshotSeq?: number;
        delta?: StatePatch[];
      };
      if (typeof p.snapshotSeq === 'number' && p.snapshotSeq < this.snapshotSeq) {
        return;
      }
      if (typeof p.tick === 'number' && p.tick <= this.lastHandledTick) {
        // Deduplicated: submitAction/advance already applied this tick synchronously
        return;
      }
      if (Array.isArray(p.delta)) {
        applyStatePatches(this.world, p.delta);
      }
      if (typeof p.tick === 'number') {
        this.tick = p.tick;
        this.lastHandledTick = p.tick;
      }
      if (typeof p.hash === 'string') this.stateHash = p.hash;
      this.syncDerivedFieldsFromWorld();
    } else if (msg.method === 'sim/closing') {
      this.closed = true;
    }
  }

  private rpc(method: string, params: Record<string, unknown>, timeoutMs = 8000): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error('Sidecar session is closed'));
    }
    const id = this.nextRpcId++;
    return new Promise((resolveRpc, rejectRpc) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectRpc(new Error(`Sidecar RPC "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveRpc, reject: rejectRpc, timer });
      try {
        this.child.stdin.write(encodeLspFrame({ jsonrpc: '2.0', id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectRpc(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async bootstrap(): Promise<RpgSessionState> {
    const init = (await this.rpc('initialize', {
      clientName: 'charter-worlds',
      clientVersion: '0.3.0',
      capabilities: {
        notifications: true,
        hashes: true,
        listActions: true,
        presentation: true,
        audio: true,
      },
    })) as {
      engineVersion?: string;
      tick?: number;
      playerId?: string;
      locationId?: string;
      packIntake?: RpgPackIntakeSummary;
    };

    this.engineVersion = init.engineVersion ?? '3.12.0';
    this.tick = init.tick ?? 0;
    this.playerId = init.playerId ?? '';
    this.locationId = init.locationId ?? this.project.startingRoomId;
    this.packIntake = init.packIntake ?? { dropped: [], advisories: [] };
    if (this.packIntake.dropped.some(d => d.path === 'pack.dialogues')) {
      // Keep the intake diagnostics visible. An ignored registry cannot support generic Speak.
      this.dialogueSpeakers = new Set();
    }

    const snap = (await this.rpc('snapshot', { omitEventLog: true })) as {
      tick: number;
      hash: string;
      snapshotSeq: number;
      delta: StatePatch[];
    };
    this.world = {};
    applyStatePatches(this.world, snap.delta ?? []);
    this.tick = snap.tick;
    this.stateHash = snap.hash;
    this.snapshotSeq = snap.snapshotSeq;
    this.lastHandledTick = snap.tick;
    this.syncDerivedFieldsFromWorld();

    await this.refreshAvailableActions();

    const startRoom = this.project.rooms.find((r) => r.id === this.locationId);
    this.narrationLog.push({
      id: `boot-${this.tick}`,
      tick: this.tick,
      kind: 'system',
      text: `Sidecar active (${this.hostPackId}, engine ${this.engineVersion}, seed ${this.seed}). Standing in ${startRoom?.name ?? this.locationId}.`,
    });

    return this.getState();
  }

  private syncDerivedFieldsFromWorld(): void {
    if (typeof this.world.playerId === 'string') this.playerId = this.world.playerId;
    if (typeof this.world.locationId === 'string') this.locationId = this.world.locationId;
  }

  private getEntityMap(): Record<string, Record<string, unknown>> {
    const entities = this.world.entities;
    if (entities && typeof entities === 'object' && !Array.isArray(entities)) {
      return entities as Record<string, Record<string, unknown>>;
    }
    return {};
  }

  private getZoneNameMap(): Record<string, string> {
    const map: Record<string, string> = {};
    const zones = this.world.zones;
    if (zones && typeof zones === 'object' && !Array.isArray(zones)) {
      for (const [id, z] of Object.entries(zones as Record<string, Record<string, unknown>>)) {
        map[id] = typeof z?.name === 'string' ? z.name : id;
      }
    }
    for (const room of this.project.rooms) {
      map[room.id] = room.name;
    }
    return map;
  }

  private getEntityNameMap(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const [id, e] of Object.entries(this.getEntityMap())) {
      map[id] = typeof e?.name === 'string' ? e.name : id;
    }
    return map;
  }

  private getPresentEntities(zoneId: string): RpgEntitySummary[] {
    const out: RpgEntitySummary[] = [];
    for (const [id, e] of Object.entries(this.getEntityMap())) {
      if (id === this.playerId) continue;
      if (e.zoneId !== zoneId) continue;
      const res = (e.resources ?? {}) as Record<string, unknown>;
      const hp = typeof res.hp === 'number' ? res.hp : undefined;
      if (hp !== undefined && hp <= 0) continue;
      const maxHp = typeof res.maxHp === 'number' ? res.maxHp : undefined;
      out.push({
        id,
        name: typeof e.name === 'string' ? e.name : id,
        type: typeof e.type === 'string' ? e.type : 'npc',
        zoneId,
        hp,
        maxHp,
        tags: Array.isArray(e.tags) ? e.tags.map(String) : [],
      });
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  private getPlayerVitals(): RpgSessionState['playerVitals'] {
    const player = this.getEntityMap()[this.playerId];
    if (!player) return {};
    const res = (player.resources ?? {}) as Record<string, unknown>;
    return {
      hp: typeof res.hp === 'number' ? res.hp : undefined,
      maxHp: typeof res.maxHp === 'number' ? res.maxHp : undefined,
      stamina: typeof res.stamina === 'number' ? res.stamina : undefined,
      maxStamina: typeof res.maxStamina === 'number' ? res.maxStamina : undefined,
    };
  }

  private getRoomTimeOfDay(zoneId: string): string {
    const zones = this.world.zones as Record<string, Record<string, unknown>> | undefined;
    const zScene = zones?.[zoneId]?.scene as Record<string, unknown> | undefined;
    if (typeof zScene?.timeOfDay === 'string') return zScene.timeOfDay;
    const authored = this.project.rooms.find((r) => r.id === zoneId);
    return authored?.ambient.timeOfDay ?? 'default';
  }

  private getCurrentZoneNeighbors(): string[] {
    const zones = this.world.zones as Record<string, Record<string, unknown>> | undefined;
    const z = zones?.[this.locationId];
    if (!z || !Array.isArray(z.neighbors)) return [];
    return z.neighbors.map(String);
  }

  private async refreshAvailableActions(): Promise<void> {
    const res = (await this.rpc('listActions', this.playerId ? { actorId: this.playerId } : {})) as {
      actions?: RawAvailableAction[];
    };
    this.availableActions = formatActionChips(
      res.actions ?? [],
      this.getZoneNameMap(),
      this.getEntityNameMap(),
      {
        currentNeighbors: this.getCurrentZoneNeighbors(),
        presentEntities: this.getPresentEntities(this.locationId),
        dialogueSpeakers: this.dialogueSpeakers,
      },
    );
  }

  getState(): RpgSessionState {
    const presentEntities = this.getPresentEntities(this.locationId);
    const presentEntityIds = presentEntities.map((e) => e.id);
    const roomVisualKey = computeRoomVisualKey(presentEntityIds, this.getRoomTimeOfDay(this.locationId));

    return {
      active: !this.closed,
      sessionId: this.sessionId,
      projectId: this.projectId,
      hostPackId: this.hostPackId,
      engineVersion: this.engineVersion,
      seed: this.seed,
      tick: this.tick,
      stateHash: this.stateHash,
      playerId: this.playerId,
      locationId: this.locationId,
      roomVisualKey,
      presentEntityIds,
      presentEntities,
      playerVitals: this.getPlayerVitals(),
      availableActions: this.availableActions,
      narrationLog: this.narrationLog.slice(-40),
      packIntake: this.packIntake,
      stderrTail: this.stderrRing.slice(-8),
    };
  }

  private buildVisualBeat(params: {
    verb?: string;
    fromRoomId: string;
    events: SidecarWireEventLike[];
    felt?: SidecarFeltLike;
    nativeAudioOutput: boolean;
  }): RpgVisualBeat {
    const toRoomId = this.locationId;
    const locationChanged = toRoomId !== params.fromRoomId;
    const presentEntityIds = this.getPresentEntities(toRoomId).map((e) => e.id);
    const roomVisualKey = computeRoomVisualKey(presentEntityIds, this.getRoomTimeOfDay(toRoomId));
    const roomNode = this.project.rooms.find((r) => r.id === toRoomId);
    const resolvedAnchor = roomNode
      ? resolveRoomAnchor(roomNode, {
          fromRoomId: locationChanged ? params.fromRoomId : undefined,
          roomVisualKey,
          presentEntityIds,
        })
      : { anchor: null, tier: 'none' as const, slotKey: 'none' };

    const translated = translateRpgEventsToVisualBeat({
      verb: params.verb,
      tick: this.tick,
      events: params.events,
      felt: params.felt,
      entityNamesById: this.getEntityNameMap(),
      roomName: roomNode?.name ?? this.getZoneNameMap()[toRoomId] ?? toRoomId,
      nativeAudioOutput: params.nativeAudioOutput,
      locationChanged,
    });

    if (translated.narrationEntries.length > 0) {
      this.narrationLog.push(...translated.narrationEntries);
      if (this.narrationLog.length > 100) {
        this.narrationLog = this.narrationLog.slice(-80);
      }
    }

    return {
      tick: this.tick,
      locationChanged,
      fromRoomId: locationChanged ? params.fromRoomId : undefined,
      toRoomId,
      roomVisualKey,
      resolvedAnchor,
      impulseText: translated.impulseText,
      impulseKind: translated.impulseKind,
      subtitle: translated.subtitle,
      narrationEntries: translated.narrationEntries,
    };
  }

  async submitAction(
    rawParams: StrictSidecarSubmitActionParams,
    nativeAudioOutput = false,
  ): Promise<{ state: RpgSessionState; visualBeat: RpgVisualBeat }> {
    // Enforce @ai-rpg-engine/sidecar v3.12.0 strict top-level key allowlist
    const strictParams = StrictSidecarSubmitActionParamsSchema.parse(rawParams);
    const wireParams: Record<string, unknown> = { verb: strictParams.verb };
    if (strictParams.targetIds) wireParams.targetIds = strictParams.targetIds;
    if (strictParams.toolId) wireParams.toolId = strictParams.toolId;
    if (strictParams.parameters) wireParams.parameters = strictParams.parameters;
    if (strictParams.actorId) wireParams.actorId = strictParams.actorId;

    const fromRoomId = this.locationId;
    const res = (await this.rpc('submitAction', wireParams)) as {
      tick: number;
      hash: string;
      events?: SidecarWireEventLike[];
      delta?: StatePatch[];
      felt?: SidecarFeltLike;
    };

    if (Array.isArray(res.delta)) {
      applyStatePatches(this.world, res.delta);
    }
    this.tick = res.tick;
    this.lastHandledTick = res.tick;
    this.stateHash = res.hash;
    this.syncDerivedFieldsFromWorld();
    await this.refreshAvailableActions();

    const visualBeat = this.buildVisualBeat({
      verb: strictParams.verb,
      fromRoomId,
      events: res.events ?? [],
      felt: res.felt,
      nativeAudioOutput,
    });

    return { state: this.getState(), visualBeat };
  }

  async advance(
    rounds = 1,
    nativeAudioOutput = false,
  ): Promise<{ state: RpgSessionState; visualBeat: RpgVisualBeat }> {
    const safeRounds = Math.max(1, Math.min(10, Math.floor(rounds)));
    const fromRoomId = this.locationId;
    const res = (await this.rpc('advance', { rounds: safeRounds })) as {
      tick: number;
      hash: string;
      events?: SidecarWireEventLike[];
      delta?: StatePatch[];
      felt?: SidecarFeltLike;
    };

    if (Array.isArray(res.delta)) {
      applyStatePatches(this.world, res.delta);
    }
    this.tick = res.tick;
    this.lastHandledTick = res.tick;
    this.stateHash = res.hash;
    this.syncDerivedFieldsFromWorld();
    await this.refreshAvailableActions();

    const visualBeat = this.buildVisualBeat({
      verb: 'advance',
      fromRoomId,
      events: res.events ?? [],
      felt: res.felt,
      nativeAudioOutput,
    });

    return { state: this.getState(), visualBeat };
  }

  async save(): Promise<{ serialized: string; tick: number }> {
    const res = (await this.rpc('save', {})) as { serialized: string; tick: number };
    return { serialized: res.serialized, tick: res.tick };
  }

  async shutdown(): Promise<void> {
    if (!this.closed) {
      try {
        await this.rpc('shutdown', {}, 1500);
      } catch {
        // fallback to kill below
      }
      this.closed = true;
    }
    try {
      if (!this.child.killed) {
        this.child.kill();
      }
    } catch {
      // ignore
    }
    try {
      rmSync(this.tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  killSync(): void {
    this.closed = true;
    try {
      if (!this.child.killed) this.child.kill();
    } catch {
      // ignore
    }
    try {
      rmSync(this.tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export class SidecarManager {
  private active: ActiveSidecarSession | null = null;
  private readonly sessionsRoot: string;
  private readonly onProcessExit: () => void;

  constructor(sessionsRoot: string) {
    this.sessionsRoot = resolve(sessionsRoot);
    this.onProcessExit = () => {
      if (this.active) {
        this.active.killSync();
        this.active = null;
      }
    };
    process.once('exit', this.onProcessExit);
  }

  getActive(): ActiveSidecarSession | null {
    return this.active;
  }

  getStateForProject(projectId: string): RpgSessionState {
    if (!this.active || this.active.projectId !== projectId) {
      return {
        active: false,
        tick: 0,
        stateHash: '',
        presentEntityIds: [],
        presentEntities: [],
        playerVitals: {},
        availableActions: [],
        narrationLog: [],
        packIntake: { dropped: [], advisories: [] },
      };
    }
    return this.active.getState();
  }

  async start(params: {
    project: WalkWorldProject;
    hostPackId?: string;
    seed?: number;
    startRoomId?: string;
  }): Promise<RpgSessionState> {
    const cliPath = resolveAiRpgEngineCliPath();
    if (!existsSync(cliPath)) {
      throw new SidecarNotFoundError(cliPath);
    }

    // Reap any prior sidecar cleanly before spawning a new one
    if (this.active) {
      await this.active.shutdown();
      this.active = null;
    }

    const signed = buildSignedPhase2Bundle(params.project, params.hostPackId, supportsStandaloneSidecar(cliPath));
    const standalone = signed.standaloneSpeakers !== undefined;
    const startZoneId = params.startRoomId?.trim() || signed.startingZoneId;
    const seed = Number.isInteger(params.seed) ? (params.seed as number) : 42;
    const sessionId = `rpg-${randomUUID().slice(0, 8)}`;
    const tempDir = join(this.sessionsRoot, sessionId);
    mkdirSync(tempDir, { recursive: true });

    const packPath = join(tempDir, 'content-pack.json');
    const manifestPath = join(tempDir, 'manifest.json');
    writeFileSync(packPath, JSON.stringify(signed.contentPack, null, 2), 'utf8');
    writeFileSync(manifestPath, JSON.stringify(signed.manifest, null, 2), 'utf8');

    const child = spawn(
      process.execPath,
      [
        cliPath,
        'sidecar',
        standalone ? packPath : signed.hostPackId,
        '--seed',
        String(seed),
        ...(standalone ? [] : ['--content', packPath]),
        '--manifest',
        manifestPath,
        '--start',
        startZoneId,
      ],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: buildSafeSubprocessEnv(process.env),
      },
    );

    const session = new ActiveSidecarSession({
      sessionId,
      project: params.project,
      hostPackId: signed.hostPackId,
      ...(standalone ? { dialogueSpeakers: signed.standaloneSpeakers } : {}),
      seed,
      tempDir,
      child,
    });
    this.active = session;

    try {
      return await session.bootstrap();
    } catch (err) {
      await session.shutdown();
      if (this.active === session) this.active = null;
      throw err;
    }
  }

  async stop(): Promise<void> {
    if (this.active) {
      const s = this.active;
      this.active = null;
      await s.shutdown();
    }
  }

  async close(): Promise<void> {
    process.off('exit', this.onProcessExit);
    await this.stop();
  }
}
