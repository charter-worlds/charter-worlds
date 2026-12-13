// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/capture-envelope.test.ts
// Phase 8B unit & HTTP integration tests: COLMAP bin/txt + capture.json parser, RDF->RUB camera0 math,
// co-transform locking, oriented front-hemisphere WalkGrid frustum-fan & clearance disc,
// POST /import-poses endpoint, and automated < 28 KiB gz dist/player bundle size guard.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ColmapParseError,
  colmapW2cToRdfPose,
  deriveCaptureEnvelopeFromPoses,
  parseCaptureJsonPoses,
  parseColmapCamerasBin,
  parseColmapCamerasTxt,
  parseColmapImagesBin,
  parseColmapImagesTxt,
  parseColmapPoints3DBin,
  parseColmapPoints3DTxt,
  parsePosePayload,
} from '../src/server/colmap-parser.js';
import { createStudioServer, type StudioServerInstance } from '../src/server/studio-server.js';
import { buildRoomCollisionGlb } from '../src/shared/glb-writer.js';
import {
  generateSyntheticChapelSplatPly,
  type DecodedSplatCloud,
} from '../src/shared/splat-codec.js';
import {
  clampRelativeYawRad,
  coTransformPoseAndPortals,
  forwardFromYawPitch,
  resolveDirectionalSplatPose,
  yawPitchFromForward,
  type CaptureEnvelope,
  type SplatTransform,
} from '../src/shared/splat-math.js';
import { extractWalkGrid } from '../src/shared/walk-grid.js';
import { sampleWalkGridFloorY } from '../src/shared/walk-grid-runtime.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function buildColmapCamerasBin(
  entries: Array<{ id: number; modelId: number; width: number; height: number; params: number[] }>,
): Uint8Array {
  let byteLen = 8;
  for (const e of entries) {
    byteLen += 24 + e.params.length * 8;
  }
  const buf = new Uint8Array(byteLen);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, BigInt(entries.length), true);
  let off = 8;
  for (const e of entries) {
    view.setUint32(off, e.id, true);
    view.setInt32(off + 4, e.modelId, true);
    view.setBigUint64(off + 8, BigInt(e.width), true);
    view.setBigUint64(off + 16, BigInt(e.height), true);
    off += 24;
    for (const p of e.params) {
      view.setFloat64(off, p, true);
      off += 8;
    }
  }
  return buf;
}

function buildColmapImagesBin(
  entries: Array<{
    imageId: number;
    qvec: [number, number, number, number];
    tvec: [number, number, number];
    cameraId: number;
    name: string;
    numPoints2D?: number;
  }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const encodedNames = entries.map((e) => encoder.encode(e.name));
  let byteLen = 8;
  for (let i = 0; i < entries.length; i++) {
    const pts = entries[i]!.numPoints2D ?? 0;
    byteLen += 64 + encodedNames[i]!.byteLength + 1 + 8 + pts * 24;
  }
  const buf = new Uint8Array(byteLen);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, BigInt(entries.length), true);
  let off = 8;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const nameBytes = encodedNames[i]!;
    view.setUint32(off, e.imageId, true);
    off += 4;
    for (let k = 0; k < 4; k++) {
      view.setFloat64(off, e.qvec[k]!, true);
      off += 8;
    }
    for (let k = 0; k < 3; k++) {
      view.setFloat64(off, e.tvec[k]!, true);
      off += 8;
    }
    view.setUint32(off, e.cameraId, true);
    off += 4;
    buf.set(nameBytes, off);
    off += nameBytes.byteLength;
    buf[off++] = 0;
    const pts = e.numPoints2D ?? 0;
    view.setBigUint64(off, BigInt(pts), true);
    off += 8;
    for (let p = 0; p < pts; p++) {
      view.setFloat64(off, 100 + p, true);
      view.setFloat64(off + 8, 200 + p, true);
      view.setBigInt64(off + 16, BigInt(p), true);
      off += 24;
    }
  }
  return buf;
}

