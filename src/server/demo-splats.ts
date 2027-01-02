// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/demo-splats.ts
// Isolated MIT procedural 3DGS (~20k-25k thin-surfel architectural micro-splats -> .spz v3)
// & pure raw-RGB 2D anchor generators for `charter-worlds init --demo` and live GitHub Pages demo.
// NEVER imported by `src/player/` or `src/client/`.

import sharp from 'sharp';
import {
  ANCHOR_HEIGHT,
  ANCHOR_WIDTH,
  type SplatAtmosphere,
  type StarterTownTemplateId,
} from '../shared/schema.js';
import type { DecodedSplatCloud } from '../shared/splat-codec.js';
import { encodeAnchorJpeg, type EncodedAnchorResult } from './anchor-codec.js';
import { encodeBakedSpzV3 } from './splat-baker.js';

const SH_C0 = 0.28209479177387814;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

interface DemoSplatBuilder {
  push(
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    a?: number,
    jitterAmp?: number,
  ): void;
  rand(): number;
  build(): DecodedSplatCloud;
}

function createDemoSplatBuilder(seed: number, capacityHint = 26_000): DemoSplatBuilder {
  let rng = seed >>> 0 || 1;
  const rand = (): number => {
    rng ^= rng << 13;
    rng ^= rng >>> 17;
    rng ^= rng << 5;
    return (rng >>> 0) / 4294967296;
  };

  let cap = Math.max(1024, capacityHint);
  let positions = new Float32Array(cap * 3);
  let scales = new Float32Array(cap * 3);
  let rotations = new Float32Array(cap * 4);
  let colors = new Uint8Array(cap * 4);
  let count = 0;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const ensureCap = (needed: number) => {
    if (needed <= cap) return;
    while (cap < needed) cap *= 2;
    const nextPos = new Float32Array(cap * 3);
    const nextScales = new Float32Array(cap * 3);
    const nextRots = new Float32Array(cap * 4);
    const nextColors = new Uint8Array(cap * 4);
    nextPos.set(positions.subarray(0, count * 3));
    nextScales.set(scales.subarray(0, count * 3));
    nextRots.set(rotations.subarray(0, count * 4));
    nextColors.set(colors.subarray(0, count * 4));
    positions = nextPos;
    scales = nextScales;
    rotations = nextRots;
    colors = nextColors;
  };

  return {
    rand,
    push(x, y, z, sx, sy, sz, r, g, b, a = 0.96, jitterAmp = 0.028) {
      ensureCap(count + 1);
      const j = (rand() - 0.5) * jitterAmp;
      const p = count * 3;
      const c = count * 4;
      positions[p] = x;
      positions[p + 1] = y;
      positions[p + 2] = z;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;

      scales[p] = Math.max(0.004, sx);
      scales[p + 1] = Math.max(0.004, sy);
      scales[p + 2] = Math.max(0.004, sz);

      rotations[c] = 1;
      rotations[c + 1] = 0;
      rotations[c + 2] = 0;
      rotations[c + 3] = 0;

      colors[c] = clampByte(clamp01(r + j) * 255);
      colors[c + 1] = clampByte(clamp01(g + j * 0.95) * 255);
      colors[c + 2] = clampByte(clamp01(b + j * 0.9) * 255);
      colors[c + 3] = clampByte(clamp01(a) * 255);
      count++;
    },
    build(): DecodedSplatCloud {
      return {
        format: 'spz',
        count,
        originalCount: count,
        antialiased: false,
        positions: count === cap ? positions : positions.subarray(0, count * 3),
        scales: count === cap ? scales : scales.subarray(0, count * 3),
        rotations: count === cap ? rotations : rotations.subarray(0, count * 4),
        colors: count === cap ? colors : colors.subarray(0, count * 4),
        boundsMin: [
          Number.isFinite(minX) ? minX : 0,
          Number.isFinite(minY) ? minY : 0,
          Number.isFinite(minZ) ? minZ : 0,
        ],
        boundsMax: [
          Number.isFinite(maxX) ? maxX : 0,
          Number.isFinite(maxY) ? maxY : 0,
          Number.isFinite(maxZ) ? maxZ : 0,
        ],
      };
    },
  };
}

/** Deterministic integer spatial hash in [-1, 1] for crisp ashlar block variation without PRNG drift. */
function blockHash(a: number, b: number): number {
  const h = Math.imul(a * 374761393 + b * 668265263, 1274126177);
  return (((h ^ (h >>> 13)) & 255) / 127.5) - 1.0;
}

function ashlarShade(u: number, v: number, cellU: number, cellV: number): {
  mortar: number;
  stoneVar: number;
} {
  const row = Math.floor(v / cellV);
  const shiftedU = u + (row & 1) * (cellU * 0.5);
  const col = Math.floor(shiftedU / cellU);
  const fu = ((shiftedU % cellU) + cellU) % cellU;
  const fv = ((v % cellV) + cellV) % cellV;
  const nearSeamU = fu < 0.045 || fu > cellU - 0.045;
  const nearSeamV = fv < 0.04 || fv > cellV - 0.04;
  return {
    mortar: nearSeamU || nearSeamV ? -0.075 : 0,
    stoneVar: blockHash(col, row) * 0.032,
  };
}

function encodeCloudToRubPly(cloud: DecodedSplatCloud, comment: string): Uint8Array {
  const count = cloud.count;
  const headerStr = [
    'ply',
    'format binary_little_endian 1.0',
    `comment ${comment}`,
    `element vertex ${count}`,
    'property float x',
    'property float y',
    'property float z',
    'property float f_dc_0',
    'property float f_dc_1',
    'property float f_dc_2',
    'property float opacity',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'end_header',
    '',
  ].join('\n');

  const headerBytes = new TextEncoder().encode(headerStr);
  const stride = 14 * 4;
  const out = new Uint8Array(headerBytes.byteLength + count * stride);
  out.set(headerBytes, 0);
  const view = new DataView(out.buffer, headerBytes.byteLength);

  for (let i = 0; i < count; i++) {
    const o = i * stride;
    view.setFloat32(o + 0, cloud.positions[i * 3]!, true);
    view.setFloat32(o + 4, cloud.positions[i * 3 + 1]!, true);
    view.setFloat32(o + 8, cloud.positions[i * 3 + 2]!, true);
    view.setFloat32(o + 12, (cloud.colors[i * 4]! / 255 - 0.5) / SH_C0, true);
    view.setFloat32(o + 16, (cloud.colors[i * 4 + 1]! / 255 - 0.5) / SH_C0, true);
    view.setFloat32(o + 20, (cloud.colors[i * 4 + 2]! / 255 - 0.5) / SH_C0, true);
    const a = Math.max(0.01, Math.min(0.995, cloud.colors[i * 4 + 3]! / 255));
    view.setFloat32(o + 24, Math.log(a / (1 - a)), true);
    view.setFloat32(o + 28, Math.log(Math.max(0.002, cloud.scales[i * 3]!)), true);
    view.setFloat32(o + 32, Math.log(Math.max(0.002, cloud.scales[i * 3 + 1]!)), true);
    view.setFloat32(o + 36, Math.log(Math.max(0.002, cloud.scales[i * 3 + 2]!)), true);
    view.setFloat32(o + 40, cloud.rotations[i * 4]!, true);
    view.setFloat32(o + 44, cloud.rotations[i * 4 + 1]!, true);
    view.setFloat32(o + 48, cloud.rotations[i * 4 + 2]!, true);
    view.setFloat32(o + 52, cloud.rotations[i * 4 + 3]!, true);
  }

  return out;
}

/**
 * Deterministic MIT procedural thin-surfel 3DGS Cloister Courtyard (~22k micro-splats):
 * 3-6 cm tangential surfels, 1-1.6 cm normal thickness, running-bond flagstone mortar joints,
 * arcaded limestone cloister walls, pointed Gothic chapel archway with iron-banded oak doors,
 * amber rose oculus, octagonal lantern pedestal, mossy stone well with shingled canopy,
 * sculpted cypress silhouettes, and crisp starry moonlit sky (zero lens-obscuring fog blobs).
 */
