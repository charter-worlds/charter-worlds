// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GENIE4_ESTIMATED_USD_PER_SEC,
  GENIE4_FLUSH_TAIL_USD,
  estimateBurstCostUsd,
} from '../src/server/spend-guard.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { generateSyntheticRoomImage } from '../src/shared/anchor-codec.js';
import { ANCHOR_MAX_BYTES, type WalkWorldProject } from '../src/shared/schema.js';
import { mergeWorldForgeReimport } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'spike/fixtures/chapel-threshold.json');
const CHAPEL_ANCHOR_PATH = resolve(process.cwd(), 'spike/evidence/chapel-nave.arch.jpg');

const tempDirs: string[] = [];
const runningServers: StudioServerInstance[] = [];

function createTempWorkspace(): { worldsDir: string; ledgerPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'charter-studio-test-'));
  tempDirs.push(dir);
  return {
    worldsDir: join(dir, 'worlds'),
    ledgerPath: join(dir, 'spend-ledger.json'),
  };
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Charter Worlds Phase 1A Studio Server (real 127.0.0.1 HTTP boundary)', () => {
  it('refuses non-loopback host bindings and enforces CSRF + Origin on mutations', async () => {
    const { worldsDir, ledgerPath } = createTempWorkspace();

    await expect(
      createStudioServer({ host: '0.0.0.0', port: 0, worldsDir, ledgerPath }),
    ).rejects.toThrow(/non-loopback/i);

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir,
      ledgerPath,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
    });
    runningServers.push(srv);

    // Missing CSRF token -> 403
    const noCsrf = await fetch(`${srv.url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'room', name: 'Blocked Room' }),
    });
    expect(noCsrf.status).toBe(403);

    // Non-loopback Origin -> 403 even with valid CSRF token
    const badOrigin = await fetch(`${srv.url}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': srv.csrfToken,
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ kind: 'room', name: 'Blocked Origin' }),
    });
    expect(badOrigin.status).toBe(403);
  });

  it('seeds worlds, supports CRUD, compresses real uploaded anchors <= 44,000 B, preserves anchors on re-import, and exports Phase 2 split', async () => {
    const { worldsDir, ledgerPath } = createTempWorkspace();
    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir,
      ledgerPath,
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      chapelPhase0AnchorPath: CHAPEL_ANCHOR_PATH,
    });
    runningServers.push(srv);

    // 1. Bootstrap reports $0 stub backend & CSRF token
    const bootRes = await fetch(`${srv.url}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      csrfToken: string;
      limits: { anchorMaxBytes: number };
      backend: { providerId: string; estimatedCostPerSecUsd: number; liveEnabled: boolean };
    };
    expect(boot.limits.anchorMaxBytes).toBe(44_000);
    expect(boot.backend.providerId).toBe('stub');
    expect(boot.backend.estimatedCostPerSecUsd).toBe(0);
    expect(boot.backend.liveEnabled).toBe(false);

    // 2. Auto-seeded projects include harbor-crossing + chapel-threshold
    const listRes = await fetch(`${srv.url}/api/projects`);
    const listData = (await listRes.json()) as { projects: Array<{ id: string }> };
    const ids = listData.projects.map((p) => p.id);
    expect(ids).toContain('harbor-crossing');
    expect(ids).toContain('chapel-threshold');

    // 3. Create brand-new single room from scratch
    const createRes = await fetch(`${srv.url}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Charter-Token': boot.csrfToken,
      },
      body: JSON.stringify({ kind: 'room', name: 'Rainy Noir Office', genre: 'dieselpunk noir' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { project: WalkWorldProject };
    expect(created.project.id).toBe('rainy-noir-office');
    expect(created.project.rooms).toHaveLength(1);

    // 4. Upload a real 1024x1024 image -> sharp normalizes to 1280x720 <= 44,000 B JPEG
    const rawImg = await generateSyntheticRoomImage(42, 1024, 1024);
    const uploadRes = await fetch(
      `${srv.url}/api/projects/${created.project.id}/rooms/main-room/anchor`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Charter-Token': boot.csrfToken,
        },
        body: JSON.stringify({
          slot: 'canonical',
          base64Data: rawImg.toString('base64'),
          provenanceKind: 'manual-upload',
        }),
      },
    );
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as {
      anchorRef: { byteLength: number; relativePath: string; width: number; height: number };
      project: WalkWorldProject;
    };
    expect(uploaded.anchorRef.width).toBe(1280);
    expect(uploaded.anchorRef.height).toBe(720);
    expect(uploaded.anchorRef.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);

    // Serve anchor over HTTP and verify actual JPEG dimensions & size
    const filename = uploaded.anchorRef.relativePath.replace(/^anchors\//, '');
    const imgResp = await fetch(`${srv.url}/api/projects/${created.project.id}/anchors/${filename}`);
    expect(imgResp.status).toBe(200);
    expect(imgResp.headers.get('content-type')).toBe('image/jpeg');
    const servedBuf = Buffer.from(await imgResp.arrayBuffer());
    expect(servedBuf.byteLength).toBeLessThanOrEqual(44_000);
    const meta = await sharp(servedBuf).metadata();
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(720);

    // 5. Non-destructive world-forge re-import preserves pinned anchors & locked prompt overrides
    const chapelRes = await fetch(`${srv.url}/api/projects/chapel-threshold`);
    const chapelBundle = (await chapelRes.json()) as { project: WalkWorldProject };
    const chapelWithLock: WalkWorldProject = {
      ...chapelBundle.project,
      rooms: chapelBundle.project.rooms.map((r) =>
        r.id === 'chapel-nave'
          ? {
              ...r,
              neural: {
                ...r.neural,
                lockOverride: true,
                manualPromptOverride: 'First-person POV custom locked nave prompt. Audio: Wind on stone.',
              },
            }
          : r,
      ),
    };
    const wfJson = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
    const reimported = mergeWorldForgeReimport(chapelWithLock, wfJson);
    expect(reimported.preservedOverrides).toBe(1);
    const mergedNave = reimported.project.rooms.find((r) => r.id === 'chapel-nave')!;
    expect(mergedNave.neural.manualPromptOverride).toContain('custom locked nave prompt');
    expect(mergedNave.neural.lockOverride).toBe(true);
    if (chapelWithLock.rooms.find((r) => r.id === 'chapel-nave')?.neural.canonicalAnchor) {
      expect(reimported.preservedAnchors).toBeGreaterThanOrEqual(1);
      expect(mergedNave.neural.canonicalAnchor?.byteLength).toBeLessThanOrEqual(44_000);
    }

    // 6. Phase 2 Signed Three-Artifact Split Export aligns 1:1 with RoomNode.id === Zone.id
    const splitRes = await fetch(`${srv.url}/api/projects/chapel-threshold/export/split`);
    expect(splitRes.status).toBe(200);
    const split = (await splitRes.json()) as {
      hostPackId: string;
      startingZoneId: string;
      contentPack: {
        schemaVersion: string;
        startingZoneId?: string;
        zones: Array<{ id: string }>;
        entities: Array<{ id: string }>;
      };
      manifest: {
        id: string;
        engineVersion: string;
        contentHash: string;
        modules: string[];
      };
      stageManifest: { rooms: Array<{ roomId: string }> };
    };
    expect(split.hostPackId).toBe('chapel-threshold');
    expect(split.startingZoneId).toBe('chapel-entrance');
    expect(split.contentPack.schemaVersion).toBe('4.5.0');
    expect(split.contentPack.startingZoneId).toBeUndefined();
    expect(split.manifest.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(split.contentPack.zones.map((z) => z.id)).toEqual(
      split.stageManifest.rooms.map((r) => r.roomId),
    );
    expect(split.contentPack.entities.map((e) => e.id)).toContain('brother-aldric');
  });

  it('includes empirical +8 frame flush-tail ($0.0336) in paid Genie 4 burst reservations', () => {
    const est30 = estimateBurstCostUsd(30, GENIE4_ESTIMATED_USD_PER_SEC);
    expect(est30).toBeCloseTo(30 * GENIE4_ESTIMATED_USD_PER_SEC + GENIE4_FLUSH_TAIL_USD, 6);
    expect(estimateBurstCostUsd(30, 0)).toBe(0);
  });
});
