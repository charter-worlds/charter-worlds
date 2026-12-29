// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/save-slot-manager.ts
// 4-tier sandboxed browser save manager (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.`).
// Guarantees ZERO touches to `indexedDB` / `localStorage` getters when `savePersistence === 'ephemeral'`,
// background `1,200 ms` IDB probe with real sentinel write+delete + late-open `db.close()` leak guard,
// `150 ms` coalesced autosave, and `SNAPSHOT_PACK_MISMATCH` slot detection.

import {
  parseAndValidateRpgSnapshot,
  type CharterRpgSnapshotV1,
} from '../shared/snapshot-codec.js';

export type SaveSlotId = 'autosave' | 'slot-1' | 'slot-2' | 'slot-3';
export type StorageTierKind = 'probing' | 'indexeddb' | 'localstorage' | 'portable-only';

export const SAVE_SLOT_IDS: readonly SaveSlotId[] = ['autosave', 'slot-1', 'slot-2', 'slot-3'];
export const DEFAULT_IDB_PROBE_TIMEOUT_MS = 1_200;
export const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 150;

const IDB_DB_NAME = 'charter-worlds-saves-v1';
const IDB_STORE_NAME = 'slots';
const IDB_DB_VERSION = 1;

const SLOT_LABELS: Record<SaveSlotId, string> = {
  autosave: 'Autosave',
  'slot-1': 'Slot 1',
  'slot-2': 'Slot 2',
  'slot-3': 'Slot 3',
};

export interface SaveSlotSummary {
  slotId: SaveSlotId;
  label: string;
  empty: boolean;
  savedAt?: string;
  roomId?: string;
  roomName?: string;
  stateHash?: string;
  packMismatch?: boolean;
  savedPackHash?: string;
  corrupt?: boolean;
  rawJson?: string;
}

export interface SaveWriteResult {
  ok: boolean;
  tier: StorageTierKind;
  error?: string;
}

export interface SaveSlotStorageEnv {
  readonly indexedDB?: IDBFactory;
  readonly localStorage?: Storage;
}

export interface SaveSlotManagerOptions {
  worldId: string;
  contentPackHash: string;
  runtimeContractHash?: string;
  savePersistence: 'ephemeral' | 'opt-in-browser';
  probeTimeoutMs?: number;
  autosaveDebounceMs?: number;
  /** Optional injected browser globals for deterministic unit testing. */
  env?: SaveSlotStorageEnv;
  onTierChanged?: (tier: StorageTierKind) => void;
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

export class SaveSlotManager {
  readonly worldId: string;
  readonly contentPackHash: string;
  readonly runtimeContractHash?: string;
  readonly savePersistence: 'ephemeral' | 'opt-in-browser';

  private readonly probeTimeoutMs: number;
  private readonly autosaveDebounceMs: number;
  private readonly env: SaveSlotStorageEnv;
  private readonly onTierChanged?: (tier: StorageTierKind) => void;

  private tier: StorageTierKind;
  private sandboxBlocked = false;
  private idb: IDBDatabase | null = null;
  private ls: Storage | null = null;
  private probePromise: Promise<StorageTierKind> | null = null;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: SaveSlotManagerOptions) {
    this.worldId = options.worldId;
    this.contentPackHash = options.contentPackHash;
    this.runtimeContractHash = options.runtimeContractHash;
    this.savePersistence = options.savePersistence;
    this.probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_IDB_PROBE_TIMEOUT_MS;
    this.autosaveDebounceMs = options.autosaveDebounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS;
    this.env = options.env ?? (globalThis as unknown as SaveSlotStorageEnv);
    this.onTierChanged = options.onTierChanged;

    // Zero-touch ephemeral guarantee: never even read `indexedDB` or `localStorage` getters.
    if (this.savePersistence !== 'opt-in-browser') {
      this.tier = 'portable-only';
      this.probePromise = Promise.resolve('portable-only');
    } else {
      this.tier = 'probing';
    }
  }

  getTier(): StorageTierKind {
    return this.tier;
  }

  isBrowserStorageActive(): boolean {
    return this.tier === 'indexeddb' || this.tier === 'localstorage';
  }

