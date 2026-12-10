// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/colmap-health.test.ts
// Phase 8C binary COLMAP pose-health gate tests: Scene A collapsed 360° ring,
// Scene B healthy front-hemisphere chapel arc, outward nodal tripod pan,
// outdoor courtyard with extreme sky/tree outliers, focal sanity, and CLI inspect colmap.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COLLAPSE_RATIO_THRESHOLD,
  PARALLAX_MIN_RATIO,
  analyzeColmapPoseHealth,
  inspectColmapDir,
} from '../src/server/colmap-health.js';
import { runCli } from '../src/server/cli.js';

function rotMatToQuatWxyz(r: readonly [number, number, number, number, number, number, number, number, number]): [number, number, number, number] {
  const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = r;
  const trace = r00 + r11 + r22;
  let qw: number, qx: number, qy: number, qz: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2;
    qw = 0.25 * s;
    qx = (r21 - r12) / s;
    qy = (r02 - r20) / s;
    qz = (r10 - r01) / s;
  } else if (r00 > r11 && r00 > r22) {
    const s = Math.sqrt(1.0 + r00 - r11 - r22) * 2;
    qw = (r21 - r12) / s;
    qx = 0.25 * s;
    qy = (r01 + r10) / s;
    qz = (r02 + r20) / s;
  } else if (r11 > r22) {
    const s = Math.sqrt(1.0 + r11 - r00 - r22) * 2;
    qw = (r02 - r20) / s;
    qx = (r01 + r10) / s;
    qy = 0.25 * s;
    qz = (r12 + r21) / s;
  } else {
    const s = Math.sqrt(1.0 + r22 - r00 - r11) * 2;
    qw = (r10 - r01) / s;
    qx = (r02 + r20) / s;
    qy = (r12 + r21) / s;
    qz = 0.25 * s;
  }
  const n = Math.hypot(qw, qx, qy, qz) || 1;
  return [qw / n, qx / n, qy / n, qz / n];
}

/** Builds COLMAP world-to-camera (qvec, tvec) for a camera at `camPosRdf` looking along unit `fwdRdf` (RDF: Y-down). */
function makeColmapW2cLook(
  camPosRdf: readonly [number, number, number],
  fwdRdfRaw: readonly [number, number, number],
): { qvec: [number, number, number, number]; tvec: [number, number, number] } {
  const fLen = Math.hypot(fwdRdfRaw[0], fwdRdfRaw[1], fwdRdfRaw[2]) || 1;
  const fz: [number, number, number] = [fwdRdfRaw[0] / fLen, fwdRdfRaw[1] / fLen, fwdRdfRaw[2] / fLen];
  // RDF world down = (0, 1, 0); camera X_right = cross(down, fwd) = (fz[2], 0, -fz[0])?
  // Check: in RDF (X=right, Y=down, Z=fwd), X x Y = Z -> Y x Z = X!
  const down: [number, number, number] = [0, 1, 0];
  let rx = down[1] * fz[2] - down[2] * fz[1];
  let ry = down[2] * fz[0] - down[0] * fz[2];
  let rz = down[0] * fz[1] - down[1] * fz[0];
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-6) {
    rx = 1; ry = 0; rz = 0;
  } else {
    rx /= rLen; ry /= rLen; rz /= rLen;
  }
  // Y_down_cam = Z_fwd x X_right
  const ux = fz[1] * rz - fz[2] * ry;
  const uy = fz[2] * rx - fz[0] * rz;
  const uz = fz[0] * ry - fz[1] * rx;

  // R_w2c rows are [X_right; Y_down_cam; Z_fwd]
  const R: [number, number, number, number, number, number, number, number, number] = [
    rx, ry, rz,
    ux, uy, uz,
    fz[0], fz[1], fz[2],
  ];
  const qvec = rotMatToQuatWxyz(R);
  const [cx, cy, cz] = camPosRdf;
  const tvec: [number, number, number] = [
    -(R[0] * cx + R[1] * cy + R[2] * cz),
    -(R[3] * cx + R[4] * cy + R[5] * cz),
    -(R[6] * cx + R[7] * cy + R[8] * cz),
  ];
  return { qvec, tvec };
}

