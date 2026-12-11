// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/demo-splats.ts
// Isolated MIT procedural 3DGS & pure raw-RGB 2D anchor generators for `charter-worlds init --demo`
// and the live GitHub Pages demo. NEVER imported by `src/player/` or `src/client/`.

import sharp from 'sharp';
import { encodeAnchorJpeg, type EncodedAnchorResult } from './anchor-codec.js';
import { ANCHOR_HEIGHT, ANCHOR_WIDTH } from '../shared/schema.js';

const SH_C0 = 0.28209479177387814;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

interface SplatSample {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

function encodePlySamples(splats: readonly SplatSample[], comment: string): Uint8Array {
  const headerStr = [
    'ply',
    'format binary_little_endian 1.0',
    `comment ${comment}`,
    `element vertex ${splats.length}`,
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
  const out = new Uint8Array(headerBytes.byteLength + splats.length * stride);
  out.set(headerBytes, 0);
  const view = new DataView(out.buffer, headerBytes.byteLength);

  for (let i = 0; i < splats.length; i++) {
    const s = splats[i]!;
    const o = i * stride;
    view.setFloat32(o + 0, s.x, true);
    view.setFloat32(o + 4, s.y, true);
    view.setFloat32(o + 8, s.z, true);
    view.setFloat32(o + 12, (s.r - 0.5) / SH_C0, true);
    view.setFloat32(o + 16, (s.g - 0.5) / SH_C0, true);
    view.setFloat32(o + 20, (s.b - 0.5) / SH_C0, true);
    const clampedA = Math.max(0.01, Math.min(0.995, s.a));
    view.setFloat32(o + 24, Math.log(clampedA / (1 - clampedA)), true);
    view.setFloat32(o + 28, Math.log(Math.max(0.002, s.sx)), true);
    view.setFloat32(o + 32, Math.log(Math.max(0.002, s.sy)), true);
    view.setFloat32(o + 36, Math.log(Math.max(0.002, s.sz)), true);
    view.setFloat32(o + 40, 1.0, true);
    view.setFloat32(o + 44, 0.0, true);
    view.setFloat32(o + 48, 0.0, true);
    view.setFloat32(o + 52, 0.0, true);
  }

  return out;
}

/**
 * Deterministic MIT procedural binary_little_endian 3DGS `.ply` generator producing a moonlit
 * stone cloister courtyard (~2.6k Gaussians): central flagstone path, arcaded cloister walls,
 * weathered Gothic chapel archway, warm glowing lantern pedestal (front-right of spawn),
 * mossy stone well (left), dark cypress silhouettes, and moonlit night sky mist.
 */
export function generateSyntheticCourtyardSplatPly(seed = 2026): Uint8Array {
  let rng = seed >>> 0 || 1;
  const rand = (): number => {
    rng ^= rng << 13;
    rng ^= rng >>> 17;
    rng ^= rng << 5;
    return (rng >>> 0) / 4294967296;
  };

  const splats: SplatSample[] = [];
  const push = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    a = 0.94,
  ) => {
    const jitter = (rand() - 0.5) * 0.045;
    splats.push({
      x,
      y,
      z,
      sx,
      sy,
      sz,
      r: clamp01(r + jitter),
      g: clamp01(g + jitter * 0.95),
      b: clamp01(b + jitter * 0.9),
      a: clamp01(a),
    });
  };

  // Lantern pedestal focal coordinates (front-right of spawn [0, 1.6, 3.2], clear of center arch)
  const lanternX = 1.45;
  const lanternZ = -1.2;

  // 1. Moonlit flagstone courtyard floor & central stone path (29x29 = 841 Gaussians)
  for (let gx = -14; gx <= 14; gx++) {
    for (let gz = -14; gz <= 14; gz++) {
      const x = gx * 0.34 + (rand() - 0.5) * 0.04;
      const z = gz * 0.335 + (rand() - 0.5) * 0.04;
      const onPath = Math.abs(x) < 1.15;
      const warmLantern = Math.max(0, 1 - Math.hypot(x - lanternX, z - lanternZ) / 2.6) * 0.28;
      const archWarm = Math.max(0, 1 - Math.hypot(x, z + 4.4) / 2.2) * 0.14;
      const warm = warmLantern + archWarm;
      if (onPath) {
        // Pale moonlit flagstone slabs
        push(
          x,
          0.0,
          z,
          0.24,
          0.035,
          0.24,
          0.24 + warm * 1.15,
          0.27 + warm * 0.78,
          0.34 + warm * 0.2,
          0.96,
        );
      } else {
        // Damp mossy courtyard cobbles
        push(
          x,
          -0.01,
          z,
          0.25,
          0.04,
          0.25,
          0.12 + warm * 0.9,
          0.18 + warm * 0.65,
          0.2 + warm * 0.15,
          0.95,
        );
      }
    }
  }

  // 2. Left & right weathered cloister colonnade walls + arcade pillars (~490 Gaussians)
  for (const side of [-1, 1]) {
    const wx = side * 4.85;
    for (let iz = -11; iz <= 10; iz++) {
      const z = iz * 0.43;
      for (let iy = 0; iy <= 7; iy++) {
        const y = iy * 0.38 + 0.2;
        const archPhase = Math.abs(((z + 5.2) % 2.4) - 1.2);
        const inCloisterOpening = y > 1.25 && y < 2.65 && archPhase < 0.52;
        if (inCloisterOpening) continue;
        const moonRim = y > 2.6 ? 0.09 : 0;
        const shade = 0.18 + (y / 3.4) * 0.09 + moonRim;
        push(wx, y, z, 0.12, 0.24, 0.26, shade * 0.88, shade * 0.96, shade * 1.18, 0.94);
      }
    }
    // Cloister arcade pilasters & carved stone coping capping the colonnade
    for (const pz of [-3.4, -1.0, 1.4, 3.6]) {
      for (let iy = 0; iy < 8; iy++) {
        push(side * 4.55, 0.25 + iy * 0.36, pz, 0.17, 0.22, 0.17, 0.28, 0.32, 0.4, 0.96);
      }
    }
    // Weathered stone courtyard bench set near the cloister walk
    for (let iz = -3; iz <= 3; iz++) {
      push(side * 3.45, 0.46, 0.55 + iz * 0.24, 0.26, 0.08, 0.16, 0.29, 0.31, 0.37, 0.96);
    }
  }

  // 3. North Chapel Facade & Pointed Stone Archway (z = -4.85, ~530 Gaussians)
  for (let ix = -13; ix <= 13; ix++) {
    const x = ix * 0.37;
    for (let iy = 0; iy <= 12; iy++) {
      const y = iy * 0.37 + 0.18;
      // Pointed gothic archway doorway opening (|x| < 1.08, tapering above y = 1.9)
      const archHalfW = y < 1.95 ? 1.08 : Math.max(0, 1.08 * (1 - (y - 1.95) / 1.45));
      if (Math.abs(x) < archHalfW && y < 3.35) {
        // Bolted weathered oak doors recessed slightly inside the arch with warm amber crack glow
        const seamGlow = Math.abs(x) < 0.16 ? 0.36 : Math.max(0, 1 - Math.abs(x) / 1.1) * 0.12;
        const isIronBand = Math.abs(y - 0.95) < 0.12 || Math.abs(y - 2.15) < 0.12;
        if (isIronBand) {
          push(x, y, -4.96, 0.2, 0.09, 0.09, 0.16, 0.17, 0.2, 0.97);
        } else {
          push(
            x,
            y,
            -5.0,
            0.22,
            0.22,
            0.09,
            0.24 + seamGlow * 1.2,
            0.16 + seamGlow * 0.72,
            0.11 + seamGlow * 0.2,
            0.97,
          );
        }
      } else {
        // Moonlit limestone chapel gable facade
        const gableCap = 4.95 - Math.abs(x) * 0.48;
        if (y > gableCap) continue;
        const warmSpill = Math.max(0, 1 - Math.hypot(x - lanternX, y - 1.45) / 3.0) * 0.16;
        const base = 0.2 + (y / 5.2) * 0.08;
        push(
          x,
          y,
          -4.82,
          0.24,
          0.23,
          0.12,
          base * 0.9 + warmSpill * 1.1,
          base * 0.96 + warmSpill * 0.75,
          base * 1.18 + warmSpill * 0.18,
          0.95,
        );
      }
    }
  }
  // Carved pointed arch voussoir stones framing the Chapel Archway
  for (let s = 0; s <= 28; s++) {
    const t = s / 28;
    const angle = t * Math.PI;
    const x = Math.cos(angle) * 1.18;
    const y = 1.9 + Math.sin(angle) * 1.45 + Math.pow(Math.sin(angle), 1.5) * 0.25;
    push(x, y, -4.68, 0.15, 0.15, 0.16, 0.34, 0.38, 0.46, 0.97);
  }
  // Small amber rose oculus above the chapel archway + moonlit climbing ivy tendrils
  for (let s = 0; s < 16; s++) {
    const a = (s / 16) * Math.PI * 2;
    push(Math.cos(a) * 0.36, 3.95 + Math.sin(a) * 0.36, -4.74, 0.12, 0.12, 0.08, 0.88, 0.56, 0.24, 0.92);
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k < 48; k++) {
      const t = k / 47;
      const ix = side * (1.35 + t * 2.2 + Math.sin(k * 1.3) * 0.25);
      const iy = 0.35 + t * 3.1 + Math.cos(k * 0.9) * 0.22;
      push(ix, iy, -4.64, 0.16, 0.16, 0.09, 0.09, 0.21, 0.17, 0.93);
    }
  }