export function buildDemoCourtyardCloud(seed = 2026): DecodedSplatCloud {
  const b = createDemoSplatBuilder(seed, 24_000);
  const { push, rand } = b;

  const lanternX = 1.45;
  const lanternZ = -1.2;
  const wellX = -2.35;
  const wellZ = -0.65;

  // 1. Flagstone Courtyard Floor & Running-Bond Central Path (~8,281 thin surfels)
  for (let gx = -45; gx <= 45; gx++) {
    for (let gz = -45; gz <= 45; gz++) {
      const x = gx * 0.105 + (rand() - 0.5) * 0.008;
      const z = gz * 0.105 + (rand() - 0.5) * 0.008;
      const absX = Math.abs(x);
      const onPath = absX < 1.18;
      const onCurb = absX >= 1.18 && absX < 1.32;
      const dLantern = Math.hypot(x - lanternX, z - lanternZ);
      const warmLantern = 0.34 / (1 + dLantern * dLantern * 0.55);
      const dArch = Math.hypot(x, z + 4.8);
      const archWarm = 0.2 / (1 + dArch * dArch * 0.85);
      const warm = warmLantern + archWarm;
      const { mortar, stoneVar } = ashlarShade(x + 6, z + 6, onPath ? 0.62 : 0.44, onPath ? 0.52 : 0.36);

      if (onCurb) {
        push(
          x,
          0.03,
          z,
          0.05,
          0.02,
          0.05,
          0.32 + stoneVar + warm * 0.95,
          0.35 + stoneVar + warm * 0.66,
          0.42 + stoneVar + warm * 0.18,
          0.98,
        );
      } else if (onPath) {
        push(
          x,
          0.0,
          z,
          0.05,
          0.011,
          0.05,
          0.26 + mortar + stoneVar + warm * 1.12,
          0.29 + mortar + stoneVar + warm * 0.76,
          0.36 + mortar + stoneVar + warm * 0.2,
          0.98,
        );
      } else {
        const mossPatch = Math.max(0, blockHash(Math.floor(x * 1.4), Math.floor(z * 1.4))) * 0.075;
        push(
          x,
          -0.01,
          z,
          0.052,
          0.012,
          0.052,
          0.14 + mortar * 0.7 + stoneVar - mossPatch * 0.35 + warm * 0.88,
          0.2 + mortar * 0.7 + stoneVar + mossPatch + warm * 0.62,
          0.22 + mortar * 0.7 + stoneVar + warm * 0.15,
          0.97,
        );
      }
    }
  }

  // 2. Left & Right Arcaded Limestone Cloister Walls + Pilasters + Stone Benches (~5,200 surfels)
  for (const side of [-1, 1]) {
    const wx = side * 4.85;
    for (let iz = -42; iz <= 42; iz++) {
      const z = iz * 0.112;
      for (let iy = 0; iy <= 29; iy++) {
        const y = iy * 0.116 + 0.08;
        const bayLocal = (((z + 4.8) % 2.4) + 2.4) % 2.4 - 1.2;
        const archHalf = y < 2.05 ? 0.56 : Math.max(0, 0.56 * (1 - (y - 2.05) / 0.68));
        const inOpening = y > 1.15 && y < 2.72 && Math.abs(bayLocal) < archHalf;
        if (inOpening) {
          // Dark shadowed cloister walkway behind the arcade arch
          if ((iz & 1) === 0 && (iy & 1) === 0) {
            push(side * 5.25, y, z, 0.018, 0.088, 0.088, 0.055, 0.07, 0.105, 0.95);
          }
          continue;
        }
        const { mortar, stoneVar } = ashlarShade(z + 6, y, 0.58, 0.28);
        const moonRim = y > 3.1 ? 0.11 : 0;
        const dLantern = Math.hypot(wx - lanternX, z - lanternZ);
        const warm = 0.22 / (1 + dLantern * dLantern * 0.35);
        const base = 0.21 + (y / 3.8) * 0.09 + moonRim + mortar + stoneVar;
        push(
          wx,
          y,
          z,
          0.014,
          0.05,
          0.052,
          base * 0.9 + warm * 1.05,
          base * 0.97 + warm * 0.72,
          base * 1.18 + warm * 0.16,
          0.97,
        );
      }
    }
    // Carved stone coping capping colonnade
    for (let iz = -38; iz <= 38; iz++) {
      const z = iz * 0.124;
      push(side * 4.76, 3.52, z, 0.09, 0.036, 0.06, 0.35, 0.39, 0.48, 0.98);
    }
    // Projecting square cloister pilasters
    for (const pz of [-3.6, -1.2, 1.2, 3.6]) {
      for (let iy = 0; iy < 24; iy++) {
        const y = 0.12 + iy * 0.14;
        const cap = iy === 0 || iy === 23 ? 0.08 : 0.055;
        push(side * 4.62, y, pz, cap, 0.062, cap, 0.31, 0.35, 0.44, 0.98);
      }
    }
    // Carved stone benches flanking the courtyard
    for (let iz = -8; iz <= 8; iz++) {
      const bz = 0.55 + iz * 0.115;
      push(side * 3.55, 0.48, bz, 0.12, 0.028, 0.055, 0.31, 0.34, 0.41, 0.98);
      if (Math.abs(iz) === 7) {
        for (let leg = 0; leg < 4; leg++) {
          push(side * 3.55, 0.1 + leg * 0.1, bz, 0.1, 0.048, 0.05, 0.24, 0.27, 0.33, 0.98);
        }
      }
    }
  }

  // 3. North Gothic Chapel Facade, Pointed Stone Archway, Iron-Banded Oak Doors & Rose Oculus (~4,900 surfels)
  for (let ix = -41; ix <= 41; ix++) {
    const x = ix * 0.116;
    const gableCap = 5.05 - Math.abs(x) * 0.46;
    for (let iy = 0; iy <= 42; iy++) {
      const y = iy * 0.118 + 0.08;
      if (y > gableCap) break;

      const archHalfW = y < 1.95 ? 1.06 : Math.max(0, 1.06 * (1 - (y - 1.95) / 1.42));
      if (Math.abs(x) < archHalfW && y < 3.35) {
        // Recessed weathered double oak doors with vertical plank grooves & wrought-iron hinge bands
        const seamGlow = Math.abs(x) < 0.07 ? 0.55 : 0.12 / (1 + x * x * 5.0);
        const plankSeam = Math.abs((((x + 2) % 0.22) + 0.22) % 0.22 - 0.11) > 0.095 ? -0.05 : 0;
        const isIronBand =
          Math.abs(y - 0.72) < 0.065 || Math.abs(y - 1.65) < 0.065 || Math.abs(y - 2.48) < 0.065;
        const isCenterLock = Math.abs(x) < 0.14 && Math.abs(y - 1.38) < 0.11;
        if (isIronBand || isCenterLock) {
          push(x, y, -4.96, 0.055, 0.032, 0.016, 0.14, 0.15, 0.18, 0.99);
        } else {
          push(
            x,
            y,
            -5.0,
            0.056,
            0.056,
            0.014,
            0.25 + plankSeam + seamGlow * 1.2,
            0.16 + plankSeam * 0.8 + seamGlow * 0.72,
            0.1 + plankSeam * 0.6 + seamGlow * 0.18,
            0.99,
          );
        }
        continue;
      }

      // Rose oculus window above doorway (center [0, 3.92])
      const dr = Math.hypot(x, y - 3.92);
      if (dr < 0.48) {
        const ang = Math.atan2(y - 3.92, x);
        const spoke = Math.abs(Math.sin(ang * 4)) < 0.12 || Math.abs(dr - 0.25) < 0.035 || dr > 0.42;
        if (spoke) {
          push(x, y, -4.74, 0.038, 0.038, 0.018, 0.17, 0.18, 0.22, 0.99);
        } else {
          const inner = dr < 0.25;
          push(
            x,
            y,
            -4.8,
            0.045,
            0.045,
            0.014,
            inner ? 0.95 : 0.82,
            inner ? 0.68 : 0.42,
            inner ? 0.26 : 0.22,
            0.97,
          );
        }
        continue;
      }

      const { mortar, stoneVar } = ashlarShade(x + 6, y, 0.56, 0.26);
      const dLantern = Math.hypot(x - lanternX, y - 1.45, -4.82 - lanternZ);
      const warmSpill = 0.26 / (1 + dLantern * dLantern * 0.25);
      const gableEdge = gableCap - y < 0.18 ? 0.1 : 0;
      const base = 0.22 + (y / 5.4) * 0.08 + mortar + stoneVar + gableEdge;
      push(
        x,
        y,
        -4.82,
        0.056,
        0.056,
        0.016,
        base * 0.9 + warmSpill * 1.1,
        base * 0.96 + warmSpill * 0.74,
        base * 1.18 + warmSpill * 0.18,
        0.98,
      );
    }
  }

  // Carved pointed-arch voussoir moldings & doorway jambs framing Chapel Archway
  for (let s = 0; s <= 64; s++) {
    const t = s / 64;
    const angle = t * Math.PI;
    const x = Math.cos(angle) * 1.16;
    const y = 1.92 + Math.sin(angle) * 1.42 + Math.pow(Math.sin(angle), 1.55) * 0.24;
    const alt = (s & 1) === 0 ? 0.04 : -0.02;
    push(x, y, -4.68, 0.052, 0.052, 0.042, 0.36 + alt, 0.4 + alt, 0.49 + alt, 0.99);
    push(x * 1.07, y + 0.06, -4.74, 0.045, 0.045, 0.034, 0.29, 0.33, 0.41, 0.98);
  }
  for (const side of [-1, 1]) {
    for (let iy = 0; iy < 22; iy++) {
      const y = 0.09 + iy * 0.09;
      push(side * 1.16, y, -4.68, 0.052, 0.048, 0.048, 0.35, 0.39, 0.47, 0.99);
    }
    // Climbing ivy tendrils along chapel buttresses
    for (let k = 0; k < 140; k++) {
      const t = k / 139;
      const ix = side * (1.38 + t * 2.35 + Math.sin(k * 0.55) * 0.26);
      const iy = 0.28 + t * 3.15 + Math.cos(k * 0.42) * 0.22;
      push(ix, iy, -4.66, 0.044, 0.044, 0.018, 0.09, 0.23, 0.17, 0.96);
    }
  }

  // 4. Detailed Octagonal Lantern Pedestal beside Chapel Archway ([1.45, 1.45, -1.2], ~880 surfels)
  for (let ix = -5; ix <= 5; ix++) {
    for (let iz = -5; iz <= 5; iz++) {
      if (Math.hypot(ix, iz) > 5.4) continue;
      const y = Math.hypot(ix, iz) < 3.4 ? 0.16 : 0.07;
      push(
        lanternX + ix * 0.056,
        y,
        lanternZ + iz * 0.056,
        0.032,
        0.035,
        0.032,
        0.34,
        0.34,
        0.38,
        0.99,
      );
    }
  }
  for (let iy = 0; iy < 20; iy++) {
    const y = 0.22 + iy * 0.052;
    const warm = iy / 19;
    const rad = iy === 0 || iy === 19 ? 0.19 : 0.15;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      push(
        lanternX + Math.cos(ang) * rad,
        y,
        lanternZ + Math.sin(ang) * rad,
        0.028,
        0.028,
        0.028,
        0.31 + warm * 0.34,
        0.29 + warm * 0.22,
        0.31 + warm * 0.06,
        0.99,
      );
    }
  }
  // Wrought-iron lantern frame struts + peaked iron cap
  for (let a = 0; a < 4; a++) {
    const ang = (a / 4) * Math.PI * 2 + Math.PI / 4;
    for (let iy = 0; iy < 10; iy++) {
      push(
        lanternX + Math.cos(ang) * 0.135,
        1.26 + iy * 0.036,
        lanternZ + Math.sin(ang) * 0.135,
        0.014,
        0.022,
        0.014,
        0.13,
        0.13,
        0.15,
        0.99,
      );
    }
  }
  for (let ring = 0; ring < 5; ring++) {
    const r = 0.2 - ring * 0.042;
    const y = 1.62 + ring * 0.038;
    const segs = Math.max(4, 16 - ring * 3);
    for (let a = 0; a < segs; a++) {
      const ang = (a / segs) * Math.PI * 2;
      push(lanternX + Math.cos(ang) * r, y, lanternZ + Math.sin(ang) * r, 0.026, 0.02, 0.026, 0.15, 0.15, 0.18, 0.99);
    }
  }
  // Crisp amber flame core + glass panes + restrained tight lantern glow (NO giant 68 cm blob!)
  for (let a = 0; a < 12; a++) {
    const ang = (a / 12) * Math.PI * 2;
    push(lanternX + Math.cos(ang) * 0.095, 1.43, lanternZ + Math.sin(ang) * 0.095, 0.028, 0.09, 0.028, 0.98, 0.72, 0.28, 0.88);
  }
  push(lanternX, 1.42, lanternZ, 0.042, 0.065, 0.042, 1.0, 0.96, 0.72, 0.99, 0.005);
  push(lanternX, 1.44, lanternZ, 0.15, 0.15, 0.15, 0.98, 0.66, 0.22, 0.22, 0.005);

  // 5. Detailed Mossy Stone Cloister Well ([-2.35, -0.65], ~1,550 surfels)
  for (let ring = 0; ring < 12; ring++) {
    const y = 0.08 + ring * 0.082;
    for (let s = 0; s < 40; s++) {
      const ang = (s / 40) * Math.PI * 2;
      const seam = ((s + (ring & 1) * 2) % 4) === 0 ? -0.055 : 0;
      const mossy = ring < 4 ? 0.085 : 0;
      push(
        wellX + Math.cos(ang) * 0.68,
        y,
        wellZ + Math.sin(ang) * 0.68,
        0.042,
        0.042,
        0.042,
        0.23 + seam - mossy * 0.35,
        0.27 + seam + mossy,
        0.32 + seam,
        0.98,
      );
    }
  }
  // Carved coping rim + reflective dark water disk
  for (let s = 0; s < 44; s++) {
    const ang = (s / 44) * Math.PI * 2;
    push(wellX + Math.cos(ang) * 0.72, 1.05, wellZ + Math.sin(ang) * 0.72, 0.056, 0.026, 0.056, 0.33, 0.36, 0.43, 0.99);
  }
  for (let ix = -5; ix <= 5; ix++) {
    for (let iz = -5; iz <= 5; iz++) {
      if (Math.hypot(ix, iz) > 5.1) continue;
      push(wellX + ix * 0.11, 0.62, wellZ + iz * 0.11, 0.056, 0.01, 0.056, 0.07, 0.14, 0.24, 0.96);
    }
  }
  // Timber posts, crossbar, and pitched shingled well canopy
  for (const side of [-1, 1]) {
    for (let iy = 0; iy < 16; iy++) {
      push(wellX + side * 0.68, 1.1 + iy * 0.078, wellZ, 0.034, 0.044, 0.034, 0.24, 0.16, 0.1, 0.99);
    }
  }
  for (let ix = -11; ix <= 11; ix++) {
    const rx = ix * 0.082;
    const ry = 2.48 - Math.abs(rx) * 0.44;
    for (let iz = -5; iz <= 5; iz++) {
      const rz = iz * 0.095;
      const shingle = (Math.abs(ix) & 1) === 0 ? 0.025 : -0.02;
      push(wellX + rx, ry, wellZ + rz, 0.046, 0.022, 0.05, 0.17 + shingle, 0.19 + shingle, 0.26 + shingle, 0.98);
    }
  }

  // 6. Four Sculpted Moonlit Cypress Silhouettes (~1,680 crisp needle clusters)
  const cypressCoords: ReadonlyArray<[number, number, number]> = [
    [-3.75, -3.55, 5.1],
    [3.8, -3.45, 5.3],
    [-3.85, 1.9, 4.7],
    [3.85, 1.75, 4.8],
  ];
  for (const [cx, cz, height] of cypressCoords) {
    for (let iy = 0; iy < 10; iy++) {
      push(cx, 0.1 + iy * 0.1, cz, 0.052, 0.055, 0.052, 0.17, 0.12, 0.09, 0.98);
    }
    for (let layer = 0; layer < 38; layer++) {
      const t = layer / 37;
      const y = 0.85 + t * (height - 0.85);
      const radius = (1 - t * 0.88) * 0.56;
      const segs = Math.max(3, Math.round(14 - t * 9));
      for (let k = 0; k < segs; k++) {
        const ang = (k / segs) * Math.PI * 2 + layer * 0.65;
        const rim = Math.sin(ang) < -0.15 ? 0.065 : 0;
        const sc = 0.052 * (1 - t * 0.35);
        push(
          cx + Math.cos(ang) * radius * 0.78,
          y,
          cz + Math.sin(ang) * radius * 0.78,
          sc,
          sc * 1.15,
          sc,
          0.07 + rim,
          0.17 + rim * 1.1,
          0.16 + rim * 1.85,
          0.97,
        );
      }
    }
  }

  // 7. South Low Cloister Stone Balustrade Wall behind Spawn (z = 4.65, ~1,150 surfels)
  for (let ix = -40; ix <= 40; ix++) {
    const x = ix * 0.118;
    for (let iy = 0; iy <= 12; iy++) {
      const y = 0.08 + iy * 0.115;
      const isRailGap = y > 0.55 && y < 1.25 && Math.abs((((x + 5) % 0.48) + 0.48) % 0.48 - 0.24) < 0.11;
      if (isRailGap) continue;
      const { mortar, stoneVar } = ashlarShade(x + 6, y, 0.54, 0.26);
      const coping = iy >= 12 ? 0.08 : 0;
      const base = 0.22 + mortar + stoneVar + coping;
      push(x, y, 4.65, 0.056, 0.054, 0.036, base * 0.9, base * 0.97, base * 1.18, 0.97);
    }
  }

  // 8. Crisp Crescent Moon & High Starfield (zero low-altitude lens fog!) (~280 surfels)
  for (let r = 0; r < 24; r++) {
    const a = (r / 24) * Math.PI * 2;
    const rad = r < 8 ? 0.08 : 0.19;
    push(-2.6 + Math.cos(a) * rad, 6.9 + Math.sin(a) * rad, -7.4, 0.085, 0.085, 0.03, 0.94, 0.97, 1.0, 0.98, 0.005);
  }
  push(-2.6, 6.9, -7.5, 0.45, 0.45, 0.08, 0.45, 0.58, 0.85, 0.2, 0.005);
  for (let i = 0; i < 240; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 2.5 + rand() * 9.0;
    const sy = 6.2 + rand() * 3.8;
    const starSz = 0.025 + rand() * 0.025;
    push(Math.cos(ang) * rad, sy, Math.sin(ang) * rad, starSz, starSz, starSz, 0.84, 0.9, 1.0, 0.86, 0.02);
  }

  return b.build();
}