function writeBinaryColmapModel(
  sparseDir: string,
  model: {
    cameras: Array<{ id: number; width: number; height: number; fx: number; fy?: number }>;
    images: Array<{
      imageId: number;
      name: string;
      cameraId: number;
      posRdf: [number, number, number];
      fwdRdf: [number, number, number];
    }>;
    points3D: Array<[number, number, number]>;
  },
): void {
  mkdirSync(sparseDir, { recursive: true });

  // cameras.bin (PINHOLE modelId=1 -> 4 params: fx, fy, cx, cy)
  const camBuf = new Uint8Array(8 + model.cameras.length * (24 + 32));
  const camView = new DataView(camBuf.buffer);
  camView.setBigUint64(0, BigInt(model.cameras.length), true);
  let off = 8;
  for (const c of model.cameras) {
    camView.setUint32(off, c.id, true);
    camView.setInt32(off + 4, 1, true); // PINHOLE
    camView.setBigUint64(off + 8, BigInt(c.width), true);
    camView.setBigUint64(off + 16, BigInt(c.height), true);
    camView.setFloat64(off + 24, c.fx, true);
    camView.setFloat64(off + 32, c.fy ?? c.fx, true);
    camView.setFloat64(off + 40, c.width * 0.5, true);
    camView.setFloat64(off + 48, c.height * 0.5, true);
    off += 56;
  }
  writeFileSync(join(sparseDir, 'cameras.bin'), camBuf);

  // images.bin (num_points2D = 0, matching MapAnything exports)
  const enc = new TextEncoder();
  const encNames = model.images.map((im) => enc.encode(im.name));
  let imgSize = 8;
  for (const nb of encNames) imgSize += 64 + nb.byteLength + 1 + 8;
  const imgBuf = new Uint8Array(imgSize);
  const imgView = new DataView(imgBuf.buffer);
  imgView.setBigUint64(0, BigInt(model.images.length), true);
  off = 8;
  for (let i = 0; i < model.images.length; i++) {
    const im = model.images[i]!;
    const { qvec, tvec } = makeColmapW2cLook(im.posRdf, im.fwdRdf);
    imgView.setUint32(off, im.imageId, true);
    off += 4;
    for (let k = 0; k < 4; k++) {
      imgView.setFloat64(off, qvec[k]!, true);
      off += 8;
    }
    for (let k = 0; k < 3; k++) {
      imgView.setFloat64(off, tvec[k]!, true);
      off += 8;
    }
    imgView.setUint32(off, im.cameraId, true);
    off += 4;
    imgBuf.set(encNames[i]!, off);
    off += encNames[i]!.byteLength;
    imgBuf[off++] = 0;
    imgView.setBigUint64(off, 0n, true);
    off += 8;
  }
  writeFileSync(join(sparseDir, 'images.bin'), imgBuf);

  // points3D.bin (track_length = 0)
  const ptBuf = new Uint8Array(8 + model.points3D.length * 51);
  const ptView = new DataView(ptBuf.buffer);
  ptView.setBigUint64(0, BigInt(model.points3D.length), true);
  off = 8;
  for (let i = 0; i < model.points3D.length; i++) {
    const [x, y, z] = model.points3D[i]!;
    ptView.setBigUint64(off, BigInt(i + 1), true);
    ptView.setFloat64(off + 8, x, true);
    ptView.setFloat64(off + 16, y, true);
    ptView.setFloat64(off + 24, z, true);
    ptBuf[off + 32] = 150;
    ptBuf[off + 33] = 145;
    ptBuf[off + 34] = 140;
    ptView.setFloat64(off + 35, 0.25, true);
    ptView.setBigUint64(off + 43, 0n, true);
    off += 51;
  }
  writeFileSync(join(sparseDir, 'points3D.bin'), ptBuf);
}

