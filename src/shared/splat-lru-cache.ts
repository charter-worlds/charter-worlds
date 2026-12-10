// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/splat-lru-cache.ts
// Pure deterministic CPU LRU cache for decoded 3DGS room clouds (<= 3 rooms, <= 36 MiB).

import type { DecodedSplatCloud } from './splat-codec.js';

export const DEFAULT_SPLAT_CACHE_MAX_ROOMS = 3;
export const DEFAULT_SPLAT_CACHE_MAX_BYTES = 36 * 1024 * 1024; // 36 MiB CPU decoded budget

export interface SplatLruCacheOptions {
  maxRooms?: number;
  maxBytes?: number;
}

export interface SplatLruCacheStats {
  count: number;
  totalBytes: number;
  maxRooms: number;
  maxBytes: number;
  hits: number;
  misses: number;
  evictions: number;
}

/** Exact typed-array byte footprint of a decoded 3DGS cloud in CPU RAM. */
export function estimateDecodedSplatBytes(cloud: DecodedSplatCloud): number {
  return (
    cloud.positions.byteLength +
    cloud.scales.byteLength +
    cloud.rotations.byteLength +
    cloud.colors.byteLength
  );
}

interface CacheEntry {
  cloud: DecodedSplatCloud;
  bytes: number;
}

export class SplatLruCache {
  private readonly maxRooms: number;
  private readonly maxBytes: number;
  private readonly entries = new Map<string, CacheEntry>();
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options?: SplatLruCacheOptions) {
    this.maxRooms = Math.max(1, Math.floor(options?.maxRooms ?? DEFAULT_SPLAT_CACHE_MAX_ROOMS));
    this.maxBytes = Math.max(1024, Math.floor(options?.maxBytes ?? DEFAULT_SPLAT_CACHE_MAX_BYTES));
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get(key: string): DecodedSplatCloud | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    // Refresh recency (Map preserves insertion order: oldest = first, newest = last)
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry.cloud;
  }

  /**
   * Stores a decoded cloud under `key`, deterministically evicting least-recently-used entries
   * to stay within both `maxRooms` and `maxBytes`. Returns evicted keys in eviction order.
   */
  set(key: string, cloud: DecodedSplatCloud): string[] {
    const evicted: string[] = [];
    const bytes = estimateDecodedSplatBytes(cloud);

    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.bytes;
      this.entries.delete(key);
    }

    // Refuse caching an item that individually exceeds the entire byte cap
    if (bytes > this.maxBytes) {
      return evicted;
    }

    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxRooms || this.totalBytes + bytes > this.maxBytes)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey)!;
      this.entries.delete(oldestKey);
      this.totalBytes -= oldest.bytes;
      this.evictions += 1;
      evicted.push(oldestKey);
    }

    this.entries.set(key, { cloud, bytes });
    this.totalBytes += bytes;
    return evicted;
  }

  delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.entries.delete(key);
    this.totalBytes -= existing.bytes;
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  getStats(): SplatLruCacheStats {
    return {
      count: this.entries.size,
      totalBytes: this.totalBytes,
      maxRooms: this.maxRooms,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}