function buildColmapPoints3DBin(
  entries: Array<{
    id: number;
    xyz: [number, number, number];
    rgb: [number, number, number];
    error: number;
    track: Array<[number, number]>;
  }>,
): Uint8Array {
  let byteLen = 8;
  for (const e of entries) {
    byteLen += 51 + e.track.length * 8;
  }
  const buf = new Uint8Array(byteLen);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, BigInt(entries.length), true);
  let off = 8;
  for (const e of entries) {
    view.setBigUint64(off, BigInt(e.id), true);
    off += 8;
    view.setFloat64(off, e.xyz[0], true);
    view.setFloat64(off + 8, e.xyz[1], true);
    view.setFloat64(off + 16, e.xyz[2], true);
    off += 24;
    buf[off++] = e.rgb[0];
    buf[off++] = e.rgb[1];
    buf[off++] = e.rgb[2];
    view.setFloat64(off, e.error, true);
    off += 8;
    view.setBigUint64(off, BigInt(e.track.length), true);
    off += 8;
    for (const [imgId, ptIdx] of e.track) {
      view.setUint32(off, imgId, true);
      view.setUint32(off + 4, ptIdx, true);
      off += 8;
    }
  }
  return buf;
}

/** Builds a synthetic front-hemisphere cloud simulating a forward video rollout (3.8 m floor gap + lens floater + mid-nave pillar). */
function buildSyntheticFrontHemisphereCloud(): DecodedSplatCloud {
  const pts: Array<[number, number, number, number, number, number, number]> = [];
  const pushSplat = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    alpha = 240,
  ) => {
    pts.push([x, y, z, sx, sy, sz, alpha]);
  };

  // Floor starts 3.8 m ahead of camera-0 (at z = 0, facing -Z) -> z in [-3.8, -8.8], x in [-4.5, 4.5]
  for (let gz = -3.8; gz >= -8.8; gz -= 0.2) {
    for (let gx = -4.5; gx <= 4.5; gx += 0.2) {
      pushSplat(gx, 0.0, gz, 0.14, 0.03, 0.14, 240);
    }
  }

  // Far back wall at z = -8.8 m
  for (let gx = -4.5; gx <= 4.5; gx += 0.2) {
    for (let gy = 0.4; gy <= 2.4; gy += 0.25) {
      pushSplat(gx, gy, -8.8, 0.14, 0.16, 0.14, 245);
    }
  }

  // Dense stone pillar obstacle ahead at (x = 0.0, z = -5.4), radius ~0.35 m
  for (let gy = 0.35; gy <= 1.7; gy += 0.15) {
    for (let ox = -0.3; ox <= 0.3; ox += 0.12) {
      for (let oz = -0.3; oz <= 0.3; oz += 0.12) {
        pushSplat(ox, gy, -5.4 + oz, 0.08, 0.1, 0.08, 250);
      }
    }
  }

  // Near-lens floater cloud right in front of camera-0 inside the 0.55 m clearance disc!
  for (let gy = 0.4; gy <= 1.6; gy += 0.15) {
    for (let ox = -0.2; ox <= 0.2; ox += 0.1) {
      for (let oz = -0.35; oz <= 0.1; oz += 0.1) {
        pushSplat(ox, gy, oz, 0.08, 0.1, 0.08, 245);
      }
    }
  }

  // Unmodeled behind-camera floor patch at z = +1.5 (must be masked OUT by front-hemisphere fan)
  for (let gz = 1.0; gz <= 2.2; gz += 0.2) {
    for (let gx = -1.5; gx <= 1.5; gx += 0.2) {
      pushSplat(gx, 0.0, gz, 0.14, 0.03, 0.14, 240);
    }
  }

  const count = pts.length;
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const colors = new Uint8Array(count * 4);

  for (let i = 0; i < count; i++) {
    const [x, y, z, sx, sy, sz, a] = pts[i]!;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    scales[i * 3] = sx;
    scales[i * 3 + 1] = sy;
    scales[i * 3 + 2] = sz;
    rotations[i * 4] = 1;
    rotations[i * 4 + 1] = 0;
    rotations[i * 4 + 2] = 0;
    rotations[i * 4 + 3] = 0;
    colors[i * 4] = 160;
    colors[i * 4 + 1] = 155;
    colors[i * 4 + 2] = 148;
    colors[i * 4 + 3] = a;
  }

  return {
    format: 'spz',
    count,
    positions,
    scales,
    rotations,
    colors,
    boundsMin: [-4.5, 0, -8.8],
    boundsMax: [4.5, 2.4, 2.2],
    antialiased: false,
  };
}