describe('Phase 8C — Pure-TS COLMAP Pose-Health Gate (inspect colmap)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('flags Scene A collapsed 360° ring with OPPOSITE_VIEW_COLLAPSE (ratio ~0.23 < 0.55)', () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-scene-a-'));
    tempDirs.push(root);
    const sparse = join(root, 'sparse', '0');

    // Core room points centered around (0, 0, 0) in RDF
    const points3D: Array<[number, number, number]> = [];
    for (let x = -2; x <= 2; x += 0.5) {
      for (let z = -2; z <= 2; z += 0.5) {
        points3D.push([x, 0.0, z]);
      }
    }

    // Collapsed 360° ring: opposing cameras sit close together (~0.5 m span) offset ~1.1 m from p_core
    // looking inward at opposing angles (f_i · f_j = -0.61 < -0.5, inwardCos = 0.63 > 0.35 -> ratio = 0.227 ~ 0.23!)
    const images = [
      { imageId: 1, name: 'frame_0000.png', cameraId: 1, posRdf: [-0.25, 0, -1.07] as [number, number, number], fwdRdf: [0.898, 0, 0.44] as [number, number, number] },
      { imageId: 2, name: 'frame_0001.png', cameraId: 1, posRdf: [0.25, 0, -1.07] as [number, number, number], fwdRdf: [-0.898, 0, 0.44] as [number, number, number] },
      { imageId: 3, name: 'frame_0002.png', cameraId: 1, posRdf: [-0.2, 0, -1.08] as [number, number, number], fwdRdf: [0.88, 0, 0.475] as [number, number, number] },
      { imageId: 4, name: 'frame_0003.png', cameraId: 1, posRdf: [0.2, 0, -1.08] as [number, number, number], fwdRdf: [-0.88, 0, 0.475] as [number, number, number] },
    ];

    writeBinaryColmapModel(sparse, {
      cameras: [{ id: 1, width: 1280, height: 720, fx: 920 }],
      images,
      points3D,
    });

    const report = inspectColmapDir(root);
    expect(report.status).toBe('fail');
    expect(report.blocking).toBe(true);
    expect(report.findings.some((f) => f.code === 'OPPOSITE_VIEW_COLLAPSE')).toBe(true);
    expect(report.metrics.opposingInwardPairCount).toBeGreaterThan(0);
    expect(report.metrics.collapseRatio).not.toBeNull();
    expect(report.metrics.collapseRatio!).toBeLessThan(COLLAPSE_RATIO_THRESHOLD);
    expect(report.metrics.collapseRatio!).toBeCloseTo(0.23, 1);
  });

  it('passes Scene B healthy front-hemisphere chapel arc (OK, front-hemisphere, camera0 sorted)', () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-scene-b-'));
    tempDirs.push(root);
    const sparse = join(root, 'sparse', '0');

    // Chapel nave floor + arches ahead in +Z_rdf (3.8 m to 8.8 m)
    const points3D: Array<[number, number, number]> = [];
    for (let z = 3.8; z <= 8.8; z += 0.5) {
      for (let x = -3.0; x <= 3.0; x += 0.6) {
        points3D.push([x, 1.65, z]);
      }
    }

    // 12 forward-walking views with gentle ±14° yaw sweep written in scrambled unordered_map order
    const images: Array<{
      imageId: number;
      name: string;
      cameraId: number;
      posRdf: [number, number, number];
      fwdRdf: [number, number, number];
    }> = [];
    for (let i = 11; i >= 0; i--) {
      const t = i / 11;
      const yaw = Math.sin(t * Math.PI * 2) * ((14 * Math.PI) / 180);
      images.push({
        imageId: 100 + i,
        name: `frame_${String(i).padStart(4, '0')}.png`,
        cameraId: 1,
        posRdf: [Math.sin(t * Math.PI) * 0.35, -1.65, t * 2.4],
        fwdRdf: [Math.sin(yaw), 0, Math.cos(yaw)],
      });
    }

    writeBinaryColmapModel(sparse, {
      cameras: [{ id: 1, width: 1280, height: 720, fx: 920 }],
      images,
      points3D,
    });

    const report = inspectColmapDir(root);
    expect(report.status).toBe('ok');
    expect(report.blocking).toBe(false);
    expect(report.findings).toHaveLength(0);
    expect(report.mode).toBe('front-hemisphere');
    expect(report.camera0Name).toBe('frame_0000.png');
    expect(report.captureEnvelope.lockYawToEnvelope).toBe(true);
    expect(report.metrics.opposingInwardPairCount).toBe(0);
    expect(report.metrics.parallaxRatio!).toBeGreaterThan(PARALLAX_MIN_RATIO);
  });

  it('produces ZERO OPPOSITE_VIEW_COLLAPSE false positives on healthy outward nodal 360° tripod pans', () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-nodal-'));
    tempDirs.push(root);

    const points3D: Array<[number, number, number]> = [];
    // Room perimeter walls at radius 4 m surrounding origin
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      for (const y of [-1.0, 0.0, 1.0]) {
        points3D.push([Math.cos(a) * 4.0, y, Math.sin(a) * 4.0]);
      }
    }

    // 12 outward-facing tripod views at arm's length (r = 0.25 m -> parallax OK, looking OUTWARD)
    const armImages = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return {
        imageId: i + 1,
        name: `pan_${String(i).padStart(3, '0')}.png`,
        cameraId: 1,
        posRdf: [Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25] as [number, number, number],
        fwdRdf: [Math.cos(a), 0, Math.sin(a)] as [number, number, number],
      };
    });
    const armDir = join(root, 'arm-pan');
    writeBinaryColmapModel(armDir, {
      cameras: [{ id: 1, width: 1280, height: 720, fx: 900 }],
      images: armImages,
      points3D,
    });
    const armReport = inspectColmapDir(armDir);
    expect(armReport.status).toBe('ok');
    expect(armReport.blocking).toBe(false);
    expect(armReport.mode).toBe('360-room');
    expect(armReport.metrics.opposingInwardPairCount).toBe(0);
    expect(armReport.findings.some((f) => f.code === 'OPPOSITE_VIEW_COLLAPSE')).toBe(false);

    // Pure-rotation nodal tripod (r = 0.01 m): flags advisory LOW_PARALLAX_BASELINE warn ONLY, never collapse!
    const nodalImages = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return {
        imageId: i + 1,
        name: `nodal_${String(i).padStart(3, '0')}.png`,
        cameraId: 1,
        posRdf: [Math.cos(a) * 0.01, 0, Math.sin(a) * 0.01] as [number, number, number],
        fwdRdf: [Math.cos(a), 0, Math.sin(a)] as [number, number, number],
      };
    });
    const nodalDir = join(root, 'nodal-pan');
    writeBinaryColmapModel(nodalDir, {
      cameras: [{ id: 1, width: 1280, height: 720, fx: 900 }],
      images: nodalImages,
      points3D,
    });
    const nodalReport = inspectColmapDir(nodalDir);
    expect(nodalReport.status).toBe('warn');
    expect(nodalReport.blocking).toBe(false);
    expect(nodalReport.findings.some((f) => f.code === 'LOW_PARALLAX_BASELINE')).toBe(true);
    expect(nodalReport.findings.some((f) => f.code === 'OPPOSITE_VIEW_COLLAPSE')).toBe(false);
  });

  it('produces ZERO false positives on outdoor courtyards with extreme sky/tree outliers', () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-courtyard-'));
    tempDirs.push(root);
    const sparse = join(root, 'sparse', '0');

    // 100 courtyard stone points in [-3, 3] + 18 extreme sky/tree outliers at +400..+800 m!
    const points3D: Array<[number, number, number]> = [];
    for (let x = -3; x <= 3; x += 0.67) {
      for (let z = -3; z <= 3; z += 0.67) {
        points3D.push([x, 0.5, z]);
      }
    }
    for (let k = 0; k < 18; k++) {
      points3D.push([450 + k * 20, -300 - k * 15, 600 + k * 25]);
    }

    // 12 cameras orbiting the courtyard at radius 4.5 m looking INWARD toward center
    const images = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return {
        imageId: i + 1,
        name: `court_${String(i).padStart(3, '0')}.png`,
        cameraId: 1,
        posRdf: [Math.cos(a) * 4.5, -1.65, Math.sin(a) * 4.5] as [number, number, number],
        fwdRdf: [-Math.cos(a), 0.15, -Math.sin(a)] as [number, number, number],
      };
    });

    writeBinaryColmapModel(sparse, {
      cameras: [{ id: 1, width: 1280, height: 720, fx: 920 }],
      images,
      points3D,
    });

    const report = inspectColmapDir(root);
    expect(report.status).toBe('ok');
    expect(report.blocking).toBe(false);
    expect(report.mode).toBe('360-room');
    expect(report.metrics.opposingInwardPairCount).toBeGreaterThan(0);
    expect(report.metrics.collapseRatio!).toBeGreaterThan(0.85);
    expect(report.findings).toHaveLength(0);
  });

  it('flags unstable focal IQR (>15%) and extreme horizontal FOV outside [20°, 125°]', () => {
    const basePoints = Array.from({ length: 20 }, (_, i) => ({
      point3DId: i + 1,
      positionRdf: [(i % 5) - 2, 0, 4 + Math.floor(i / 5)] as [number, number, number],
      rgb: [120, 120, 120] as [number, number, number],
      error: 0.2,
      trackLength: 0,
    }));
    const cameras = [
      { cameraId: 1, modelId: 1, modelName: 'PINHOLE', width: 1280, height: 720, fx: 600, fy: 600, cx: 640, cy: 360, params: [600, 600, 640, 360] },
      { cameraId: 2, modelId: 1, modelName: 'PINHOLE', width: 1280, height: 720, fx: 4500, fy: 4500, cx: 640, cy: 360, params: [4500, 4500, 640, 360] }, // ~16 deg telephoto
    ];
    const images = [
      { imageId: 1, name: 'a.png', cameraId: 1, qvec: [1, 0, 0, 0] as [number, number, number, number], tvec: [0, 0, 0] as [number, number, number], positionRdf: [0, 0, 0] as [number, number, number], forwardRdf: [0, 0, 1] as [number, number, number] },
      { imageId: 2, name: 'b.png', cameraId: 1, qvec: [1, 0, 0, 0] as [number, number, number, number], tvec: [-0.5, 0, 0] as [number, number, number], positionRdf: [0.5, 0, 0] as [number, number, number], forwardRdf: [0, 0, 1] as [number, number, number] },
      { imageId: 3, name: 'c.png', cameraId: 2, qvec: [1, 0, 0, 0] as [number, number, number, number], tvec: [-1.0, 0, 0] as [number, number, number], positionRdf: [1.0, 0, 0] as [number, number, number], forwardRdf: [0, 0, 1] as [number, number, number] },
      { imageId: 4, name: 'd.png', cameraId: 2, qvec: [1, 0, 0, 0] as [number, number, number, number], tvec: [-1.5, 0, 0] as [number, number, number], positionRdf: [1.5, 0, 0] as [number, number, number], forwardRdf: [0, 0, 1] as [number, number, number] },
    ];
    const report = analyzeColmapPoseHealth({ cameras, images, points3D: basePoints });
    expect(report.status).toBe('warn');
    expect(report.blocking).toBe(false);
    expect(report.findings.some((f) => f.code === 'FOCAL_IQR_UNSTABLE')).toBe(true);
    expect(report.findings.some((f) => f.code === 'FOCAL_FOV_OUT_OF_RANGE')).toBe(true);
  });

  it('executes CLI `inspect colmap <dir> --json` cleanly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cw-8c-cli-inspect-'));
    tempDirs.push(root);
    writeBinaryColmapModel(join(root, 'sparse', '0'), {
      cameras: [{ id: 1, width: 1280, height: 720, fx: 920 }],
      images: [
        { imageId: 1, name: 'f0.png', cameraId: 1, posRdf: [0, -1.65, 0], fwdRdf: [0, 0, 1] },
        { imageId: 2, name: 'f1.png', cameraId: 1, posRdf: [0.4, -1.65, 1.0], fwdRdf: [0.05, 0, 0.99] },
        { imageId: 3, name: 'f2.png', cameraId: 1, posRdf: [-0.3, -1.65, 2.0], fwdRdf: [-0.05, 0, 0.99] },
      ],
      points3D: Array.from({ length: 24 }, (_, i) => [(i % 6) - 2.5, 1.5, 4 + Math.floor(i / 6)]),
    });

    const logged: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    try {
      await runCli(['inspect', 'colmap', root, '--json']);
    } finally {
      console.log = origLog;
    }

    const parsed = JSON.parse(logged.join('\n')) as { action: string; status: string; mode: string };
    expect(parsed.action).toBe('inspect-colmap');
    expect(parsed.status).toBe('ok');
    expect(parsed.mode).toBe('front-hemisphere');

    // Human-readable output (with findings on a 2-camera txt model + missing points3D)
    const txtDir = join(root, 'txt-sparse');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'cameras.txt'), '1 PINHOLE 1280 720 900 900 640 360\n', 'utf8');
    writeFileSync(
      join(txtDir, 'images.txt'),
      '1 1 0 0 0 0 0 0 99 f0.png\n\n2 1 0 0 0 -1 0 0 99 f1.png\n\n',
      'utf8',
    );
    const txtReport = inspectColmapDir(txtDir);
    expect(txtReport.status).toBe('warn');
    expect(txtReport.findings.some((f) => f.code === 'FEW_CAMERAS')).toBe(true);
    expect(txtReport.findings.some((f) => f.code === 'MISSING_POINTS3D')).toBe(true);
    expect(txtReport.metrics.medianFocalPx).toBe(900); // fallback when cameraId 99 not in cameras

    logged.length = 0;
    const origLog2 = console.log;
    console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    try {
      await runCli(['inspect', 'colmap', txtDir]);
    } finally {
      console.log = origLog2;
    }
    expect(logged.join('\n')).toContain('COLMAP Pose-Health: WARN');
    expect(logged.join('\n')).toContain('FEW_CAMERAS');

    // Error branches: missing dir, missing images, empty images
    expect(() => inspectColmapDir(join(root, 'does-not-exist'))).toThrow(/not found/i);
    const emptyDir = join(root, 'empty-dir');
    mkdirSync(emptyDir, { recursive: true });
    expect(() => inspectColmapDir(emptyDir)).toThrow(/images\.bin or images\.txt/i);
    expect(() =>
      analyzeColmapPoseHealth({ cameras: [], images: [], points3D: [] }),
    ).toThrow(/zero registered images/i);
  });
});