/**
 * Deterministic MIT procedural thin-surfel 3DGS Chapel Nave (~22.5k micro-splats):
 * Checkered stone floor with woven crimson aisle runner, ashlar walls with tall leaded
 * moonlight lancet windows, stained-glass rose window, 5 vaulted limestone rib arches,
 * weathered oak pews, stepped stone altar with open Altar Ledger & 4 brass candelabras,
 * recessed south return archway, and north-west crypt descent alcove.
 */
export function buildDemoNaveCloud(seed = 42): DecodedSplatCloud {
  const b = createDemoSplatBuilder(seed, 24_000);
  const { push, rand } = b;

  // 1. Checkered Flagstone Nave Floor & Crimson Aisle Runner (~5,900 thin surfels)
  for (let gx = -35; gx <= 35; gx++) {
    for (let gz = -44; gz <= 37; gz++) {
      const x = gx * 0.118 + (rand() - 0.5) * 0.008;
      const z = gz * 0.118 + (rand() - 0.5) * 0.008;
      const dAltar = Math.hypot(x, z + 4.2);
      const warmCandle = 0.3 / (1 + dAltar * dAltar * 0.32);
      const onRunner = Math.abs(x) < 0.84 && z > -3.55 && z < 3.95;
      const runnerBorder = onRunner && Math.abs(x) > 0.72;

      if (runnerBorder) {
        push(x, 0.012, z, 0.056, 0.01, 0.056, 0.76 + warmCandle * 0.4, 0.58 + warmCandle * 0.3, 0.22, 0.98);
      } else if (onRunner) {
        push(
          x,
          0.01,
          z,
          0.056,
          0.01,
          0.056,
          0.46 + warmCandle * 0.65,
          0.12 + warmCandle * 0.25,
          0.14 + warmCandle * 0.12,
          0.98,
        );
      } else {
        const checker = ((Math.floor((x + 6) / 0.52) + Math.floor((z + 6) / 0.52)) & 1) === 0;
        const { mortar, stoneVar } = ashlarShade(x + 6, z + 6, 0.52, 0.52);
        const moonPool =
          Math.abs(x) > 1.8 && Math.abs((((z + 6.0) % 2.6) + 2.6) % 2.6 - 1.3) < 0.55 ? 0.09 : 0;
        const base = (checker ? 0.25 : 0.17) + mortar + stoneVar;
        push(
          x,
          0.0,
          z,
          0.056,
          0.012,
          0.056,
          base + warmCandle * 0.95 + moonPool * 0.45,
          base + warmCandle * 0.65 + moonPool * 0.72,
          base * 1.08 + warmCandle * 0.18 + moonPool * 1.15,
          0.98,
        );
      }
    }
  }

  // 2. Left & Right Carved Limestone Walls with Leaded Moonlight Lancet Windows (~5,300 surfels)
  for (const side of [-1, 1]) {
    const wx = side * 4.25;
    for (let iz = -44; iz <= 37; iz++) {
      const z = iz * 0.122;
      for (let iy = 0; iy <= 34; iy++) {
        const y = iy * 0.128 + 0.08;
        const bayPhase = (((z + 6.0) % 2.6) + 2.6) % 2.6 - 1.3;
        const lancetHalf = y < 3.45 ? 0.42 : Math.max(0, 0.42 * (1 - (y - 3.45) / 0.78));
        const inWindow = y > 1.45 && y < 4.22 && Math.abs(bayPhase) < lancetHalf;

        // North-west crypt archway opening on west wall (side === -1, z in [-4.4, -2.9], y < 2.4)
        if (side === -1 && z > -4.35 && z < -2.95 && y < 2.42) {
          const cryptHalf = y < 1.65 ? 0.68 : Math.max(0, 0.68 * (1 - (y - 1.65) / 0.78));
          if (Math.abs(z + 3.65) < cryptHalf) {
            if ((iz & 1) === 0 && (iy & 1) === 0) {
              push(-4.55, y, z, 0.02, 0.09, 0.09, 0.05, 0.07, 0.11, 0.96);
            }
            continue;
          }
        }

        if (inWindow) {
          const mullion = Math.abs(bayPhase) < 0.045 || Math.abs((y % 0.68) - 0.34) < 0.04;
          if (mullion) {
            push(wx, y, z, 0.018, 0.046, 0.046, 0.14, 0.15, 0.19, 0.99);
          } else {
            const glow = 0.46 + (y - 1.45) * 0.08;
            push(wx, y, z, 0.014, 0.055, 0.055, glow * 0.85, glow * 1.06, Math.min(1, glow * 1.42), 0.95);
          }
        } else {
          const { mortar, stoneVar } = ashlarShade(z + 6, y, 0.56, 0.28);
          const dAltar = Math.hypot(wx, z + 4.4);
          const warm = 0.22 / (1 + dAltar * dAltar * 0.22);
          const base = 0.2 + (y / 5.2) * 0.07 + mortar + stoneVar;
          push(
            wx,
            y,
            z,
            0.016,
            0.056,
            0.056,
            base * 0.98 + warm * 1.0,
            base * 0.95 + warm * 0.66,
            base * 1.08 + warm * 0.18,
            0.98,
          );
        }
      }
    }
    // Engaged stone nave piers between lancet bays
    for (const pz of [-4.6, -2.3, 0.0, 2.3, 4.2]) {
      for (let iy = 0; iy < 32; iy++) {
        push(side * 4.02, 0.1 + iy * 0.132, pz, 0.068, 0.064, 0.068, 0.28, 0.28, 0.32, 0.99);
      }
    }
  }

  // 3. North Apse Wall + Intricate Stained-Glass Rose Window (z = -5.55, ~3,100 surfels)
  for (let ix = -35; ix <= 35; ix++) {
    const x = ix * 0.118;
    const vaultCap = 5.45 - Math.abs(x) * 0.28;
    for (let iy = 0; iy <= 44; iy++) {
      const y = iy * 0.122 + 0.08;
      if (y > vaultCap) break;
      const distRose = Math.hypot(x, y - 3.55);
      if (distRose < 1.02) {
        const ang = Math.atan2(y - 3.55, x);
        const leadTracery =
          Math.abs(Math.sin(ang * 6)) < 0.09 ||
          Math.abs(distRose - 0.42) < 0.045 ||
          Math.abs(distRose - 0.76) < 0.045 ||
          distRose > 0.95;
        if (leadTracery) {
          push(x, y, -5.5, 0.038, 0.038, 0.018, 0.13, 0.13, 0.17, 0.99);
        } else if (distRose < 0.42) {
          push(x, y, -5.54, 0.048, 0.048, 0.014, 0.95, 0.66, 0.24, 0.97);
        } else if (distRose < 0.76) {
          const warmPetal = Math.cos(ang * 6) > 0;
          push(
            x,
            y,
            -5.54,
            0.048,
            0.048,
            0.014,
            warmPetal ? 0.84 : 0.34,
            warmPetal ? 0.26 : 0.56,
            warmPetal ? 0.24 : 0.9,
            0.97,
          );
        } else {
          push(x, y, -5.54, 0.048, 0.048, 0.014, 0.42, 0.62, 0.92, 0.96);
        }
      } else {
        const { mortar, stoneVar } = ashlarShade(x + 6, y, 0.56, 0.26);
        const dAltar = Math.hypot(x, y - 1.35);
        const warm = 0.32 / (1 + dAltar * dAltar * 0.35);
        const base = 0.2 + mortar + stoneVar;
        push(
          x,
          y,
          -5.58,
          0.056,
          0.056,
          0.016,
          base + warm * 1.15,
          base * 0.96 + warm * 0.74,
          base * 1.08 + warm * 0.22,
          0.98,
        );
      }
    }
  }

  // 4. South Return Portal Wall behind Spawn (z = 4.5, ~1,900 surfels)
  for (let ix = -35; ix <= 35; ix++) {
    const x = ix * 0.118;
    for (let iy = 0; iy <= 34; iy++) {
      const y = iy * 0.13 + 0.08;
      if (y > 4.65) break;
      const archHalfW = y < 1.9 ? 1.02 : Math.max(0, 1.02 * (1 - (y - 1.9) / 1.25));
      if (Math.abs(x) < archHalfW && y < 3.15) {
        const iron = Math.abs(y - 0.85) < 0.06 || Math.abs(y - 2.05) < 0.06;
        push(x, y, 4.55, 0.056, 0.056, 0.016, iron ? 0.14 : 0.24, iron ? 0.15 : 0.16, iron ? 0.18 : 0.11, 0.98);
      } else {
        const { mortar, stoneVar } = ashlarShade(x + 6, y, 0.56, 0.28);
        const base = 0.19 + mortar + stoneVar;
        push(x, y, 4.48, 0.056, 0.056, 0.016, base * 0.94, base * 0.96, base * 1.1, 0.98);
      }
    }
  }

  // 5. Vaulted Gothic Stone Ceiling Canopy & Five Carved Rib Arches (~2,400 surfels)
  for (let iz = -22; iz <= 18; iz++) {
    const z = iz * 0.23;
    for (let s = 0; s <= 28; s++) {
      const angle = (s / 28) * Math.PI;
      const x = Math.cos(angle) * 4.2;
      const peak = Math.pow(Math.sin(angle), 1.45) * 0.92;
      const y = 4.12 + Math.sin(angle) * 1.48 + peak;
      push(x, y, z, 0.11, 0.045, 0.12, 0.13, 0.14, 0.18, 0.96);
    }
  }
  for (const az of [-4.6, -2.3, 0.0, 2.3, 4.2]) {
    for (let s = 0; s <= 62; s++) {
      const angle = (s / 62) * Math.PI;
      const x = Math.cos(angle) * 4.12;
      const peak = Math.pow(Math.sin(angle), 1.45) * 0.92;
      const y = 4.02 + Math.sin(angle) * 1.48 + peak;
      push(x, y, az, 0.068, 0.068, 0.078, 0.29, 0.28, 0.33, 0.99);
    }
  }

  // 6. Two Rows of Weathered Dark-Oak Pews with Carved End-Panels (~2,200 surfels)
  for (const side of [-1, 1]) {
    for (const pz of [-2.0, -0.9, 0.2, 1.3, 2.4]) {
      // Keep north-west crypt descent lane clear on left side front row
      if (side === -1 && pz < -1.5) continue;
      for (let ix = 0; ix < 24; ix++) {
        const x = side * (1.28 + ix * 0.102);
        const grain = blockHash(ix, Math.round(pz * 10)) * 0.025;
        // Bench seat planks
        push(x, 0.5, pz - 0.06, 0.052, 0.02, 0.055, 0.3 + grain, 0.19 + grain, 0.11 + grain, 0.99);
        push(x, 0.5, pz + 0.06, 0.052, 0.02, 0.055, 0.29 + grain, 0.18 + grain, 0.1 + grain, 0.99);
        // Backrest panels
        for (let bRow = 0; bRow < 4; bRow++) {
          push(
            x,
            0.62 + bRow * 0.115,
            pz + 0.18,
            0.052,
            0.055,
            0.018,
            0.26 + grain,
            0.16 + grain,
            0.095 + grain,
            0.99,
          );
        }
      }
      // Carved vertical pew end standards (aisle + wall sides)
      for (const endX of [side * 1.24, side * 3.68]) {
        for (let ey = 0; ey < 10; ey++) {
          for (let ez = -2; ez <= 2; ez++) {
            push(endX, 0.08 + ey * 0.105, pz + ez * 0.085, 0.024, 0.05, 0.045, 0.23, 0.14, 0.085, 0.99);
          }
        }
      }
    }
  }

  // 7. Stepped Stone Altar, Crimson Cloth, Open Altar Ledger & 4 Brass Candelabras (~1,450 surfels)
  // Two stepped stone dais slabs
  for (let ix = -22; ix <= 22; ix++) {
    const x = ix * 0.11;
    for (let iz = 0; iz < 10; iz++) {
      const z = -3.72 - iz * 0.12;
      const y = iz >= 3 ? 0.24 : 0.12;
      push(x, y, z, 0.055, 0.032, 0.058, 0.3, 0.29, 0.33, 0.99);
    }
  }
  // Solid carved altar block (z = -4.45) + embroidered crimson cloth
  for (let ix = -15; ix <= 15; ix++) {
    const x = ix * 0.092;
    for (let iy = 0; iy < 9; iy++) {
      const y = 0.3 + iy * 0.09;
      const onCloth = Math.abs(ix) <= 8;
      const goldTrim = onCloth && (Math.abs(ix) === 8 || iy === 1);
      if (goldTrim) {
        push(x, y, -4.18, 0.046, 0.045, 0.018, 0.84, 0.66, 0.26, 0.99);
      } else if (onCloth) {
        push(x, y, -4.2, 0.046, 0.045, 0.018, 0.62, 0.13, 0.16, 0.99);
      } else {
        push(x, y, -4.22, 0.046, 0.045, 0.02, 0.34, 0.32, 0.35, 0.99);
      }
    }
    // Altar top mensa slab
    for (let iz = -3; iz <= 3; iz++) {
      const onRunner = Math.abs(ix) <= 8;
      push(
        x,
        1.09,
        -4.46 + iz * 0.09,
        0.048,
        0.022,
        0.048,
        onRunner ? 0.65 : 0.37,
        onRunner ? 0.16 : 0.35,
        onRunner ? 0.19 : 0.38,
        0.99,
      );
    }
  }
  // Open leather-bound Sexton Altar Ledger right under hotspot [0.25, 1.35, -3.85]
  for (let ix = -4; ix <= 4; ix++) {
    for (let iz = -2; iz <= 2; iz++) {
      const spine = ix === 0;
      push(
        0.25 + ix * 0.042,
        1.13 + (spine ? 0.0 : 0.01),
        -4.24 + iz * 0.048,
        0.024,
        0.01,
        0.026,
        spine ? 0.32 : 0.9,
        spine ? 0.2 : 0.84,
        spine ? 0.12 : 0.68,
        0.99,
      );
    }
  }
  // Four slender brass candelabras + crisp flames (zero oversized fog blobs)
  for (const cx of [-1.45, -0.95, 0.95, 1.45]) {
    for (let iy = 0; iy < 16; iy++) {
      const rad = iy === 0 || iy === 15 ? 0.055 : 0.022;
      push(cx, 0.32 + iy * 0.072, -4.4, rad, 0.038, rad, 0.78, 0.6, 0.24, 0.99);
    }
    for (let cy = 0; cy < 4; cy++) {
      push(cx, 1.46 + cy * 0.04, -4.4, 0.018, 0.022, 0.018, 0.94, 0.9, 0.78, 0.99);
    }
    push(cx, 1.64, -4.4, 0.028, 0.052, 0.028, 1.0, 0.94, 0.62, 0.99, 0.005);
    push(cx, 1.66, -4.4, 0.12, 0.12, 0.12, 0.98, 0.64, 0.2, 0.22, 0.005);
  }

  return b.build();
}