  // 4. Warm Glowing Lantern Pedestal beside the Chapel Archway (front-right: [1.45, 1.45, -1.2], ~115 Gaussians)
  // Wide stepped base
  for (let ix = -2; ix <= 2; ix++) {
    for (let iz = -2; iz <= 2; iz++) {
      push(
        lanternX + ix * 0.14,
        0.12,
        lanternZ + iz * 0.14,
        0.11,
        0.1,
        0.11,
        0.34,
        0.33,
        0.35,
        0.97,
      );
    }
  }
  // Carved octagonal stone pedestal column
  for (let iy = 0; iy < 8; iy++) {
    const y = 0.26 + iy * 0.125;
    for (let a = 0; a < 6; a++) {
      const ang = (a / 6) * Math.PI * 2;
      const warm = iy / 7;
      push(
        lanternX + Math.cos(ang) * 0.15,
        y,
        lanternZ + Math.sin(ang) * 0.15,
        0.09,
        0.09,
        0.09,
        0.32 + warm * 0.32,
        0.3 + warm * 0.2,
        0.3 + warm * 0.06,
        0.97,
      );
    }
  }
  // Wrought-iron lantern cap + 4 corner struts
  for (let a = 0; a < 4; a++) {
    const ang = (a / 4) * Math.PI * 2 + Math.PI / 4;
    push(
      lanternX + Math.cos(ang) * 0.13,
      1.42,
      lanternZ + Math.sin(ang) * 0.13,
      0.035,
      0.16,
      0.035,
      0.16,
      0.15,
      0.16,
      0.98,
    );
  }
  push(lanternX, 1.62, lanternZ, 0.18, 0.08, 0.18, 0.18, 0.17, 0.19, 0.98);
  // Bright amber flame core + warm volumetric lantern halo
  push(lanternX, 1.42, lanternZ, 0.1, 0.13, 0.1, 1.0, 0.92, 0.56, 0.99);
  push(lanternX, 1.44, lanternZ, 0.32, 0.32, 0.32, 0.98, 0.66, 0.22, 0.42);
  push(lanternX, 1.44, lanternZ, 0.68, 0.62, 0.68, 0.95, 0.54, 0.16, 0.18);