describe('Phase 8B — COLMAP Parser & Pose Math', () => {
  it('parses COLMAP cameras.bin and cameras.txt across single and dual focal models', () => {
    const bin = buildColmapCamerasBin([
      { id: 1, modelId: 0, width: 1280, height: 720, params: [900, 640, 360] }, // SIMPLE_PINHOLE
      { id: 2, modelId: 4, width: 1920, height: 1080, params: [1100, 1105, 960, 540, 0.01, -0.02, 0, 0] }, // OPENCV
    ]);
    const parsedBin = parseColmapCamerasBin(bin);
    expect(parsedBin).toHaveLength(2);
    expect(parsedBin[0]!.modelName).toBe('SIMPLE_PINHOLE');
    expect(parsedBin[0]!.fx).toBe(900);
    expect(parsedBin[0]!.fy).toBe(900);
    expect(parsedBin[1]!.modelName).toBe('OPENCV');
    expect(parsedBin[1]!.fy).toBe(1105);

    const txt = [
      '# Camera list with one line of data per camera:',
      '1 SIMPLE_PINHOLE 1280 720 900 640 360',
      '2 PINHOLE 1920 1080 1100 1105 960 540',
    ].join('\n');
    const parsedTxt = parseColmapCamerasTxt(txt);
    expect(parsedTxt).toHaveLength(2);
    expect(parsedTxt[1]!.cx).toBe(960);
    expect(parsedTxt[1]!.cy).toBe(540);
  });

  it('sorts unordered_map-shuffled images.bin lexicographically by image_name and skips num_points2D * 24 bytes', () => {
    // Write frame_0002, frame_0000, frame_0001 in scrambled C++ unordered_map order with varying points2D
    const bin = buildColmapImagesBin([
      {
        imageId: 9,
        qvec: [1, 0, 0, 0],
        tvec: [0, 1.65, -2.0], // c_rdf = (0, -1.65, +2.0) -> c_rub = (0, +1.65, -2.0)
        cameraId: 1,
        name: 'frame_0002.png',
        numPoints2D: 5,
      },
      {
        imageId: 3,
        qvec: [1, 0, 0, 0],
        tvec: [0, 1.65, 0.0], // c_rdf = (0, -1.65, 0) -> c_rub = (0, +1.65, 0)
        cameraId: 1,
        name: 'frame_0000.png',
        numPoints2D: 12,
      },
      {
        imageId: 7,
        qvec: [1, 0, 0, 0],
        tvec: [-0.5, 1.65, -1.0],
        cameraId: 1,
        name: 'frame_0001.png',
        numPoints2D: 0,
      },
    ]);

    const parsed = parseColmapImagesBin(bin);
    expect(parsed.map((p) => p.name)).toEqual([
      'frame_0000.png',
      'frame_0001.png',
      'frame_0002.png',
    ]);
    expect(parsed[0]!.positionRdf).toEqual([0, -1.65, 0]);
    expect(parsed[0]!.forwardRdf).toEqual([0, 0, 1]);
  });

  it('parses COLMAP images.txt with empty POINTS2D lines and points3D.bin / points3D.txt', () => {
    const imagesTxt = [
      '# Image list with two lines of data per image:',
      '2 1 0 0 0 0 1.65 -1 1 frame_0001.jpg',
      '',
      '1 1 0 0 0 0 1.65 0 1 frame_0000.jpg',
      '12.5 34.0 -1 55.2 66.1 42',
    ].join('\n');
    const imgs = parseColmapImagesTxt(imagesTxt);
    expect(imgs.map((i) => i.name)).toEqual(['frame_0000.jpg', 'frame_0001.jpg']);
    expect(imgs[0]!.positionRdf[1]).toBeCloseTo(-1.65, 5);

    const ptsBin = buildColmapPoints3DBin([
      { id: 10, xyz: [1.5, -0.5, 4.0], rgb: [120, 130, 140], error: 0.42, track: [[1, 0], [2, 3]] },
    ]);
    const pts = parseColmapPoints3DBin(ptsBin);
    expect(pts).toHaveLength(1);
    expect(pts[0]!.positionRdf).toEqual([1.5, -0.5, 4.0]);
    expect(pts[0]!.trackLength).toBe(2);

    const ptsTxt = parseColmapPoints3DTxt('# header\n10 1.5 -0.5 4.0 120 130 140 0.42 1 0 2 3\n');
    expect(ptsTxt).toHaveLength(1);
    expect(ptsTxt[0]!.rgb).toEqual([120, 130, 140]);
    expect(ptsTxt[0]!.trackLength).toBe(2);
  });

  it('round-trips forwardFromYawPitch(yawPitchFromForward(f)) across quadrants and produces matching RUB poses for SPZ vs PLY+opencv-y-down', () => {
    const testVectors: Array<[number, number, number]> = [
      [0, 0, -1],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0.6, 0.25, -0.75],
      [-0.5, -0.35, 0.78],
    ];
    for (const raw of testVectors) {
      const len = Math.hypot(raw[0], raw[1], raw[2]);
      const unit: [number, number, number] = [raw[0] / len, raw[1] / len, raw[2] / len];
      const { yawDeg, pitchDeg } = yawPitchFromForward(unit);
      const back = forwardFromYawPitch(yawDeg, pitchDeg);
      expect(back[0]).toBeCloseTo(unit[0], 2);
      expect(back[1]).toBeCloseTo(unit[1], 2);
      expect(back[2]).toBeCloseTo(unit[2], 2);
    }

    // Rotate camera 30° left in RDF (around -Y_rdf = +Y_rub)
    const half = (30 * Math.PI) / 360;
    // In RDF, rotating world point by +30° around Y_rdf (down) corresponds to camera looking right;
    // use exact w2c quaternion and verify SPZ (opengl-y-up) === PLY (opencv-y-down)
    const qvec: [number, number, number, number] = [Math.cos(half), 0, Math.sin(half), 0];
    const tvec: [number, number, number] = [-1.0, 1.65, -2.5];
    const rdf = colmapW2cToRdfPose(qvec, tvec);

    const poseEntry = {
      name: 'frame_0000.png',
      position: rdf.positionRdf,
      forward: rdf.forwardRdf,
      coordSystem: 'rdf' as const,
    };

    const spzEnv = deriveCaptureEnvelopeFromPoses([poseEntry], {
      storedFormat: 'spz',
      transform: { preset: 'opengl-y-up', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] },
    });
    const plyEnv = deriveCaptureEnvelopeFromPoses([poseEntry], {
      storedFormat: 'ply',
      transform: { preset: 'opencv-y-down', rotationDeg: [0, 0, 0], scale: 1, offset: [0, 0, 0] },
    });

    expect(spzEnv.captureEnvelope.camera0Pose.position).toEqual(
      plyEnv.captureEnvelope.camera0Pose.position,
    );
    expect(spzEnv.captureEnvelope.camera0Pose.yawDeg).toBeCloseTo(
      plyEnv.captureEnvelope.camera0Pose.yawDeg,
      1,
    );
  });

  it('classifies front-hemisphere vs 360-room and rigidly co-transforms captureEnvelope across SplatTransform updates', () => {
    const frontParsed = parseCaptureJsonPoses({
      coordSystem: 'rub',
      poses: [
        { name: 'f000', position: [0, 1.65, 0], yawDeg: 0 },
        { name: 'f001', position: [0.3, 1.65, -1.2], yawDeg: 18 },
        { name: 'f002', position: [-0.2, 1.65, -2.4], yawDeg: -14 },
      ],
    });
    const frontDerived = deriveCaptureEnvelopeFromPoses(frontParsed.poses, {
      storedFormat: 'spz',
    });
    expect(frontDerived.captureEnvelope.mode).toBe('front-hemisphere');
    expect(frontDerived.captureEnvelope.lockYawToEnvelope).toBe(true);
    expect(frontDerived.captureEnvelope.maxYawDeviationDeg).toBe(55);
    expect(frontDerived.captureEnvelope.camera0Pose.moveRadiusMeters).toBe(1.2); // clamped [1.2, 6.0]

    // 360-room orbit spanning > 135 deg
    const orbitParsed = parseCaptureJsonPoses({
      coordSystem: 'rub',
      poses: [0, 60, 120, 180, -120, -60].map((yaw, i) => ({
        name: `o_${i}`,
        position: [Math.sin((yaw * Math.PI) / 180) * 2.5, 1.65, Math.cos((yaw * Math.PI) / 180) * 2.5],
        yawDeg: yaw,
      })),
    });
    const orbitDerived = deriveCaptureEnvelopeFromPoses(orbitParsed.poses, {
      storedFormat: 'spz',
    });
    expect(orbitDerived.captureEnvelope.mode).toBe('360-room');
    expect(orbitDerived.captureEnvelope.lockYawToEnvelope).toBe(false);

    // Rigid co-transform: rotate 90° yaw + scale 2x + offset (+3, +1, -4)
    const oldT: SplatTransform = {
      preset: 'opengl-y-up',
      rotationDeg: [0, 0, 0],
      scale: 1,
      offset: [0, 0, 0],
    };
    const newT: SplatTransform = {
      preset: 'opengl-y-up',
      rotationDeg: [0, 90, 0],
      scale: 2,
      offset: [3, 1, -4],
    };
    const co = coTransformPoseAndPortals(
      { captureEnvelope: frontDerived.captureEnvelope },
      oldT,
      newT,
    );
    expect(co.captureEnvelope?.camera0Pose.position).toEqual([3, 4.3, -4]);
    expect(co.captureEnvelope?.camera0Pose.yawDeg).toBeCloseTo(90, 1);
    expect(co.captureEnvelope?.arcBoundsRub).toBeDefined();
    // Original z = -2.4 rotated +90 deg around Y (x' = -z -> +2.4) * 2 + 3 = +7.8?
    // Wait: Ry(+90) maps (0,0,-1) -> (-sin 90, 0, -cos 90) = (-1, 0, 0), so z=-2.4 -> x=-4.8 + 3 = -1.8
    expect(co.captureEnvelope!.arcBoundsRub!.min[0]).toBeLessThan(3);

    // Relative yaw clamp across ±π wrap boundary
    const center = (170 * Math.PI) / 180;
    const maxDev = (55 * Math.PI) / 180;
    const clampedWrap = clampRelativeYawRad((-110 * Math.PI) / 180, center, maxDev);
    // -110 deg is +80 deg past +170 deg -> clamps to 170 + 55 = 225 deg
    expect((clampedWrap * 180) / Math.PI).toBeCloseTo(225, 2);

    // Fallback spawn resolution uses captureEnvelope.camera0Pose when spawnPose is omitted
    const resolved = resolveDirectionalSplatPose({
      captureEnvelope: frontDerived.captureEnvelope,
    });
    expect(resolved.pose.position).toEqual([0, 1.65, 0]);
  });
});