/** Deterministic `.spz` v3 generator for the MIT Cloister Courtyard demo room. */
export function generateDemoCourtyardSpz(seed = 2026): {
  spz: Buffer;
  cloud: DecodedSplatCloud;
} {
  const cloud = buildDemoCourtyardCloud(seed);
  return { spz: encodeBakedSpzV3(cloud, 12), cloud };
}

/** Deterministic `.spz` v3 generator for the MIT Chapel Nave demo room. */
export function generateDemoNaveSpz(seed = 42): {
  spz: Buffer;
  cloud: DecodedSplatCloud;
} {
  const cloud = buildDemoNaveCloud(seed);
  return { spz: encodeBakedSpzV3(cloud, 12), cloud };
}

export type StarterTownRoomRole = 'exterior' | 'interior-primary' | 'interior-secondary';

interface StarterTownThemePalette {
  readonly floorA: readonly [number, number, number];
  readonly floorB: readonly [number, number, number];
  readonly pathColor: readonly [number, number, number];
  readonly wallColor: readonly [number, number, number];
  readonly trimColor: readonly [number, number, number];
  readonly accentGlow: readonly [number, number, number];
  readonly doorColor: readonly [number, number, number];
  readonly skyOrCeiling: readonly [number, number, number];
  readonly propPrimary: readonly [number, number, number];
  readonly propSecondary: readonly [number, number, number];
  readonly exteriorAtmosphere: SplatAtmosphere;
  readonly interiorPrimaryAtmosphere: SplatAtmosphere;
  readonly interiorSecondaryAtmosphere: SplatAtmosphere;
}