  getStatusLabel(): string {
    if (this.savePersistence !== 'opt-in-browser') {
      return 'Portable Saves Only (Ephemeral World)';
    }
    if (this.tier === 'probing') return 'Checking Browser Storage…';
    if (this.tier === 'indexeddb') return 'Browser Saves Active (IndexedDB)';
    if (this.tier === 'localstorage') return 'Browser Saves Active (localStorage Fallback)';
    const opaqueOrigin =
      typeof (globalThis as { origin?: unknown }).origin === 'string' &&
      (globalThis as { origin?: string }).origin === 'null';
    return this.sandboxBlocked || opaqueOrigin
      ? 'Portable Saves Only (Sandboxed Browser)'
      : 'Portable Saves Only (Browser Storage Unavailable)';
  }

  /**
   * Starts the non-blocking background storage probe (0 ms added to 3DGS boot).
   * Safe to call multiple times; returns the same in-flight/settled promise.
   */
  startBackgroundProbe(): Promise<StorageTierKind> {
    if (this.savePersistence !== 'opt-in-browser') {
      return Promise.resolve('portable-only');
    }
    if (!this.probePromise) {
      this.probePromise = this.runStorageProbe();
    }
    return this.probePromise;
  }

  private async runStorageProbe(): Promise<StorageTierKind> {
    if (this.disposed || this.savePersistence !== 'opt-in-browser') {
      this.tier = 'portable-only';
      return this.tier;
    }

    const db = await this.probeIndexedDb();
    if (this.disposed) {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
      return 'portable-only';
    }
    if (db) {
      this.idb = db;
      this.tier = 'indexeddb';
      this.onTierChanged?.(this.tier);
      return this.tier;
    }

    const storage = this.probeLocalStorage();
    if (storage) {
      this.ls = storage;
      this.tier = 'localstorage';
      this.onTierChanged?.(this.tier);
      return this.tier;
    }

    this.tier = 'portable-only';
    this.onTierChanged?.(this.tier);
    return this.tier;
  }