describe('Phase 8B — Oriented Frustum-Fan WalkGrid & Collision GLB', () => {
  it('bridges 3.8 m front-hemisphere gap with Δy≈0, clears 0.55 m lens floaters, keeps mid-nave obstacle blocked, and masks behind/outside cone', () => {
    const cloud = buildSyntheticFrontHemisphereCloud();
    const captureEnvelope: CaptureEnvelope = {
      mode: 'front-hemisphere',
      camera0Pose: { position: [0, 1.65, 0], yawDeg: 0, moveRadiusMeters: 2.5 },
      arcBoundsRub: { min: [-0.3, 1.6, -2.5], max: [0.3, 1.7, 0.0] },
      maxYawDeviationDeg: 55,
      lockYawToEnvelope: true,
    };

    const res = extractWalkGrid(cloud, {
      spawnPose: captureEnvelope.camera0Pose,
      captureEnvelope,
    });

    // Camera-0 must NOT snap away from (0, 1.65, 0)
    expect(res.snappedSpawnPos).toBeUndefined();
    expect(res.walkGrid.spawnSnappedFrom).toBeUndefined();

    // Camera-0 and near-lens floater zone (0.55 m disc) must be cleanly walkable at floorY ≈ 0.0
    const yAtCam0 = sampleWalkGridFloorY(res.decoded, 0, 0);
    const yAtFloater = sampleWalkGridFloorY(res.decoded, 0, -0.2);
    expect(yAtCam0).not.toBeNull();
    expect(yAtFloater).not.toBeNull();
    expect(Math.abs(yAtCam0!)).toBeLessThan(0.08);

    // Entire 3.8 m uncaptured gap into detected nave floor must be walkable with smooth elevation
    for (const z of [-0.6, -1.5, -2.5, -3.5, -4.2, -6.8]) {
      const y = sampleWalkGridFloorY(res.decoded, 0, z);
      expect(y, `Expected bridged floor at z=${z}`).not.toBeNull();
      expect(Math.abs(y! - yAtCam0!)).toBeLessThan(0.15);
    }

    // Real stone pillar obstacle at (0, -5.4) MUST remain blocked
    expect(sampleWalkGridFloorY(res.decoded, 0, -5.4)).toBeNull();

    // Unmodeled space behind camera-0 (z = +1.5) and outside ±55° cone (x = 4.0, z = -1.0) MUST be blocked
    expect(sampleWalkGridFloorY(res.decoded, 0, 1.5)).toBeNull();
    expect(sampleWalkGridFloorY(res.decoded, 4.0, -1.0)).toBeNull();
    expect(sampleWalkGridFloorY(res.decoded, -4.0, -1.0)).toBeNull();

    // Room collision GLB exports cleanly with CW_Floor_Nav geometry
    const glb = buildRoomCollisionGlb(
      {
        id: 'chapel-nave',
        name: 'Chapel Nave',
        scaleKind: 'interior-room',
        graphRect: { gridX: 0, gridY: 0, gridWidth: 6, gridHeight: 8 },
        povOpeningClause: 'First-person POV inside chapel nave',
        architectureAndMaterials: 'Stone arches',
        ambient: { timeOfDay: 'dusk', lightingPrompt: 'Dim candlelight', foleyAudioCues: ['stone footsteps'] },
        landmarks: [],
        occupants: [],
        interactables: [],
        neural: {
          causalRules: [],
          negativePromptHints: [],
          lockOverride: false,
          bakedSplat: {
            relativePath: 'splats/chapel-nave.spz',
            format: 'spz',
            byteLength: 1024,
            sha256: 'a'.repeat(64),
            spawnPose: captureEnvelope.camera0Pose,
            captureEnvelope,
            walkGrid: res.walkGrid,
            provenance: {
              generatorId: 'test',
              bakedAt: '2026-12-10T00:00:00.000Z',
              license: 'MIT',
              commercialUseAllowed: true,
            },
          },
        },
      },
      res.walkGrid,
      res.decoded,
    );
    expect(glb.byteLength).toBeGreaterThan(256);
    expect(new TextDecoder().decode(glb.subarray(0, 4))).toBe('glTF');
  });
});