const STARTER_TOWN_PALETTES: Readonly<Record<StarterTownTemplateId, StarterTownThemePalette>> = {
  'harbor-frontier': {
    floorA: [0.24, 0.25, 0.29],
    floorB: [0.18, 0.2, 0.24],
    pathColor: [0.32, 0.31, 0.34],
    wallColor: [0.36, 0.24, 0.2],
    trimColor: [0.26, 0.19, 0.14],
    accentGlow: [0.98, 0.68, 0.26],
    doorColor: [0.28, 0.18, 0.11],
    skyOrCeiling: [0.16, 0.2, 0.3],
    propPrimary: [0.42, 0.44, 0.48],
    propSecondary: [0.76, 0.56, 0.24],
    exteriorAtmosphere: {
      exposure: 1.04,
      tint: [1.0, 0.99, 0.97],
      fogColor: [0.08, 0.1, 0.15],
      fogDensity: 0.026,
    },
    interiorPrimaryAtmosphere: {
      exposure: 1.06,
      tint: [1.05, 0.99, 0.92],
      fogColor: [0.1, 0.07, 0.05],
      fogDensity: 0.018,
    },
    interiorSecondaryAtmosphere: {
      exposure: 1.04,
      tint: [0.98, 1.02, 0.96],
      fogColor: [0.06, 0.08, 0.07],
      fogDensity: 0.018,
    },
  },
  'gothic-cloister': {
    floorA: [0.18, 0.2, 0.25],
    floorB: [0.13, 0.15, 0.2],
    pathColor: [0.24, 0.26, 0.32],
    wallColor: [0.22, 0.24, 0.3],
    trimColor: [0.14, 0.15, 0.19],
    accentGlow: [0.98, 0.72, 0.3],
    doorColor: [0.2, 0.14, 0.1],
    skyOrCeiling: [0.06, 0.08, 0.14],
    propPrimary: [0.28, 0.31, 0.38],
    propSecondary: [0.76, 0.56, 0.26],
    exteriorAtmosphere: {
      exposure: 1.03,
      tint: [0.94, 0.97, 1.05],
      fogColor: [0.05, 0.07, 0.12],
      fogDensity: 0.028,
    },
    interiorPrimaryAtmosphere: {
      exposure: 1.05,
      tint: [1.04, 0.98, 0.9],
      fogColor: [0.08, 0.06, 0.06],
      fogDensity: 0.02,
    },
    interiorSecondaryAtmosphere: {
      exposure: 1.02,
      tint: [0.99, 0.97, 0.95],
      fogColor: [0.06, 0.06, 0.08],
      fogDensity: 0.02,
    },
  },
  'scifi-outpost': {
    floorA: [0.22, 0.25, 0.29],
    floorB: [0.16, 0.19, 0.23],
    pathColor: [0.29, 0.33, 0.38],
    wallColor: [0.32, 0.36, 0.42],
    trimColor: [0.19, 0.22, 0.27],
    accentGlow: [0.28, 0.84, 0.96],
    doorColor: [0.24, 0.28, 0.33],
    skyOrCeiling: [0.07, 0.1, 0.16],
    propPrimary: [0.95, 0.64, 0.2],
    propSecondary: [0.24, 0.58, 0.34],
    exteriorAtmosphere: {
      exposure: 1.05,
      tint: [0.96, 1.0, 1.05],
      fogColor: [0.04, 0.07, 0.11],
      fogDensity: 0.02,
    },
    interiorPrimaryAtmosphere: {
      exposure: 1.08,
      tint: [1.02, 1.03, 0.98],
      fogColor: [0.06, 0.1, 0.08],
      fogDensity: 0.016,
    },
    interiorSecondaryAtmosphere: {
      exposure: 1.03,
      tint: [0.95, 1.0, 1.06],
      fogColor: [0.04, 0.07, 0.1],
      fogDensity: 0.018,
    },
  },
  'noir-district': {
    floorA: [0.14, 0.15, 0.18],
    floorB: [0.1, 0.11, 0.14],
    pathColor: [0.2, 0.2, 0.23],
    wallColor: [0.23, 0.17, 0.16],
    trimColor: [0.15, 0.14, 0.16],
    accentGlow: [0.96, 0.72, 0.32],
    doorColor: [0.22, 0.15, 0.11],
    skyOrCeiling: [0.06, 0.07, 0.11],
    propPrimary: [0.18, 0.28, 0.42],
    propSecondary: [0.72, 0.76, 0.8],
    exteriorAtmosphere: {
      exposure: 1.02,
      tint: [0.96, 0.97, 1.02],
      fogColor: [0.04, 0.05, 0.08],
      fogDensity: 0.03,
    },
    interiorPrimaryAtmosphere: {
      exposure: 1.04,
      tint: [1.02, 1.0, 0.94],
      fogColor: [0.06, 0.06, 0.05],
      fogDensity: 0.02,
    },
    interiorSecondaryAtmosphere: {
      exposure: 1.06,
      tint: [1.05, 0.99, 0.92],
      fogColor: [0.08, 0.06, 0.05],
      fogDensity: 0.016,
    },
  },
  'desert-frontier': {
    floorA: [0.62, 0.5, 0.36],
    floorB: [0.54, 0.42, 0.29],
    pathColor: [0.7, 0.58, 0.42],
    wallColor: [0.74, 0.58, 0.4],
    trimColor: [0.22, 0.3, 0.48],
    accentGlow: [0.98, 0.78, 0.38],
    doorColor: [0.38, 0.25, 0.15],
    skyOrCeiling: [0.46, 0.62, 0.82],
    propPrimary: [0.24, 0.54, 0.52],
    propSecondary: [0.78, 0.54, 0.24],
    exteriorAtmosphere: {
      exposure: 1.05,
      tint: [1.04, 1.0, 0.94],
      fogColor: [0.28, 0.22, 0.16],
      fogDensity: 0.014,
    },
    interiorPrimaryAtmosphere: {
      exposure: 1.04,
      tint: [1.05, 0.98, 0.9],
      fogColor: [0.14, 0.1, 0.07],
      fogDensity: 0.016,
    },
    interiorSecondaryAtmosphere: {
      exposure: 1.03,
      tint: [0.96, 1.02, 1.04],
      fogColor: [0.08, 0.12, 0.14],
      fogDensity: 0.016,
    },
  },
};

const STARTER_TOWN_BASE_SEEDS: Readonly<Record<StarterTownTemplateId, number>> = {
  'harbor-frontier': 3101,
  'gothic-cloister': 2001,
  'scifi-outpost': 4201,
  'noir-district': 5301,
  'desert-frontier': 6401,
};

/**
 * Deterministic MIT procedural thin-surfel exterior plaza/street cloud for starter towns
 * (~11k micro-splats). Keeps wide walkable floor lanes around the central landmark and
 * opens two north building doorways at x = -2.2 and x = +2.2 (z = -4.85).
 */
