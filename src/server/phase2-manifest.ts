// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/phase2-manifest.ts
// Computes byte-exact canonical SHA-256 contentHash + sibling manifest.json matching
// @ai-rpg-engine/content-schema gate.ts (four-check load gate).

import { createHash } from 'node:crypto';
import {
  SIDECAR_SIM_AFFECTING_KEYS,
  buildPhase2SplitExport,
  canonicalizeSimValue,
  type WalkWorldProject,
} from '../shared/schema.js';

export interface SidecarManifest {
  id: string;
  title: string;
  version: string;
  engineVersion: string;
  ruleset: string;
  modules: string[];
  contentPacks: string[];
  contentHash: string;
}

export interface SignedPhase2Bundle {
  hostPackId: string;
  startingZoneId: string;
  contentPack: Record<string, unknown>;
  manifest: SidecarManifest;
  stageManifest: Record<string, unknown>;
}

/**
 * Exact byte-for-byte mirror of @ai-rpg-engine/content-schema gate.ts computeContentHash().
 * Performs a JSON round-trip first so in-memory objects and disk-loaded JSON always hash identically.
 */
export function computeSidecarContentHash(rawPack: Record<string, unknown>): string {
  const cleanPack = JSON.parse(JSON.stringify(rawPack)) as Record<string, unknown>;
  const subset: Record<string, unknown> = {};
  for (const key of SIDECAR_SIM_AFFECTING_KEYS) {
    if (cleanPack[key] !== undefined) {
      subset[key] = cleanPack[key];
    }
  }
  const canonical = canonicalizeSimValue(subset);
  return `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

export function buildSignedPhase2Bundle(
  project: WalkWorldProject,
  hostPackIdOverride?: string,
): SignedPhase2Bundle {
  const split = buildPhase2SplitExport(project);
  const hostPackId = hostPackIdOverride?.trim() || split.hostPackId;
  const contentHash = computeSidecarContentHash(split.contentPack);

  // Core modules registered across all bundled @ai-rpg-engine starter hosts
  const modules = ['traversal-core', 'combat-core', 'cognition-core', 'dialogue-core'];
  if (Array.isArray(split.contentPack.districts) && split.contentPack.districts.length > 0) {
    modules.push('district-core');
  }

  const manifest: SidecarManifest = {
    id: project.id,
    title: project.name,
    version: '1.0.0',
    engineVersion: '>=3.8.0 <5.0.0',
    ruleset: 'standard-v1',
    modules,
    contentPacks: [project.id],
    contentHash,
  };

  return {
    hostPackId,
    startingZoneId: project.startingRoomId,
    contentPack: split.contentPack,
    manifest,
    stageManifest: split.stageManifest,
  };
}
