// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/splat-worker-cache.ts
// Browser 3DGS off-thread decode driver, bounded LRU cache (<= 3 rooms, <= 36 MiB), and idle neighbor prefetch.

import type {
  DecodeSplatOptions,
  DecodedSplatCloud,
  SplatFormat,
} from '../shared/splat-codec.js';
import {
  DEFAULT_SPLAT_CACHE_MAX_BYTES,
  DEFAULT_SPLAT_CACHE_MAX_ROOMS,
  SplatLruCache,
  estimateDecodedSplatBytes,
  type SplatLruCacheOptions,
  type SplatLruCacheStats,
} from '../shared/splat-lru-cache.js';
import type { SplatDecodeWorkerRequest, SplatDecodeWorkerResponse } from './splat-decode.worker.js';

export {
  DEFAULT_SPLAT_CACHE_MAX_BYTES,
  DEFAULT_SPLAT_CACHE_MAX_ROOMS,
  SplatLruCache,
  estimateDecodedSplatBytes,
  type SplatLruCacheOptions,
  type SplatLruCacheStats,
};

interface PendingDecode {
  resolve: (cloud: DecodedSplatCloud) => void;
  reject: (err: Error) => void;
}

class SplatWorkerDecoderPool {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingDecode>();
  private failed = false;

  private ensureWorker(): Worker | null {
    // Opaque sandboxed iframes (window.origin === 'null', e.g. itch.io embeds without allow-same-origin)
    // cannot load http(s) module Workers per HTML spec; skipping new Worker() avoids Firefox moz-nullprincipal
    // Security Error console noise and routes directly to lazy in-thread decoding.
    if (
      this.failed ||
      typeof Worker === 'undefined' ||
      (typeof window !== 'undefined' && window.origin === 'null')
    ) {
      return null;
    }
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(new URL('./splat-decode.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (ev: MessageEvent<SplatDecodeWorkerResponse>) => {
        const msg = ev.data;
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.cloud);
        else p.reject(new Error(msg.error));
      };
      worker.onerror = (ev) => {
        this.failed = true;
        const err = new Error(ev.message || 'Splat decode worker failed');
        for (const [id, p] of this.pending) {
          p.reject(err);
          this.pending.delete(id);
        }
        worker.terminate();
        this.worker = null;
      };
      this.worker = worker;
      return worker;
    } catch {
      this.failed = true;
      return null;
    }
  }

  private async decodeInThreadFallback(
    bytes: Uint8Array,
    format?: SplatFormat,
    options?: DecodeSplatOptions,
  ): Promise<DecodedSplatCloud> {
    const { decodeSplatBytes } = await import('../shared/splat-codec.js');
    return decodeSplatBytes(bytes, format, options);
  }

  async decode(
    bytes: Uint8Array,
    format?: SplatFormat,
    options?: DecodeSplatOptions,
  ): Promise<DecodedSplatCloud> {
    const worker = this.ensureWorker();
    if (!worker) {
      return this.decodeInThreadFallback(bytes, format, options);
    }
    const id = this.nextId++;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const req: SplatDecodeWorkerRequest = {
      id,
      buffer: copy.buffer,
      format,
      options,
    };
    try {
      return await new Promise<DecodedSplatCloud>((resolveDecode, rejectDecode) => {
        this.pending.set(id, { resolve: resolveDecode, reject: rejectDecode });
        try {
          worker.postMessage(req, [copy.buffer]);
        } catch (postErr) {
          this.pending.delete(id);
          this.failed = true;
          worker.terminate();
          this.worker = null;
          rejectDecode(postErr);
        }
      });
    } catch (err) {
      // Strict embedded WebViews / iframe sandboxes may reject Workers asynchronously via worker.onerror:
      // transparently fall back to lazy in-thread decodeSplatBytes() so loading never hangs.
      if (this.failed) {
        return this.decodeInThreadFallback(bytes, format, options);
      }
      throw err;
    }
  }
}

const sharedDecoderPool = new SplatWorkerDecoderPool();

/** Shared bounded browser LRU cache (<= 3 rooms, <= 36 MiB) reused by WalkableStage and RoomInspector. */
export const sharedSplatLruCache = new SplatLruCache();

/** Decodes `.spz` or `.ply` bytes in a module Web Worker using Transferables, falling back cleanly if unavailable. */
export function decodeSplatOffThread(
  bytes: Uint8Array,
  format?: SplatFormat,
  options?: DecodeSplatOptions,
): Promise<DecodedSplatCloud> {
  return sharedDecoderPool.decode(bytes, format, options);
}

interface IdleCallbackWindow {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/** Schedules a low-priority neighbor room prefetch using requestIdleCallback (with setTimeout fallback). */
export function scheduleNeighborPrefetch(task: () => void, delayMs = 250): () => void {
  const win = typeof window !== 'undefined' ? (window as unknown as IdleCallbackWindow) : null;
  if (win?.requestIdleCallback && win?.cancelIdleCallback) {
    const handle = win.requestIdleCallback(() => task(), { timeout: Math.max(delayMs, 1200) });
    return () => win.cancelIdleCallback?.(handle);
  }
  const timer = globalThis.setTimeout(task, delayMs);
  return () => globalThis.clearTimeout(timer);
}