export function buildStarterTownExteriorCloud(
  templateId: StarterTownTemplateId,
  seed: number = STARTER_TOWN_BASE_SEEDS[templateId],
): DecodedSplatCloud {
  const pal = STARTER_TOWN_PALETTES[templateId];
  const b = createDemoSplatBuilder(seed, 14_000);
  const { push, rand } = b;

  const hotspotX = 1.55;
  const hotspotZ = -1.35;

  // 1. Exterior Plaza / Street Floor ([-4.68, 4.68]^2, 13 cm grid -> ~5,329 thin surfels)
  for (let gx = -36; gx <= 36; gx++) {
    for (let gz = -36; gz <= 36; gz++) {
      const x = gx * 0.13 + (rand() - 0.5) * 0.008;
      const z = gz * 0.13 + (rand() - 0.5) * 0.008;
      const onWalkway =
        Math.abs(x) < 1.15 ||
        (z < -1.5 && (Math.abs(x + 2.2) < 0.9 || Math.abs(x - 2.2) < 0.9));
      const { mortar, stoneVar } = ashlarShade(x + 6, z + 6, 0.56, 0.44);
      const dGlowA = Math.hypot(x - hotspotX, z - hotspotZ);
      const dGlowB = Math.hypot(x + 2.2, z + 4.25);
      const dGlowC = Math.hypot(x - 2.2, z + 4.25);
      const warm =
        0.24 / (1 + dGlowA * dGlowA * 0.65) +
        0.16 / (1 + dGlowB * dGlowB * 0.75) +
        0.16 / (1 + dGlowC * dGlowC * 0.75);
      const checker = ((gx + gz) & 1) === 0;
      const base = onWalkway ? pal.pathColor : checker ? pal.floorA : pal.floorB;
      push(
        x,
        0.0,
        z,
        0.068,
        0.012,
        0.068,
        base[0] + mortar * 0.65 + stoneVar + warm * pal.accentGlow[0],
        base[1] + mortar * 0.65 + stoneVar + warm * pal.accentGlow[1],
        base[2] + mortar * 0.65 + stoneVar + warm * pal.accentGlow[2],
        0.98,
      );
    }
  }

  // 2. North Twin-Building Facade with Doorway Portals at x = -2.2 and x = +2.2 (z = -4.85)
  for (let ix = -32; ix <= 32; ix++) {
    const x = ix * 0.15;
    for (let iy = 0; iy <= 24; iy++) {
      const y = iy * 0.15 + 0.09;
      const inLeftDoor = Math.abs(x + 2.2) < 0.78 && y < 2.45;
      const inRightDoor = Math.abs(x - 2.2) < 0.78 && y < 2.45;
      if (inLeftDoor || inRightDoor) {
        const doorCenter = inLeftDoor ? -2.2 : 2.2;
        const seam = Math.abs(x - doorCenter) < 0.08 ? 0.25 : 0;
        push(
          x,
          y,
          -4.96,
          0.072,
          0.072,
          0.018,
          pal.doorColor[0] + seam * pal.accentGlow[0],
          pal.doorColor[1] + seam * pal.accentGlow[1],
          pal.doorColor[2] + seam * pal.accentGlow[2],
          0.98,
        );
        continue;
      }
      const { mortar, stoneVar } = ashlarShade(x + 6, y, 0.6, 0.3);
      const isTrim = iy === 24 || Math.abs(y - 2.6) < 0.12;
      const base = isTrim ? pal.trimColor : pal.wallColor;
      push(
        x,
        y,
        -4.82,
        0.072,
        0.072,
        0.02,
        base[0] + mortar * 0.6 + stoneVar,
        base[1] + mortar * 0.6 + stoneVar,
        base[2] + mortar * 0.6 + stoneVar,
        0.98,
      );
    }
  }

  // Glowing lintel beacons above both north building doorways
  for (const dx of [-2.2, 2.2]) {
    for (let s = -4; s <= 4; s++) {
      push(
        dx + s * 0.12,
        2.62,
        -4.68,
        0.055,
        0.032,
        0.03,
        pal.accentGlow[0],
        pal.accentGlow[1],
        pal.accentGlow[2],
        0.96,
        0.01,
      );
    }
  }

  // 3. West & East Perimeter Facades (x = ±4.85) + South Low Wall behind Spawn (z = 4.65)
  for (const side of [-1, 1]) {
    const wx = side * 4.85;
    for (let iz = -30; iz <= 30; iz++) {
      const z = iz * 0.16;
      for (let iy = 0; iy <= 20; iy++) {
        const y = iy * 0.16 + 0.09;
        const { mortar, stoneVar } = ashlarShade(z + 6, y, 0.62, 0.32);
        const isCoping = iy === 20;
        const base = isCoping ? pal.trimColor : pal.wallColor;
        push(
          wx,
          y,
          z,
          0.02,
          0.078,
          0.078,
          base[0] + mortar * 0.6 + stoneVar,
          base[1] + mortar * 0.6 + stoneVar,
          base[2] + mortar * 0.6 + stoneVar,
          0.97,
        );
      }
    }
  }
  for (let ix = -30; ix <= 30; ix++) {
    const x = ix * 0.16;
    for (let iy = 0; iy <= 9; iy++) {
      const y = iy * 0.15 + 0.08;
      const base = iy === 9 ? pal.trimColor : pal.wallColor;
      push(x, y, 4.68, 0.078, 0.072, 0.032, base[0], base[1], base[2], 0.97);
    }
  }

  // 4. Central Plaza Landmark (fountain / beacon pylon / lamp post / sunwell basin at [0, 0..1.5, -0.4])
  for (let ring = 0; ring < 9; ring++) {
    const y = 0.09 + ring * 0.12;
    const radius = ring < 5 ? 0.56 : 0.22;
    const segs = ring < 5 ? 24 : 14;
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const c = ring < 5 ? pal.propPrimary : pal.trimColor;
      push(
        Math.cos(ang) * radius,
        y,
        -0.4 + Math.sin(ang) * radius,
        0.048,
        0.056,
        0.048,
        c[0],
        c[1],
        c[2],
        0.98,
      );
    }
  }
  // Glowing crown accent on central landmark
  for (let s = 0; s < 12; s++) {
    const ang = (s / 12) * Math.PI * 2;
    push(
      Math.cos(ang) * 0.16,
      1.35,
      -0.4 + Math.sin(ang) * 0.16,
      0.042,
      0.06,
      0.042,
      pal.accentGlow[0],
      pal.accentGlow[1],
      pal.accentGlow[2],
      0.95,
      0.01,
    );
  }

  // 5. Interactable Prop Pedestal at [1.55, 0..1.35, -1.35]
  for (let iy = 0; iy < 10; iy++) {
    const y = 0.1 + iy * 0.11;
    for (let s = 0; s < 10; s++) {
      const ang = (s / 10) * Math.PI * 2;
      push(
        hotspotX + Math.cos(ang) * 0.14,
        y,
        hotspotZ + Math.sin(ang) * 0.14,
        0.032,
        0.05,
        0.032,
        pal.propSecondary[0],
        pal.propSecondary[1],
        pal.propSecondary[2],
        0.98,
      );
    }
  }
  push(
    hotspotX,
    1.32,
    hotspotZ,
    0.055,
    0.065,
    0.055,
    pal.accentGlow[0],
    pal.accentGlow[1],
    pal.accentGlow[2],
    0.98,
    0.008,
  );

  // 6. High Overhead Sky / Canopy Accents (strictly y >= 5.2, ceiling-immune)
  for (let i = 0; i < 160; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 1.4 + rand() * 7.5;
    const sy = 5.4 + rand() * 3.0;
    const sz = 0.04 + rand() * 0.04;
    push(
      Math.cos(ang) * rad,
      sy,
      Math.sin(ang) * rad,
      sz,
      sz,
      sz,
      pal.skyOrCeiling[0] + 0.35,
      pal.skyOrCeiling[1] + 0.35,
      pal.skyOrCeiling[2] + 0.35,
      0.86,
      0.02,
    );
  }

  return b.build();
}

/**
 * Deterministic MIT procedural thin-surfel interior room cloud for starter towns
 * (~9.5k micro-splats). Provides a spacious walkable floor, framed south return doorway
 * at [0, 0..2.4, 4.25], high ceiling (y >= 3.8), and a themed north focal fixture.
 */
export function buildStarterTownInteriorCloud(
  templateId: StarterTownTemplateId,
  variant: 'primary' | 'secondary',
  seed: number = STARTER_TOWN_BASE_SEEDS[templateId] + (variant === 'primary' ? 17 : 37),
): DecodedSplatCloud {
  const pal = STARTER_TOWN_PALETTES[templateId];
  const b = createDemoSplatBuilder(seed, 12_000);
  const { push, rand } = b;

  const focalColor = variant === 'primary' ? pal.propSecondary : pal.propPrimary;
  const wallTint = variant === 'primary' ? 1.0 : 0.88;

  // 1. Interior Floor ([-3.9, 3.9] x [-4.42, 4.03], 13 cm grid -> ~4,026 thin surfels)
  for (let gx = -30; gx <= 30; gx++) {
    for (let gz = -34; gz <= 31; gz++) {
      const x = gx * 0.13 + (rand() - 0.5) * 0.008;
      const z = gz * 0.13 + (rand() - 0.5) * 0.008;
      const onRunner = Math.abs(x) < 0.85 && z > -3.1 && z < 3.6;
      const checker = ((Math.floor((x + 6) / 0.52) + Math.floor((z + 6) / 0.52)) & 1) === 0;
      const { mortar, stoneVar } = ashlarShade(x + 6, z + 6, 0.52, 0.52);
      const dFocal = Math.hypot(x, z + 3.6);
      const warm = 0.26 / (1 + dFocal * dFocal * 0.45);
      const base = onRunner
        ? variant === 'primary'
          ? pal.pathColor
          : pal.floorA
        : checker
          ? pal.floorA
          : pal.floorB;
      push(
        x,
        0.0,
        z,
        0.068,
        0.012,
        0.068,
        base[0] * wallTint + mortar * 0.55 + stoneVar + warm * pal.accentGlow[0],
        base[1] * wallTint + mortar * 0.55 + stoneVar + warm * pal.accentGlow[1],
        base[2] * wallTint + mortar * 0.55 + stoneVar + warm * pal.accentGlow[2],
        0.98,
      );
    }
  }

  // 2. Left & Right Interior Walls (x = ±4.05)
  for (const side of [-1, 1]) {
    const wx = side * 4.05;
    for (let iz = -29; iz <= 27; iz++) {
      const z = iz * 0.155;
      for (let iy = 0; iy <= 23; iy++) {
        const y = iy * 0.16 + 0.08;
        const { mortar, stoneVar } = ashlarShade(z + 6, y, 0.58, 0.3);
        const isWainscot = y < 1.1;
        const base = isWainscot ? pal.trimColor : pal.wallColor;
        push(
          wx,
          y,
          z,
          0.02,
          0.076,
          0.076,
          base[0] * wallTint + mortar * 0.5 + stoneVar,
          base[1] * wallTint + mortar * 0.5 + stoneVar,
          base[2] * wallTint + mortar * 0.5 + stoneVar,
          0.98,
        );
      }
    }
  }

  // 3. North Back Wall (z = -4.65)
  for (let ix = -26; ix <= 26; ix++) {
    const x = ix * 0.155;
    for (let iy = 0; iy <= 23; iy++) {
      const y = iy * 0.16 + 0.08;
      const { mortar, stoneVar } = ashlarShade(x + 6, y, 0.58, 0.3);
      const isWindowBand = Math.abs(x) < 1.4 && y > 2.0 && y < 3.1;
      if (isWindowBand) {
        push(
          x,
          y,
          -4.62,
          0.07,
          0.07,
          0.016,
          pal.accentGlow[0] * 0.72,
          pal.accentGlow[1] * 0.72,
          pal.accentGlow[2] * 0.72,
          0.94,
        );
      } else {
        const base = y < 1.1 ? pal.trimColor : pal.wallColor;
        push(
          x,
          y,
          -4.65,
          0.076,
          0.076,
          0.02,
          base[0] * wallTint + mortar * 0.5 + stoneVar,
          base[1] * wallTint + mortar * 0.5 + stoneVar,
          base[2] * wallTint + mortar * 0.5 + stoneVar,
          0.98,
        );
      }
    }
  }

  // 4. South Return Wall (z = 4.25) with Recessed Return Doorway at x = 0
  for (let ix = -26; ix <= 26; ix++) {
    const x = ix * 0.155;
    for (let iy = 0; iy <= 23; iy++) {
      const y = iy * 0.16 + 0.08;
      const inDoor = Math.abs(x) < 0.82 && y < 2.45;
      if (inDoor) {
        push(
          x,
          y,
          4.35,
          0.076,
          0.076,
          0.018,
          pal.doorColor[0],
          pal.doorColor[1],
          pal.doorColor[2],
          0.98,
        );
      } else {
        const base = y < 1.1 ? pal.trimColor : pal.wallColor;
        push(
          x,
          y,
          4.25,
          0.076,
          0.076,
          0.02,
          base[0] * wallTint,
          base[1] * wallTint,
          base[2] * wallTint,
          0.98,
        );
      }
    }
  }

  // 5. High Vaulted Ceiling Canopy (strictly y >= 3.85, ceiling-immune in extractWalkGrid)
  for (let iz = -15; iz <= 14; iz++) {
    const z = iz * 0.29;
    for (let s = 0; s <= 18; s++) {
      const ang = (s / 18) * Math.PI;
      const x = Math.cos(ang) * 4.0;
      const y = 3.85 + Math.sin(ang) * 0.95;
      push(
        x,
        y,
        z,
        0.14,
        0.048,
        0.14,
        pal.skyOrCeiling[0],
        pal.skyOrCeiling[1],
        pal.skyOrCeiling[2],
        0.96,
      );
    }
  }

  // 6. North Focal Fixture / Workbench / Hearth / Console (z in [-4.1, -3.45], clear of open walk area)
  for (let ix = -12; ix <= 12; ix++) {
    const x = ix * 0.12;
    for (let iy = 0; iy < 7; iy++) {
      push(
        x,
        0.12 + iy * 0.13,
        -3.75,
        0.06,
        0.06,
        0.05,
        focalColor[0],
        focalColor[1],
        focalColor[2],
        0.99,
      );
    }
    for (let iz = -2; iz <= 2; iz++) {
      push(
        x,
        1.02,
        -3.85 + iz * 0.12,
        0.06,
        0.025,
        0.06,
        pal.trimColor[0] + 0.12,
        pal.trimColor[1] + 0.12,
        pal.trimColor[2] + 0.12,
        0.99,
      );
    }
  }
  // Glowing practical lamp/indicator above focal fixture near hotspot [0.3, 1.3, -3.1]
  push(
    0.3,
    1.28,
    -3.55,
    0.065,
    0.075,
    0.065,
    pal.accentGlow[0],
    pal.accentGlow[1],
    pal.accentGlow[2],
    0.98,
    0.008,
  );

  return b.build();
}

