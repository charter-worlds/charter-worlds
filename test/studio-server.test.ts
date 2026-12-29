// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/server/project-store.js';
import {
  GENIE4_ESTIMATED_USD_PER_SEC,
  GENIE4_FLUSH_TAIL_USD,
  estimateBurstCostUsd,
} from '../src/server/spend-guard.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { ANCHOR_MAX_BYTES, type WalkWorldProject } from '../src/shared/schema.js';
import { generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import { mergeWorldForgeReimport } from '../src/shared/wf-importer.js';

const CHAPEL_FIXTURE_PATH = resolve(process.cwd(), 'fixtures/chapel-threshold.json');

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
    });
    runningServers.push(srv);

    // 1. Bootstrap reports $0 stub backend & CSRF token
    const bootRes = await fetch(`${srv.url}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      csrfToken: string;
      genie4SdkInstalled?: boolean;
      limits: { anchorMaxBytes: number };
      backend: { providerId: string; estimatedCostPerSecUsd: number; liveEnabled: boolean };
    };
    expect(boot.limits.anchorMaxBytes).toBe(44_000);
    expect(boot.genie4SdkInstalled).toBe(true);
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

  it('exercises ProjectStore multi-slot anchors, deletes, uniqueId collisions, corrupt-folder resilience, and splat errors', async () => {
    const { worldsDir } = createTempWorkspace();
    const store = new ProjectStore({ worldsDir, chapelFixturePath: CHAPEL_FIXTURE_PATH });
    await store.ensureSeededWorlds();

    // Corrupt folder inside worldsDir is skipped cleanly by listProjects()
    const corruptDir = join(worldsDir, 'corrupt-world');
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(join(corruptDir, 'project.charter.json'), '{not-valid-json', 'utf8');
    expect(store.listProjects().some((p) => p.id === 'corrupt-world')).toBe(false);

    // Duplicate names produce unique suffixed IDs
    const p1 = store.createProject({ kind: 'room', name: 'Quiet Study' });
    const p2 = store.createProject({ kind: 'room', name: 'Quiet Study' });
    const p3 = store.createProject({ kind: 'town', name: 'Quiet Study' });
    expect(p1.id).toBe('quiet-study');
    expect(p2.id).toBe('quiet-study-2');
    expect(p3.id).toBe('quiet-study-3');
    expect(p3.rooms.map((r) => r.id)).toEqual(['market-square', 'anchor-inn', 'clockmaker-workshop']);

    // Genre-matched starter town template selection in ProjectStore.createProject
    const scifiTown = store.createProject({
      kind: 'town',
      name: 'Orbital Relay',
      genre: 'sci-fi orbital station',
    });
    expect(scifiTown.rooms.map((r) => r.id)).toEqual([
      'docking-concourse',
      'hydroponics-bay',
      'comms-relay',
    ]);
    const noirTown = store.createProject({
      kind: 'town',
      name: 'Midnight Precinct',
      genre: 'hardboiled noir detective',
    });
    expect(noirTown.rooms.map((r) => r.id)).toEqual([
      'rainline-alley',
      'precinct-office',
      'late-night-diner',
    ]);
    const desertTown = store.createProject({
      kind: 'town',
      name: 'Sunwell Oasis',
      genre: 'desert frontier',
    });
    expect(desertTown.rooms.map((r) => r.id)).toEqual([
      'sunwell-plaza',
      'caravanserai-hall',
      'cistern-workshop',
    ]);

    // Strip artPresetId on disk to verify getProject backfill
    const rawDisk = JSON.parse(
      readFileSync(join(worldsDir, p1.id, 'project.charter.json'), 'utf8'),
    ) as Record<string, unknown>;
    delete rawDisk.artPresetId;
    writeFileSync(join(worldsDir, p1.id, 'project.charter.json'), JSON.stringify(rawDisk), 'utf8');
    const backfilled = store.getProject(p1.id);
    expect(backfilled?.artPresetId).toBeTruthy();

    // Multi-slot anchors: canonical, architectural, entry:<from>, variant:<hash>
    const img = await generateSyntheticRoomImage(21, 640, 360);
    const roomId = p1.rooms[0]!.id;
    for (const slot of ['canonical', 'architectural', 'entry:street', 'variant:night-rain'] as const) {
      const saved = await store.saveRoomAnchor({
        projectId: p1.id,
        roomId,
        slot,
        imageBuffer: img,
      });
      expect(saved.anchorRef.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);
    }

    for (const slot of ['architectural', 'entry:street', 'variant:night-rain', 'canonical'] as const) {
      const updated = store.deleteRoomAnchor({ projectId: p1.id, roomId, slot });
      expect(updated.id).toBe(p1.id);
    }

    // Error paths on missing project/room
    await expect(
      store.saveRoomAnchor({ projectId: 'no-such-proj', roomId, slot: 'canonical', imageBuffer: img }),
    ).rejects.toThrow(/not found/);
    await expect(
      store.saveRoomAnchor({ projectId: p1.id, roomId: 'no-such-room', slot: 'canonical', imageBuffer: img }),
    ).rejects.toThrow(/not found/);
    expect(() =>
      store.deleteRoomAnchor({ projectId: 'no-such-proj', roomId, slot: 'canonical' }),
    ).toThrow(/not found/);
    expect(() =>
      store.deleteRoomAnchor({ projectId: p1.id, roomId: 'no-such-room', slot: 'canonical' }),
    ).toThrow(/not found/);

    // Splat error paths + explicit empty sourceAnchorSha256 + delete errors
    const ply = Buffer.from(generateSyntheticChapelSplatPly(9));
    await expect(
      store.saveRoomSplat({ projectId: 'no-such-proj', roomId, buffer: ply }),
    ).rejects.toThrow(/not found/);
    await expect(
      store.saveRoomSplat({ projectId: p1.id, roomId: 'no-such-room', buffer: ply }),
    ).rejects.toThrow(/not found/);
    const splatSaved = await store.saveRoomSplat({
      projectId: p1.id,
      roomId,
      buffer: ply,
      sourceAnchorSha256: '',
      generatorId: '  ',
    });
    expect(splatSaved.splatRef.provenance.generatorId).toBe('manual-upload');
    expect(splatSaved.splatRef.provenance.sourceAnchorSha256).toBeUndefined();
    expect(() => store.deleteRoomSplat({ projectId: 'no-such-proj', roomId })).toThrow(/not found/);
    expect(() => store.deleteRoomSplat({ projectId: p1.id, roomId: 'no-such-room' })).toThrow(/not found/);

    // Re-import via store.importWorldForge (fresh + merge into targetProjectId)
    const wfJson = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
    const freshImp = store.importWorldForge({ wfJson });
    expect(freshImp.preservedAnchors).toBe(0);
    const mergedImp = store.importWorldForge({ wfJson, targetProjectId: freshImp.project.id });
    expect(mergedImp.project.id).toBe(freshImp.project.id);

    // Delete existing, non-existent, and invalid project IDs
    expect(store.deleteProject(p2.id)).toBe(true);
    expect(store.deleteProject('nonexistent-world')).toBe(false);
    expect(store.deleteProject('Bad Upper')).toBe(false);
    expect(store.getProject('Bad Upper')).toBeNull();
  });

  it('exercises remaining StudioServer HTTP routes (PUT, DELETE, import-wf, anchor DELETE, RPG 409/503, SPA/fallback, malformed URI)', async () => {
    const base = mkdtempSync(join(tmpdir(), 'charter-http-'));
    tempDirs.push(base);
    const clientDir = join(base, 'client');
    mkdirSync(clientDir, { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>SPA</body></html>', 'utf8');

    const srv = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds'),
      ledgerPath: join(base, 'ledger.json'),
      chapelFixturePath: CHAPEL_FIXTURE_PATH,
      staticClientDir: clientDir,
    });
    runningServers.push(srv);
    const headers = { 'Content-Type': 'application/json', 'X-Charter-Token': srv.csrfToken };

    // 404 on unknown project / export / route + 400 on malformed URI
    expect((await fetch(`${srv.url}/api/projects/does-not-exist`)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/projects/does-not-exist/export/split`)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/unknown-endpoint`)).status).toBe(404);
    expect((await fetch(`${srv.url}/%E0%A4%A`)).status).toBe(400);

    // SPA fallback for unknown non-api route serves index.html
    const spa = await fetch(`${srv.url}/rooms/chapel-nave`);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain('SPA');

    // import-wf 400 + 200 fresh
    expect(
      (await fetch(`${srv.url}/api/projects/import-wf`, { method: 'POST', headers, body: '{}' })).status,
    ).toBe(400);
    const wfJson = JSON.parse(readFileSync(CHAPEL_FIXTURE_PATH, 'utf8'));
    const imp1 = await fetch(`${srv.url}/api/projects/import-wf`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ wfJson }),
    });
    expect(imp1.status).toBe(200);
    const imp1Data = (await imp1.json()) as { project: { id: string; name: string } };

    // PUT update
    const putRes = await fetch(`${srv.url}/api/projects/${imp1Data.project.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...imp1Data.project, name: 'Updated Chapel' }),
    });
    expect(putRes.status).toBe(200);

    // Anchor validation errors (missing base64Data, too small) + valid upload + DELETE slot
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ base64Data: 'AAAA' }),
        })
      ).status,
    ).toBe(400);

    const img = await generateSyntheticRoomImage(3, 640, 360);
    const upArch = await fetch(
      `${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ slot: 'architectural', base64Data: img.toString('base64') }),
      },
    );
    expect(upArch.status).toBe(200);

    const delArch = await fetch(
      `${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/anchor/architectural`,
      { method: 'DELETE', headers },
    );
    expect(delArch.status).toBe(200);

    // Splat validation errors (JSON missing base64Data, binary too small) + query pose params
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/splat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/splat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
          body: Buffer.from('tiny'),
        })
      ).status,
    ).toBe(400);
    const posePost = await fetch(
      `${srv.url}/api/projects/${imp1Data.project.id}/rooms/chapel-nave/splat?format=ply&spawnX=0.5&spawnY=1.6&spawnZ=2.0&yawDeg=15&moveRadiusMeters=3.0&sourceAnchorSha256=`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Charter-Token': srv.csrfToken },
        body: Buffer.from(generateSyntheticChapelSplatPly(12)),
      },
    );
    expect(posePost.status).toBe(200);

    // RPG endpoints when inactive (state, 409 action/advance/save, 200 stop, 404/503 start)
    expect((await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/state`)).status).toBe(200);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/action`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ verb: 'inspect' }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/advance`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ rounds: 1 }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/save`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/stop`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${srv.url}/api/projects/no-such-project/rpg/start`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(404);

    // 503 SidecarNotFoundError when AI_RPG_ENGINE_CLI_PATH points to missing binary
    const prevCli = process.env.AI_RPG_ENGINE_CLI_PATH;
    process.env.AI_RPG_ENGINE_CLI_PATH = join(base, 'definitely-missing-cli.js');
    try {
      const missingSidecar = await fetch(`${srv.url}/api/projects/${imp1Data.project.id}/rpg/start`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      expect(missingSidecar.status).toBe(503);
    } finally {
      if (prevCli === undefined) delete process.env.AI_RPG_ENGINE_CLI_PATH;
      else process.env.AI_RPG_ENGINE_CLI_PATH = prevCli;
    }

    // DELETE project -> 200 then 404
    expect(
      (await fetch(`${srv.url}/api/projects/${imp1Data.project.id}`, { method: 'DELETE', headers })).status,
    ).toBe(200);
    expect(
      (await fetch(`${srv.url}/api/projects/${imp1Data.project.id}`, { method: 'DELETE', headers })).status,
    ).toBe(404);

    // Plain-text fallback when staticClientDir is omitted
    const apiOnly = await createStudioServer({
      host: '127.0.0.1',
      port: 0,
      worldsDir: join(base, 'worlds-api-only'),
      ledgerPath: join(base, 'ledger-api-only.json'),
    });
    runningServers.push(apiOnly);
    const plainRes = await fetch(`${apiOnly.url}/`);
    expect(plainRes.status).toBe(200);
    expect(await plainRes.text()).toContain('Charter Worlds API server running');
  });
});