  // 5. Mossy Stone Cloister Well on the left (x = -2.35, z = -0.65, ~180 Gaussians)
  const wellX = -2.35;
  const wellZ = -0.65;
  for (let ring = 0; ring < 5; ring++) {
    const y = 0.16 + ring * 0.18;
    for (let s = 0; s < 18; s++) {
      const ang = (s / 18) * Math.PI * 2;
      const mossy = ring < 2 ? 0.08 : 0;
      push(
        wellX + Math.cos(ang) * 0.68,
        y,
        wellZ + Math.sin(ang) * 0.68,
        0.13,
        0.11,
        0.13,
        0.22 - mossy * 0.4,
        0.26 + mossy,
        0.31,
        0.96,
      );
    }
  }
  // Well rim + dark reflective water surface
  for (let s = 0; s < 18; s++) {
    const ang = (s / 18) * Math.PI * 2;
    push(wellX + Math.cos(ang) * 0.72, 1.02, wellZ + Math.sin(ang) * 0.72, 0.14, 0.07, 0.14, 0.31, 0.34, 0.4, 0.97);
  }
  push(wellX, 0.52, wellZ, 0.55, 0.04, 0.55, 0.08, 0.16, 0.26, 0.94);
  // Timber posts & peaked well canopy
  for (const side of [-1, 1]) {
    for (let iy = 0; iy < 6; iy++) {
      push(wellX + side * 0.68, 1.12 + iy * 0.18, wellZ, 0.06, 0.12, 0.06, 0.22, 0.15, 0.1, 0.96);
    }
  }
  for (let ix = -4; ix <= 4; ix++) {
    const rx = ix * 0.21;
    const ry = 2.42 - Math.abs(rx) * 0.42;
    for (const rz of [-0.36, 0, 0.36]) {
      push(wellX + rx, ry, wellZ + rz, 0.16, 0.08, 0.22, 0.16, 0.18, 0.24, 0.96);
    }
  }