/**
 * Deterministic `.spz` v3 generator for any room of the four starter town templates.
 * Isolated to `src/server/` so `dist/player/` never bundles procedural generators.
 */
export function generateStarterTownRoomSpz(
  templateId: StarterTownTemplateId,
  role: StarterTownRoomRole,
  seed?: number,
): {
  spz: Buffer;
  cloud: DecodedSplatCloud;
  atmosphere: SplatAtmosphere;
} {
  const pal = STARTER_TOWN_PALETTES[templateId];
  const cloud =
    role === 'exterior'
      ? buildStarterTownExteriorCloud(templateId, seed)
      : buildStarterTownInteriorCloud(
          templateId,
          role === 'interior-primary' ? 'primary' : 'secondary',
          seed,
        );
  const atmosphere =
    role === 'exterior'
      ? pal.exteriorAtmosphere
      : role === 'interior-primary'
        ? pal.interiorPrimaryAtmosphere
        : pal.interiorSecondaryAtmosphere;
  return {
    spz: encodeBakedSpzV3(cloud, 12),
    cloud,
    atmosphere,
  };
}

/**
 * Deterministic MIT procedural thin-surfel 3DGS Crypt Threshold (~21k micro-splats):
 * Damp blue-slate flagstone floor, vaulted ashlar stone walls with engaged ribs and
 * wall niches, south ascending entrance steps framing the return stairwell, recessed
 * north arch alcove, hanging warm amber iron lantern, and a weathered stone plinth
 * bearing the iron-bound Sealed Reliquary with its three-lantern wax crest.
 */
export function buildDemoCryptCloud(seed = 77): DecodedSplatCloud {
  const b = createDemoSplatBuilder(seed, 24_000);
  const { push, rand } = b;

  const lanternX = 0;
  const lanternY = 2.35;
  const lanternZ = -2.55;

  // 1. Damp Blue-Slate Flagstone Floor (~5,400 thin surfels)
  for (let gx = -33; gx <= 33; gx++) {
    for (let gz = -40; gz <= 36; gz++) {
      const x = gx * 0.104 + (rand() - 0.5) * 0.007;
      const z = gz * 0.104 + (rand() - 0.5) * 0.007;
      const dLantern = Math.hypot(x - lanternX, z - lanternZ);
      const warm = 0.28 / (1 + dLantern * dLantern * 0.34);
      const { mortar, stoneVar } = ashlarShade(x + 5, z + 5, 0.54, 0.54);
      const dampPool =
        Math.abs(x) < 1.15 && z > -2.6 && z < 2.9 ? 0.035 : 0;
      const base = 0.14 + mortar + stoneVar + dampPool;
      push(
        x,
        0.0,
        z,
        0.054,
        0.012,
        0.054,
        base * 0.86 + warm * 1.15,
        base * 0.94 + warm * 0.76,
        base * 1.16 + warm * 0.24,
        0.98,
      );
    }
  }

  // 2. East & West Blue-Slate Ashlar Walls + Engaged Ribs (~4,900 surfels)
  for (const side of [-1, 1]) {
    const wx = side * 3.45;
    for (let iz = -40; iz <= 36; iz++) {
      const z = iz * 0.106;
      for (let iy = 0; iy <= 28; iy++) {
        const y = iy * 0.108 + 0.08;
        const { mortar, stoneVar } = ashlarShade(z + 5, y, 0.52, 0.26);
        const dLantern = Math.hypot(wx - lanternX, y - lanternY, z - lanternZ);
        const warm = 0.26 / (1 + dLantern * dLantern * 0.22);
        const base = 0.14 + (y / 4.2) * 0.04 + mortar + stoneVar;
        push(
          wx,
          y,
          z,
          0.016,
          0.054,
          0.054,
          base * 0.82 + warm * 1.05,
          base * 0.92 + warm * 0.7,
          base * 1.16 + warm * 0.22,
          0.98,
        );
      }
    }
    // Engaged blue-slate vault piers
    for (const pz of [-3.4, -1.2, 1.0, 3.0]) {
      for (let iy = 0; iy < 29; iy++) {
        const y = 0.08 + iy * 0.108;
        const dLantern = Math.hypot(side * 3.26 - lanternX, y - lanternY, pz - lanternZ);
        const warm = 0.22 / (1 + dLantern * dLantern * 0.24);
        push(
          side * 3.26,
          y,
          pz,
          0.064,
          0.058,
          0.064,
          0.19 + warm * 0.95,
          0.22 + warm * 0.62,
          0.28 + warm * 0.2,
          0.99,
        );
      }
    }
    // Subtle recessed stone side ledges between piers
    for (const lz of [-2.3, -0.1, 2.0]) {
      for (let iz = -5; iz <= 5; iz++) {
        for (let ix = 0; ix < 4; ix++) {
          push(
            side * (3.12 + ix * 0.07),
            0.86,
            lz + iz * 0.085,
            0.042,
            0.022,
            0.046,
            0.18,
            0.21,
            0.27,
            0.98,
          );
        }
      }
    }
  }

  // 3. North Vaulted Alcove Wall behind Sealed Reliquary (z = -4.22, ~2,200 surfels)
  for (let ix = -32; ix <= 32; ix++) {
    const x = ix * 0.108;
    const vaultCap = 4.32 - Math.abs(x) * 0.34;
    for (let iy = 0; iy <= 38; iy++) {
      const y = iy * 0.11 + 0.08;
      if (y > vaultCap) break;
      const archHalfW = y < 1.65 ? 1.48 : Math.max(0, 1.48 * (1 - (y - 1.65) / 1.25));
      const inAlcove = Math.abs(x) < archHalfW && y < 2.9;
      const onArchTrim = !inAlcove && Math.abs(Math.abs(x) - archHalfW) < 0.14 && y < 3.02;
      const { mortar, stoneVar } = ashlarShade(x + 5, y, 0.5, 0.25);
      const dLantern = Math.hypot(x - lanternX, y - lanternY, -4.15 - lanternZ);
      const warm = 0.34 / (1 + dLantern * dLantern * 0.28);
      const base = (inAlcove ? 0.11 : onArchTrim ? 0.22 : 0.16) + mortar + stoneVar;
      push(
        x,
        y,
        inAlcove ? -4.34 : onArchTrim ? -4.14 : -4.22,
        0.054,
        0.054,
        0.018,
        base * 0.84 + warm * 1.15,
        base * 0.93 + warm * 0.76,
        base * 1.16 + warm * 0.22,
        0.98,
      );
    }
  }

  // 4. South Return Wall & Ascending Entrance Steps (z = 3.85, ~2,100 surfels)
  for (let ix = -32; ix <= 32; ix++) {
    const x = ix * 0.108;
    const vaultCap = 4.32 - Math.abs(x) * 0.34;
    for (let iy = 0; iy <= 38; iy++) {
      const y = iy * 0.11 + 0.08;
      if (y > vaultCap) break;
      const archHalfW = y < 1.75 ? 1.02 : Math.max(0, 1.02 * (1 - (y - 1.75) / 0.95));
      if (Math.abs(x) < archHalfW && y < 2.7) {
        // Dark ascending stairwell opening back to Chapel Nave
        if ((ix & 1) === 0 && (iy & 1) === 0) {
          push(x, y, 4.12, 0.06, 0.06, 0.02, 0.06, 0.08, 0.12, 0.96);
        }
        continue;
      }
      const { mortar, stoneVar } = ashlarShade(x + 5, y, 0.52, 0.26);
      const base = 0.15 + mortar + stoneVar;
      push(x, y, 3.85, 0.054, 0.054, 0.016, base * 0.84, base * 0.92, base * 1.15, 0.98);
    }
  }
  // Four low damp stone entrance steps tucked into the south stairwell (z in [3.42, 3.92])
  for (let step = 0; step < 4; step++) {
    const sy = 0.08 + step * 0.13;
    const sz = 3.44 + step * 0.15;
    for (let ix = -11; ix <= 11; ix++) {
      const x = ix * 0.092;
      push(x, sy, sz, 0.048, 0.024, 0.055, 0.2, 0.23, 0.29, 0.99);
      push(x, sy - 0.05, sz - 0.06, 0.048, 0.032, 0.018, 0.15, 0.18, 0.24, 0.99);
    }
  }

  // 5. Vaulted Blue-Slate Barrel Ceiling & 4 Carved Rib Arches (~2,400 surfels)
  for (let iz = -24; iz <= 22; iz++) {
    const z = iz * 0.175;
    for (let s = 0; s <= 34; s++) {
      const angle = (s / 34) * Math.PI;
      const x = Math.cos(angle) * 3.45;
      const peak = Math.pow(Math.sin(angle), 1.35) * 0.48;
      const y = 3.04 + Math.sin(angle) * 0.95 + peak;
      const dLantern = Math.hypot(x - lanternX, y - lanternY, z - lanternZ);
      const warm = 0.16 / (1 + dLantern * dLantern * 0.25);
      push(
        x,
        y,
        z,
        0.095,
        0.042,
        0.1,
        0.1 + warm * 0.9,
        0.12 + warm * 0.62,
        0.17 + warm * 0.2,
        0.96,
      );
    }
  }
  for (const az of [-3.4, -1.2, 1.0, 3.0]) {
    for (let s = 0; s <= 56; s++) {
      const angle = (s / 56) * Math.PI;
      const x = Math.cos(angle) * 3.36;
      const peak = Math.pow(Math.sin(angle), 1.35) * 0.48;
      const y = 2.96 + Math.sin(angle) * 0.95 + peak;
      push(x, y, az, 0.062, 0.062, 0.072, 0.21, 0.24, 0.31, 0.99);
    }
  }

  // 6. Hanging Wrought-Iron Crypt Lantern above the Reliquary Niche (~320 surfels)
  for (let iy = 0; iy < 34; iy++) {
    const y = 2.6 + iy * 0.052;
    push(lanternX, y, lanternZ, 0.014, 0.026, 0.014, 0.12, 0.13, 0.16, 0.99);
  }
  // Lantern iron cap, base, and four vertical bars
  for (let a = 0; a < 16; a++) {
    const ang = (a / 16) * Math.PI * 2;
    const rx = Math.cos(ang) * 0.11;
    const rz = Math.sin(ang) * 0.11;
    push(lanternX + rx, 2.54, lanternZ + rz, 0.022, 0.016, 0.022, 0.14, 0.15, 0.18, 0.99);
    push(lanternX + rx, 2.18, lanternZ + rz, 0.022, 0.016, 0.022, 0.14, 0.15, 0.18, 0.99);
  }
  for (const [bx, bz] of [
    [-0.1, -0.1],
    [0.1, -0.1],
    [-0.1, 0.1],
    [0.1, 0.1],
  ] as const) {
    for (let iy = 0; iy < 9; iy++) {
      push(lanternX + bx, 2.2 + iy * 0.042, lanternZ + bz, 0.012, 0.022, 0.012, 0.13, 0.14, 0.17, 0.99);
    }
  }
  // Warm glowing lantern core + crisp flame (zero oversized fog blobs)
  for (let iy = 0; iy < 6; iy++) {
    for (let a = 0; a < 10; a++) {
      const ang = (a / 10) * Math.PI * 2;
      push(
        lanternX + Math.cos(ang) * 0.065,
        2.24 + iy * 0.048,
        lanternZ + Math.sin(ang) * 0.065,
        0.024,
        0.028,
        0.024,
        0.98,
        0.78,
        0.34,
        0.95,
        0.006,
      );
    }
  }
  push(lanternX, 2.36, lanternZ, 0.035, 0.055, 0.035, 1.0, 0.95, 0.68, 0.99, 0.004);
  push(lanternX, 2.36, lanternZ, 0.14, 0.14, 0.14, 0.98, 0.68, 0.24, 0.22, 0.004);

  // 7. Weathered Stone Plinth & Iron-Bound Sealed Reliquary (~2,100 surfels)
  // Plinth sits cleanly behind hotspot [0, 1.25, -2.55] at z in [-3.42, -2.84]
  for (let ix = -11; ix <= 11; ix++) {
    const x = ix * 0.066;
    for (let iz = -4; iz <= 4; iz++) {
      const z = -3.14 + iz * 0.066;
      // Stepped plinth base & top cap
      push(x, 0.08, z, 0.036, 0.03, 0.036, 0.22, 0.24, 0.29, 0.99);
      push(x, 0.94, z, 0.036, 0.024, 0.036, 0.28, 0.29, 0.34, 0.99);
    }
  }
  for (let iy = 0; iy < 12; iy++) {
    const y = 0.14 + iy * 0.068;
    for (let ix = -9; ix <= 9; ix++) {
      const x = ix * 0.066;
      const { mortar, stoneVar } = ashlarShade(x + 2, y, 0.34, 0.22);
      const base = 0.22 + mortar + stoneVar;
      push(x, y, -2.86, 0.036, 0.036, 0.016, base * 0.94, base * 0.96, base * 1.1, 0.99);
      push(x, y, -3.42, 0.036, 0.036, 0.016, base * 0.85, base * 0.88, base * 1.04, 0.99);
    }
    for (let iz = -4; iz <= 4; iz++) {
      const z = -3.14 + iz * 0.066;
      push(-0.6, y, z, 0.016, 0.036, 0.036, 0.2, 0.22, 0.27, 0.99);
      push(0.6, y, z, 0.016, 0.036, 0.036, 0.2, 0.22, 0.27, 0.99);
    }
  }
  // Iron-bound Sealed Reliquary chest resting on the plinth (y = 0.98..1.34)
  for (let ix = -8; ix <= 8; ix++) {
    const x = ix * 0.052;
    const ironBand = Math.abs(ix) === 8 || Math.abs(ix) === 4 || ix === 0;
    for (let iy = 0; iy < 7; iy++) {
      const y = 0.98 + iy * 0.052;
      const rim = iy === 0 || iy === 6;
      const isIron = ironBand || rim;
      const isSeal = Math.abs(ix) <= 1 && iy >= 2 && iy <= 4;
      push(
        x,
        y,
        -2.92,
        0.028,
        0.028,
        0.014,
        isSeal ? 0.78 : isIron ? 0.15 : 0.28,
        isSeal ? 0.22 : isIron ? 0.16 : 0.19,
        isSeal ? 0.18 : isIron ? 0.2 : 0.14,
        0.99,
      );
      push(
        x,
        y,
        -3.32,
        0.028,
        0.028,
        0.014,
        isIron ? 0.14 : 0.24,
        isIron ? 0.15 : 0.16,
        isIron ? 0.19 : 0.12,
        0.99,
      );
    }
    // Reliquary lid top
    for (let iz = -4; iz <= 4; iz++) {
      const z = -3.12 + iz * 0.05;
      push(
        x,
        1.34,
        z,
        0.028,
        0.016,
        0.028,
        ironBand ? 0.18 : 0.3,
        ironBand ? 0.19 : 0.2,
        ironBand ? 0.24 : 0.15,
        0.99,
      );
    }
  }
  // Golden three-lantern crest glint on the scarlet wax seal
  push(0, 1.14, -2.9, 0.026, 0.026, 0.01, 0.94, 0.76, 0.3, 0.99, 0.004);

  return b.build();
}