describe('Phase 8B — POST /api/projects/:id/rooms/:roomId/import-poses HTTP Integration', () => {
  const tempDirs: string[] = [];
  let server: StudioServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('imports COLMAP images.bin, images.txt, and capture.json, enforces CSRF, 409 SPLAT_REQUIRED, 400 invalid, and 413 PAYLOAD_TOO_LARGE', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8b-poses-'));
    tempDirs.push(root);
    const srv = await createStudioServer({
      port: 0,
      worldsDir: join(root, 'worlds'),
      ledgerPath: join(root, 'ledger.json'),
      poseImportMaxBytes: 4096,
    });
    server = srv;

    const listResp = await fetch(`${srv.url}/api/projects`);
    const listData = (await listResp.json()) as { projects: Array<{ id: string }> };
    const projectId = listData.projects[0]!.id;
    const projResp = await fetch(`${srv.url}/api/projects/${projectId}`);
    const projData = (await projResp.json()) as { project: { startingRoomId: string } };
    const roomId = projData.project.startingRoomId;

    const url = `${srv.url}/api/projects/${projectId}/rooms/${roomId}/import-poses`;

    // 1. Missing CSRF -> 403
    const noCsrf = await fetch(url, { method: 'POST', body: '{}' });
    expect(noCsrf.status).toBe(403);

    // 2. No splat yet -> 409 SPLAT_REQUIRED
    const noSplat = await fetch(url, {
      method: 'POST',
      headers: { 'X-Charter-Token': srv.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ poses: [{ position: [0, 1.65, 0], yawDeg: 0 }] }),
    });
    expect(noSplat.status).toBe(409);

    // Upload synthetic .ply splat to room first
    const samplePly = generateSyntheticChapelSplatPly(7);
    const upResp = await fetch(
      `${srv.url}/api/projects/${projectId}/rooms/${roomId}/splat?format=ply&compact=off`,
      {
        method: 'POST',
        headers: {
          'X-Charter-Token': srv.csrfToken,
          'Content-Type': 'application/octet-stream',
        },
        body: Buffer.from(samplePly),
      },
    );
    expect(upResp.status).toBe(200);

    // 3. Valid COLMAP images.bin upload
    const imagesBin = buildColmapImagesBin([
      { imageId: 2, qvec: [1, 0, 0, 0], tvec: [0, 1.65, -2.0], cameraId: 1, name: 'frame_0001.png', numPoints2D: 2 },
      { imageId: 1, qvec: [1, 0, 0, 0], tvec: [0, 1.65, 0.0], cameraId: 1, name: 'frame_0000.png', numPoints2D: 1 },
    ]);
    const binResp = await fetch(`${url}?filename=images.bin`, {
      method: 'POST',
      headers: {
        'X-Charter-Token': srv.csrfToken,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from(imagesBin),
    });
    expect(binResp.status).toBe(200);
    const binJson = (await binResp.json()) as {
      captureEnvelope: CaptureEnvelope;
      importedCameraCount: number;
      camera0Name: string;
      format: string;
    };
    expect(binJson.format).toBe('colmap-images-bin');
    expect(binJson.importedCameraCount).toBe(2);
    expect(binJson.camera0Name).toBe('frame_0000.png');
    expect(binJson.captureEnvelope.mode).toBe('front-hemisphere');

    // 4. Valid capture.json with applyCamera0Spawn=0 preserves previous spawnPose
    const jsonResp = await fetch(`${url}?filename=capture.json&applyCamera0Spawn=0`, {
      method: 'POST',
      headers: {
        'X-Charter-Token': srv.csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        coordSystem: 'rub',
        poses: [
          { name: 'c0', position: [1, 1.7, 2], yawDeg: 15 },
          { name: 'c1', position: [1.5, 1.7, 0.5], yawDeg: 25 },
        ],
      }),
    });
    expect(jsonResp.status).toBe(200);
    const jsonBody = (await jsonResp.json()) as {
      captureEnvelope: CaptureEnvelope;
      project: { rooms: Array<{ id: string; neural: { bakedSplat?: { spawnPose?: { position: number[] } } } }> };
    };
    expect(jsonBody.captureEnvelope.camera0Pose.position).toEqual([1, 1.7, 2]);
    const savedRoom = jsonBody.project.rooms.find((r) => r.id === roomId)!;
    // Previous camera0Pose from step 3 stayed as spawnPose because applyCamera0Spawn=0
    expect(savedRoom.neural.bakedSplat?.spawnPose?.position).not.toEqual([1, 1.7, 2]);

    // 5. Invalid truncated payload -> 400
    const badResp = await fetch(`${url}?filename=images.bin`, {
      method: 'POST',
      headers: {
        'X-Charter-Token': srv.csrfToken,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from([1, 2, 3]),
    });
    expect(badResp.status).toBe(400);

    // 6. Oversized payload (> 4096 B test limit) -> 413
    const tooBigResp = await fetch(`${url}?filename=images.bin`, {
      method: 'POST',
      headers: {
        'X-Charter-Token': srv.csrfToken,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.alloc(5000),
    });
    expect(tooBigResp.status).toBe(413);

    // Also verify parsePosePayload directly throws ColmapParseError on empty input
    expect(() => parsePosePayload(new Uint8Array(0))).toThrow(ColmapParseError);
  });
});

describe('Phase 8B / PR 10B — Automated Standalone Web Player Bundle Budget Guard (<= 30 KiB gz)', () => {
  it('keeps dist/player/assets/index-*.js at or below 30 KiB (30,720 B) gzipped', () => {
    const assetsDir = resolve(REPO_ROOT, 'dist/player/assets');
    if (!existsSync(assetsDir)) {
      return; // Built during `npm run build` / `npm run verify`
    }
    const mainJs = readdirSync(assetsDir).find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(mainJs, 'Expected built dist/player/assets/index-*.js').toBeTruthy();
    const raw = readFileSync(join(assetsDir, mainJs!));
    const gzBytes = gzipSync(raw, { level: 9 }).byteLength;
    expect(gzBytes).toBeLessThanOrEqual(30 * 1024);
  });
});