  private probeIndexedDb(): Promise<IDBDatabase | null> {
    let factory: IDBFactory | undefined;
    try {
      factory = this.env.indexedDB;
    } catch {
      this.sandboxBlocked = true;
      return Promise.resolve(null);
    }
    if (!factory || typeof factory.open !== 'function') {
      return Promise.resolve(null);
    }

    const sentinelKey = `__cw_probe__:${this.worldId}`;

    return new Promise<IDBDatabase | null>((resolve) => {
      let settled = false;
      let timedOut = false;

      const finish = (db: IDBDatabase | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(db);
      };

      const timer = setTimeout(() => {
        timedOut = true;
        finish(null);
      }, this.probeTimeoutMs);

      let req: IDBOpenDBRequest;
      try {
        req = factory!.open(IDB_DB_NAME, IDB_DB_VERSION);
      } catch (err) {
        if ((err as { name?: string })?.name === 'SecurityError') {
          this.sandboxBlocked = true;
        }
        finish(null);
        return;
      }

      req.onupgradeneeded = () => {
        try {
          const upgradeDb = req.result;
          if (!upgradeDb.objectStoreNames.contains(IDB_STORE_NAME)) {
            upgradeDb.createObjectStore(IDB_STORE_NAME);
          }
        } catch {
          // handled by onerror
        }
      };

      req.onblocked = () => {
        finish(null);
      };

      req.onerror = () => {
        if ((req.error as { name?: string } | null)?.name === 'SecurityError') {
          this.sandboxBlocked = true;
        }
        finish(null);
      };

      req.onsuccess = () => {
        const db = req.result;
        // Always prevent blocking future schema upgrades or other tabs
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          if (this.idb === db) {
            this.idb = null;
            if (!this.disposed && this.tier === 'indexeddb') {
              const fallbackLs = this.ls ?? this.probeLocalStorage();
              if (fallbackLs) {
                this.ls = fallbackLs;
                this.tier = 'localstorage';
              } else {
                this.tier = 'portable-only';
              }
              this.onTierChanged?.(this.tier);
            }
          }
        };

        // Late-open leak guard: close immediately if the probe already settled, timed out, or disposed
        if (settled || timedOut || this.disposed) {
          try {
            db.close();
          } catch {
            // ignore
          }
          return;
        }

        // Real sentinel write + delete to certify IDB is truly writable (catches quota/private-mode blocks)
        try {
          const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
          const store = tx.objectStore(IDB_STORE_NAME);
          store.put('1', sentinelKey);
          store.delete(sentinelKey);

          tx.oncomplete = () => {
            if (settled || timedOut || this.disposed) {
              try {
                db.close();
              } catch {
                // ignore
              }
              return;
            }
            finish(db);
          };
          tx.onabort = () => {
            try {
              db.close();
            } catch {
              // ignore
            }
            finish(null);
          };
          tx.onerror = () => {
            try {
              db.close();
            } catch {
              // ignore
            }
            finish(null);
          };
        } catch {
          try {
            db.close();
          } catch {
            // ignore
          }
          finish(null);
        }
      };
    });
  }

  private probeLocalStorage(): Storage | null {
    const sentinelKey = `__cw_probe__:${this.worldId}`;
    try {
      const storage = this.env.localStorage;
      if (!storage) return null;
      storage.setItem(sentinelKey, '1');
      storage.removeItem(sentinelKey);
      return storage;
    } catch (err) {
      if ((err as { name?: string })?.name === 'SecurityError') {
        this.sandboxBlocked = true;
      }
      return null;
    }
  }

  private idbKey(slotId: SaveSlotId): string {
    return `${this.worldId}:${slotId}`;
  }

  private lsKey(slotId: SaveSlotId): string {
    return `cw:v1:${this.worldId}:${slotId}`;
  }

  private readIdbRaw(slotId: SaveSlotId): Promise<string | null> {
    const db = this.idb;
    if (!db) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readonly');
        const req = tx.objectStore(IDB_STORE_NAME).get(this.idbKey(slotId));
        req.onsuccess = () => {
          resolve(typeof req.result === 'string' ? req.result : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private writeIdbRaw(slotId: SaveSlotId, rawJson: string): Promise<{ ok: boolean; quota?: boolean }> {
    const db = this.idb;
    if (!db) return Promise.resolve({ ok: false });
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).put(rawJson, this.idbKey(slotId));
        tx.oncomplete = () => resolve({ ok: true });
        tx.onabort = () => resolve({ ok: false, quota: isQuotaError(tx.error) });
        tx.onerror = () => resolve({ ok: false, quota: isQuotaError(tx.error) });
      } catch (err) {
        resolve({ ok: false, quota: isQuotaError(err) });
      }
    });
  }

  private deleteIdbRaw(slotId: SaveSlotId): Promise<boolean> {
    const db = this.idb;
    if (!db) return Promise.resolve(false);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).delete(this.idbKey(slotId));
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async readSlotRaw(slotId: SaveSlotId): Promise<string | null> {
    if (this.savePersistence !== 'opt-in-browser') return null;
    await this.startBackgroundProbe();
    if (this.tier === 'indexeddb') {
      return this.readIdbRaw(slotId);
    }
    if (this.tier === 'localstorage' && this.ls) {
      try {
        return this.ls.getItem(this.lsKey(slotId));
      } catch {
        return null;
      }
    }
    return null;
  }

  private closeIdb(): void {
    if (this.idb) {
      try {
        this.idb.close();
      } catch {
        // ignore
      }
      this.idb = null;
    }
  }

  async writeSlotRaw(slotId: SaveSlotId, rawJson: string): Promise<SaveWriteResult> {
    if (this.savePersistence !== 'opt-in-browser') {
      return {
        ok: false,
        tier: 'portable-only',
        error: 'Ephemeral world: use .cwsave.json download or CW1. save code.',
      };
    }
    await this.startBackgroundProbe();

    if (this.tier === 'indexeddb') {
      const res = await this.writeIdbRaw(slotId, rawJson);
      if (res.ok) return { ok: true, tier: 'indexeddb' };
      // Fall back to localStorage if IDB failed (e.g. closed or QuotaExceededError)
      const fallbackLs = this.ls ?? this.probeLocalStorage();
      if (fallbackLs) {
        try {
          fallbackLs.setItem(this.lsKey(slotId), rawJson);
          this.closeIdb();
          this.ls = fallbackLs;
          this.tier = 'localstorage';
          this.onTierChanged?.(this.tier);
          return { ok: true, tier: 'localstorage' };
        } catch (err) {
          const quota = isQuotaError(err) || Boolean(res.quota);
          if (!quota) {
            this.closeIdb();
            this.tier = 'portable-only';
            this.onTierChanged?.(this.tier);
          }
          return {
            ok: false,
            tier: this.tier,
            error: quota
              ? 'Browser storage quota exceeded — download a .cwsave.json file instead.'
              : 'Browser storage unavailable — use .cwsave.json or CW1. code.',
          };
        }
      }
      if (!res.quota) {
        this.closeIdb();
        this.tier = 'portable-only';
        this.onTierChanged?.(this.tier);
      }
      return {
        ok: false,
        tier: this.tier,
        error: res.quota
          ? 'Browser storage quota exceeded — download a .cwsave.json file instead.'
          : 'Browser storage unavailable — use .cwsave.json or CW1. code.',
      };
    }

    if (this.tier === 'localstorage' && this.ls) {
      try {
        this.ls.setItem(this.lsKey(slotId), rawJson);
        return { ok: true, tier: 'localstorage' };
      } catch (err) {
        const quota = isQuotaError(err);
        if (!quota) {
          this.tier = 'portable-only';
          this.onTierChanged?.(this.tier);
        }
        return {
          ok: false,
          tier: this.tier,
          error: quota
            ? 'Browser storage quota exceeded — delete an older slot or download .cwsave.json.'
            : 'Browser storage blocked — use .cwsave.json or CW1. code.',
        };
      }
    }

    return {
      ok: false,
      tier: 'portable-only',
      error: 'Browser storage unavailable — use .cwsave.json or CW1. code.',
    };
  }

  async deleteSlot(slotId: SaveSlotId): Promise<boolean> {
    if (this.savePersistence !== 'opt-in-browser') return false;
    await this.startBackgroundProbe();
    if (this.tier === 'indexeddb') {
      return this.deleteIdbRaw(slotId);
    }
    if (this.tier === 'localstorage' && this.ls) {
      try {
        this.ls.removeItem(this.lsKey(slotId));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async listSlots(roomNamesById?: ReadonlyMap<string, string>): Promise<SaveSlotSummary[]> {
    if (this.savePersistence !== 'opt-in-browser') {
      return SAVE_SLOT_IDS.map((slotId) => ({
        slotId,
        label: SLOT_LABELS[slotId],
        empty: true,
      }));
    }
    await this.startBackgroundProbe();
    const out: SaveSlotSummary[] = [];
    for (const slotId of SAVE_SLOT_IDS) {
      const raw = await this.readSlotRaw(slotId);
      if (!raw) {
        out.push({ slotId, label: SLOT_LABELS[slotId], empty: true });
        continue;
      }
      try {
        const parsed = parseAndValidateRpgSnapshot(raw, {
          expectedWorldId: this.worldId,
          verifyStateHash: true,
        });
        const snap: CharterRpgSnapshotV1 = parsed.snapshot;
        const packMismatch =
          snap.contentPackHash !== this.contentPackHash ||
          Boolean(
            this.runtimeContractHash &&
              snap.runtimeContractHash &&
              snap.runtimeContractHash !== this.runtimeContractHash,
          );
        out.push({
          slotId,
          label: SLOT_LABELS[slotId],
          empty: false,
          savedAt: snap.savedAt,
          roomId: snap.roomId,
          roomName: roomNamesById?.get(snap.roomId) ?? snap.roomId,
          stateHash: snap.stateHash,
          packMismatch,
          savedPackHash: snap.contentPackHash,
          rawJson: raw,
        });
      } catch {
        out.push({
          slotId,
          label: SLOT_LABELS[slotId],
          empty: false,
          corrupt: true,
          rawJson: raw,
        });
      }
    }
    return out;
  }

  /**
   * Coalesces rapid RPG state cascades (room enter, dialogue close, prop transition, item use,
   * quest stage change) into a single trailing browser autosave after `150 ms`. Never call per-frame.
   */
  scheduleAutosave(getJson: () => string | null): void {
    if (this.disposed || this.savePersistence !== 'opt-in-browser') return;
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      if (this.disposed) return;
      void this.startBackgroundProbe().then(async (tier) => {
        if (this.disposed || (tier !== 'indexeddb' && tier !== 'localstorage')) return;
        const json = getJson();
        if (!json) return;
        await this.writeSlotRaw('autosave', json);
      });
    }, this.autosaveDebounceMs);
  }

  cancelPendingAutosave(): void {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelPendingAutosave();
    this.closeIdb();
  }
}