/** Deterministic `.spz` v3 generator for the MIT Crypt Threshold demo room. */
export function generateDemoCryptSpz(seed = 77): {
  spz: Buffer;
  cloud: DecodedSplatCloud;
} {
  const cloud = buildDemoCryptCloud(seed);
  return { spz: encodeBakedSpzV3(cloud, 12), cloud };
}

/**
 * Deterministic MIT procedural binary_little_endian 3DGS `.ply` encoder for Cloister Courtyard
 * (preserved for callers/tests inspecting raw `.ply` output directly).
 */
export function generateSyntheticCourtyardSplatPly(seed = 2026): Uint8Array {
  return encodeCloudToRubPly(
    buildDemoCourtyardCloud(seed),
    'Generated by Charter Worlds MIT procedural Cloister Courtyard 3DGS demo',
  );
}

/**
 * Deterministic pure raw-RGB procedural image (`width * height * 3` bytes, ZERO SVG / ZERO librsvg / ZERO fonts)
 * depicting the moody vaulted stone **Crypt Threshold**: descending damp stone steps, cold blue-slate
 * archway framing, warm golden lantern niche, and an iron-bound reliquary silhouette on a plinth.
 */
export function generateSyntheticCryptAnchorRgb(
  width: number = ANCHOR_WIDTH,
  height: number = ANCHOR_HEIGHT,
): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);

  for (let y = 0; y < height; y++) {
    const ny = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const nx = x / (width - 1);
      const dx = nx - 0.5;
      const idx = (y * width + x) * 3;

      // Deterministic fine limestone micro-grain (pure integer hash, zero PRNG state coupling)
      const h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
      const grain = (((h ^ (h >>> 13)) & 255) / 255 - 0.5) * 8;

      // Vaulted stone arch aperture centered at (0.5, 0.48)
      const archDy = (ny - 0.48) * 1.15;
      const archRad = Math.hypot(dx * 1.48, Math.min(0, archDy));
      const inArchOpening = Math.abs(dx) < 0.28 && ny > 0.14 && ny < 0.86 && archRad < 0.41;

      // Warm lantern glow nestled inside the crypt arch (0.5, 0.44)
      const lanternDist = Math.hypot(dx * 1.45, ny - 0.44);
      const warmCore = Math.exp(-lanternDist * lanternDist * 38);
      const warmHalo = Math.exp(-lanternDist * lanternDist * 6.2);

      // Subtle stone ashlar block seams on surrounding vault masonry
      const row = Math.floor(ny * 14);
      const colShift = (row & 1) * 0.5;
      const seamY = Math.abs(ny * 14 - Math.round(ny * 14)) < 0.045;
      const seamX = Math.abs(nx * 16 + colShift - Math.round(nx * 16 + colShift)) < 0.04;
      const mortar = seamX || seamY ? -9 : 0;

      let r: number;
      let g: number;
      let b: number;

      if (inArchOpening) {
        // Deep subterranean crypt interior illuminated by the warm hanging lantern
        r = 14 + warmHalo * 138 + warmCore * 115;
        g = 19 + warmHalo * 86 + warmCore * 98;
        b = 30 + warmHalo * 36 + warmCore * 42;

        // Iron-bound reliquary chest & stone plinth silhouette at center-lower niche
        const onPlinth = Math.abs(dx) < 0.095 && ny >= 0.58 && ny <= 0.78;
        const onReliquary = Math.abs(dx) < 0.062 && ny >= 0.49 && ny <= 0.58;
        if (onReliquary) {
          const ironRim = Math.abs(Math.abs(dx) - 0.056) < 0.008 || Math.abs(ny - 0.535) < 0.009;
          r = ironRim ? 158 : 34 + warmHalo * 44;
          g = ironRim ? 114 : 26 + warmHalo * 28;
          b = ironRim ? 62 : 24 + warmHalo * 14;
        } else if (onPlinth) {
          r = 32 + warmHalo * 48 + mortar * 0.4;
          g = 36 + warmHalo * 34 + mortar * 0.4;
          b = 46 + warmHalo * 18 + mortar * 0.4;
        }

        // Descending wet stone steps at bottom of archway
        if (ny > 0.72) {
          const stepIdx = Math.floor((ny - 0.72) * 28);
          const stepEdge = Math.abs((ny - 0.72) * 28 - stepIdx) < 0.14;
          const sheen = stepEdge ? 26 : 0;
          r = 24 + warmHalo * 42 + sheen;
          g = 31 + warmHalo * 32 + sheen * 1.1;
          b = 44 + warmHalo * 20 + sheen * 1.3;
        }
      } else {
        // Outer cold blue-slate vaulted stone frame with radial bevel and warm bounce
        const archRim = Math.exp(-Math.pow((archRad - 0.42) * 18, 2)) * (ny < 0.84 ? 1 : 0);
        const vignette = 1 - Math.min(0.65, Math.hypot(dx * 1.2, ny - 0.5) * 0.85);
        r = (26 + warmHalo * 64 + archRim * 38) * vignette + mortar;
        g = (34 + warmHalo * 46 + archRim * 32) * vignette + mortar;
        b = (50 + warmHalo * 26 + archRim * 28) * vignette + mortar;
      }

      rgb[idx] = clampByte(r + grain);
      rgb[idx + 1] = clampByte(g + grain * 0.9);
      rgb[idx + 2] = clampByte(b + grain * 0.85);
    }
  }

  return rgb;
}

/**
 * Encodes the pure raw-RGB **Crypt Threshold** anchor into a deterministic 1280x720 JPEG
 * strictly `<= maxBytes` (default `20_000` bytes — well under WebRTC's 44,000-byte SCTP cap).
 */
export async function generateSyntheticCryptAnchorJpeg(
  maxBytes: number = 20_000,
): Promise<EncodedAnchorResult> {
  const rgb = generateSyntheticCryptAnchorRgb(ANCHOR_WIDTH, ANCHOR_HEIGHT);
  const rawPng = await sharp(rgb, {
    raw: { width: ANCHOR_WIDTH, height: ANCHOR_HEIGHT, channels: 3 },
  })
    .png({ compressionLevel: 6 })
    .toBuffer();
  return encodeAnchorJpeg(rawPng, maxBytes);
}