  // 6. Four Dark Moonlit Cypress Silhouettes flanking the cloister corners (~300 Gaussians)
  const cypressCoords: ReadonlyArray<[number, number, number]> = [
    [-3.75, -3.55, 5.2],
    [3.8, -3.45, 5.4],
    [-3.85, 1.9, 4.8],
    [3.85, 1.75, 4.9],
  ];
  for (const [cx, cz, height] of cypressCoords) {
    // Trunk
    for (let iy = 0; iy < 4; iy++) {
      push(cx, 0.25 + iy * 0.25, cz, 0.11, 0.16, 0.11, 0.15, 0.11, 0.09, 0.96);
    }
    // Tapered dark pine-indigo foliage layers
    for (let layer = 0; layer < 14; layer++) {
      const t = layer / 13;
      const y = 0.9 + t * (height - 0.9);
      const radius = (1 - t * 0.86) * 0.62;
      const count = Math.max(2, Math.round(6 - t * 3.5));
      for (let k = 0; k < count; k++) {
        const ang = (k / count) * Math.PI * 2 + layer * 0.7;
        const rim = Math.sin(ang) < 0 ? 0.05 : 0;
        push(
          cx + Math.cos(ang) * radius * 0.72,
          y,
          cz + Math.sin(ang) * radius * 0.72,
          0.26 * (1 - t * 0.45),
          0.28,
          0.26 * (1 - t * 0.45),
          0.07 + rim,
          0.16 + rim * 1.1,
          0.16 + rim * 1.8,
          0.95,
        );
      }
    }
  }

  // 7. South low cloister stone balustrade behind spawn (z = 4.65, ~125 Gaussians)
  for (let ix = -12; ix <= 12; ix++) {
    const x = ix * 0.39;
    for (let iy = 0; iy <= 4; iy++) {
      const y = 0.2 + iy * 0.34;
      push(x, y, 4.65, 0.24, 0.22, 0.14, 0.2, 0.23, 0.3, 0.94);
    }
  }

  // 8. Moonlit Night Sky Canopy, Pale Crescent Moon & Drifting Silver Mist (~290 Gaussians)
  // Crescent moon high above left cloister
  push(-2.6, 6.8, -7.2, 0.52, 0.52, 0.25, 0.92, 0.96, 1.0, 0.98);
  push(-2.6, 6.8, -7.3, 1.45, 1.45, 0.4, 0.42, 0.56, 0.82, 0.32);
  // Deep indigo sky stars
  for (let i = 0; i < 160; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 2.0 + rand() * 8.5;
    const sx = Math.cos(ang) * rad;
    const sz = Math.sin(ang) * rad;
    const sy = 5.8 + rand() * 3.8;
    const isStar = i < 55;
    if (isStar) {
      push(sx, sy, sz, 0.08, 0.08, 0.08, 0.82, 0.89, 1.0, 0.78);
    } else {
      push(sx, sy, sz, 0.95, 0.45, 0.95, 0.06, 0.1, 0.2, 0.32);
    }
  }
  // Low drifting cool mist wisps across flagstones
  for (let m = 0; m < 130; m++) {
    const mx = (rand() - 0.5) * 8.4;
    const my = 0.22 + rand() * 1.4;
    const mz = -4.0 + rand() * 7.8;
    push(mx, my, mz, 0.36, 0.14, 0.36, 0.55, 0.68, 0.84, 0.16);
  }

  return encodePlySamples(
    splats,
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
