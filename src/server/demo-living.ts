// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/demo-living.ts
// CLI-only procedural Living Showcase builder for `charter-worlds init <dir> --demo --living`.
// Synthesizes crisp straight-RGBA -> dilated WebP character standees and 2-frame `prop-strip`
// sheets at `init` time (0 B binary files committed to git/npm, 100% MIT commercial-safe).
// NEVER imported by `src/player/`, `src/client/`, or `src/server/studio-server.ts`.

import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  ANCHOR_HEIGHT,
  ANCHOR_WIDTH,
  WalkWorldProjectSchema,
  type StandeeVisual,
  type WalkWorldProject,
} from '../shared/schema.js';
import { auditTownReachability } from '../shared/town-audit.js';
import { extractWalkGrid } from '../shared/walk-grid.js';
import {
  generateDemoCourtyardSpz,
  generateDemoCryptSpz,
  generateDemoNaveSpz,
  generateSyntheticCryptAnchorJpeg,
} from './demo-splats.js';
import { encodeStandeeSpriteWebp, type StandeeSpriteKind } from './sprite-codec.js';

export const LIVING_DEMO_PROJECT_ID = 'cloister-chapel-demo';
export const LIVING_DEMO_PROJECT_NAME = 'The Chapel Threshold';
const LIVING_DEMO_FIXED_TIMESTAMP = '2026-12-13T00:00:00.000Z';

export interface SynthesizedDemoSprite {
  readonly relativePath: string;
  readonly buffer: Buffer;
  readonly visual: StandeeVisual;
}

export interface BuiltLivingDemoAssets {
  readonly project: WalkWorldProject;
  readonly courtyardSpz: Buffer;
  readonly naveSpz: Buffer;
  readonly cryptSpz: Buffer;
  readonly cryptAnchorJpeg: Buffer;
  readonly sprites: readonly SynthesizedDemoSprite[];
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/** Lightweight deterministic straight-RGBA 2D pixel painter for crisp standees and 2-frame props. */
class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = Buffer.alloc(width * height * 4, 0);
  }

  blendPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height || a <= 0) return;
    const off = (iy * this.width + ix) * 4;
    const srcA = Math.min(255, Math.max(0, a)) / 255;
    const dstA = this.data[off + 3]! / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    this.data[off] = clampByte((r * srcA + this.data[off]! * dstA * (1 - srcA)) / outA);
    this.data[off + 1] = clampByte((g * srcA + this.data[off + 1]! * dstA * (1 - srcA)) / outA);
    this.data[off + 2] = clampByte((b * srcA + this.data[off + 2]! * dstA * (1 - srcA)) / outA);
    this.data[off + 3] = clampByte(outA * 255);
  }

  fillRect(
    x0: number,
    y0: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a = 255,
    shadeX = 0.14,
  ): void {
    const minX = Math.max(0, Math.floor(x0));
    const maxX = Math.min(this.width - 1, Math.ceil(x0 + w - 1));
    const minY = Math.max(0, Math.floor(y0));
    const maxY = Math.min(this.height - 1, Math.ceil(y0 + h - 1));
    for (let y = minY; y <= maxY; y++) {
      const ny = h > 1 ? (y - y0) / (h - 1) : 0.5;
      const vShade = 1 + (0.5 - ny) * 0.14;
      for (let x = minX; x <= maxX; x++) {
        const nx = w > 1 ? (x - x0) / (w - 1) : 0.5;
        const hShade = 1 + (0.5 - Math.abs(nx - 0.42)) * shadeX * 2;
        const mul = vShade * hShade;
        this.blendPixel(x, y, r * mul, g * mul, b * mul, a);
      }
    }
  }

  fillEllipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    r: number,
    g: number,
    b: number,
    a = 255,
    highlight = 0.22,
  ): void {
    const minX = Math.max(0, Math.floor(cx - rx - 1));
    const maxX = Math.min(this.width - 1, Math.ceil(cx + rx + 1));
    const minY = Math.max(0, Math.floor(cy - ry - 1));
    const maxY = Math.min(this.height - 1, Math.ceil(cy + ry + 1));
    for (let y = minY; y <= maxY; y++) {
      const dy = (y - cy) / Math.max(0.5, ry);
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / Math.max(0.5, rx);
        const d2 = dx * dx + dy * dy;
        if (d2 > 1.0) continue;
        const edge = d2 > 0.85 ? (1.0 - d2) / 0.15 : 1.0;
        const light = 1 + (-dx * 0.24 - dy * 0.28 + (1 - Math.sqrt(d2)) * 0.2) * highlight;
        this.blendPixel(x, y, r * light, g * light, b * light, a * edge);
      }
    }
  }

  fillTrapezoid(
    cx: number,
    y0: number,
    y1: number,
    halfTop: number,
    halfBot: number,
    r: number,
    g: number,
    b: number,
    a = 255,
  ): void {
    const minY = Math.max(0, Math.floor(y0));
    const maxY = Math.min(this.height - 1, Math.ceil(y1));
    const spanY = Math.max(1, y1 - y0);
    for (let y = minY; y <= maxY; y++) {
      const t = (y - y0) / spanY;
      const halfW = halfTop + (halfBot - halfTop) * t;
      const minX = Math.max(0, Math.floor(cx - halfW));
      const maxX = Math.min(this.width - 1, Math.ceil(cx + halfW));
      for (let x = minX; x <= maxX; x++) {
        const nx = halfW > 0.5 ? (x - cx) / halfW : 0;
        const fold = Math.sin(nx * Math.PI * 3) * 0.05;
        const shade = 1.06 - Math.abs(nx + 0.12) * 0.24 - t * 0.12 + fold;
        this.blendPixel(x, y, r * shade, g * shade, b * shade, a);
      }
    }
  }

  fillGlow(
    cx: number,
    cy: number,
    radius: number,
    r: number,
    g: number,
    b: number,
    maxAlpha: number,
  ): void {
    const minX = Math.max(0, Math.floor(cx - radius));
    const maxX = Math.min(this.width - 1, Math.ceil(cx + radius));
    const minY = Math.max(0, Math.floor(cy - radius));
    const maxY = Math.min(this.height - 1, Math.ceil(cy + radius));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dist = Math.hypot(x - cx, y - cy) / Math.max(1, radius);
        if (dist >= 1) continue;
        const falloff = (1 - dist) * (1 - dist);
        this.blendPixel(x, y, r, g, b, maxAlpha * falloff);
      }
    }
  }

  drawSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    r: number,
    g: number,
    b: number,
    a = 255,
    rimHighlight = true,
  ): void {
    const steps = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      this.fillEllipse(px, py, radius, radius, r, g, b, a, rimHighlight ? 0.28 : 0.08);
    }
  }
}

async function encodeCanvasSprite(params: {
  canvas: PixelCanvas;
  relativePath: string;
  kind: StandeeSpriteKind;
  frameCount: number;
  worldHeightMeters: number;
  worldWidthMeters: number;
  attribution: string;
}): Promise<SynthesizedDemoSprite> {
  const pngBuf = await sharp(params.canvas.data, {
    raw: { width: params.canvas.width, height: params.canvas.height, channels: 4 },
  })
    .png()
    .toBuffer();

  const encoded = await encodeStandeeSpriteWebp(pngBuf, {
    kind: params.kind,
    frameCount: params.frameCount,
  });

  const visual: StandeeVisual = {
    kind: encoded.kind,
    relativePath: params.relativePath,
    widthPx: encoded.widthPx,
    heightPx: encoded.heightPx,
    byteLength: encoded.byteLength,
    sha256: encoded.sha256,
    frameCount: encoded.frameCount,
    worldHeightMeters: params.worldHeightMeters,
    worldWidthMeters: params.worldWidthMeters,
    premultipliedAlpha: false,
    provenance: {
      license: 'MIT',
      commercialUseAllowed: true,
      generatorId: 'charter-living-demo-synth',
      createdAt: LIVING_DEMO_FIXED_TIMESTAMP,
      attribution: params.attribution,
    },
  };

  return {
    relativePath: params.relativePath,
    buffer: encoded.buffer,
    visual,
  };
}

function paintCharacterSilhouette(config: {
  robeRgb: [number, number, number];
  mantleRgb: [number, number, number];
  accentRgb: [number, number, number];
  skinRgb: [number, number, number];
  eyeRgb: [number, number, number];
  propKind: 'lantern-book' | 'oak-staff' | 'censer-blade' | 'iron-halberd';
  helm?: boolean;
}): PixelCanvas {
  // Hi-res 256x384 painterly silhouette with grounded boots flush to y = 383
  const c = new PixelCanvas(256, 384);
  const cx = 128;
  // Soft contact shadow flush at bottom edge
  c.fillEllipse(cx, 378, 66, 6, 10, 12, 20, 165, 0.04);
  // Boots seated flush at y = 383
  c.fillRect(cx - 34, 348, 24, 36, 46, 38, 34, 255);
  c.fillRect(cx + 10, 348, 24, 36, 46, 38, 34, 255);
  c.fillRect(cx - 36, 376, 28, 8, 66, 54, 46, 255);
  c.fillRect(cx + 8, 376, 28, 8, 66, 54, 46, 255);
  // Draped lower robe / armored skirt with painter fold shading
  c.fillTrapezoid(cx, 184, 366, 38, 66, ...config.robeRgb, 255);
  // Subtle warm rim-light trim along robe hem
  c.fillRect(cx - 60, 358, 120, 5, Math.min(255, config.accentRgb[0] * 0.85), Math.min(255, config.accentRgb[1] * 0.85), Math.min(255, config.accentRgb[2] * 0.85), 220);
  // Central tabard / stole accent
  c.fillTrapezoid(cx, 152, 342, 18, 26, ...config.accentRgb, 255);
  // Shoulders & layered mantle
  c.fillTrapezoid(cx, 108, 198, 34, 58, ...config.mantleRgb, 255);
  // Leather sash & brass clasp
  c.fillRect(cx - 42, 200, 84, 13, 62, 46, 34, 255);
  c.fillRect(cx - 9, 198, 18, 17, 218, 178, 92, 255);
  c.fillRect(cx - 5, 202, 10, 9, 136, 102, 46, 255);

  if (config.helm) {
    // Tall iron greathelm, crest ridge & glowing visor slit
    c.fillTrapezoid(cx, 34, 110, 28, 38, 128, 136, 152, 255);
    c.fillRect(cx - 5, 28, 10, 76, 176, 184, 200, 255);
    c.fillRect(cx - 24, 68, 48, 9, 20, 22, 28, 255);
    c.fillGlow(cx, 72, 24, config.eyeRgb[0], config.eyeRgb[1], config.eyeRgb[2], 130);
    c.fillRect(cx - 16, 70, 32, 5, ...config.eyeRgb, 255);
    // Riveted shoulder pauldrons
    c.fillEllipse(cx - 52, 128, 24, 19, 140, 148, 164, 255, 0.3);
    c.fillEllipse(cx + 52, 128, 24, 19, 140, 148, 164, 255, 0.3);
    c.fillEllipse(cx - 58, 124, 4, 4, 206, 176, 104, 255);
    c.fillEllipse(cx + 58, 124, 4, 4, 206, 176, 104, 255);
  } else {
    // Draped hood / veil + expressive face & rim light
    c.fillEllipse(cx, 72, 38, 44, ...config.mantleRgb, 255, 0.28);
    c.fillEllipse(cx, 75, 23, 28, ...config.skinRgb, 255, 0.22);
    c.fillRect(cx - 11, 72, 7, 5, ...config.eyeRgb, 255);
    c.fillRect(cx + 4, 72, 7, 5, ...config.eyeRgb, 255);
    // Subtle collar clasp
    c.fillEllipse(cx, 114, 7, 6, 212, 174, 88, 255);
  }

  // Distinct recognizable signature prop per character
  if (config.propKind === 'lantern-book') {
    c.fillRect(cx - 46, 170, 30, 38, 124, 66, 44, 255);
    c.fillRect(cx - 41, 175, 20, 28, 224, 196, 134, 255);
    c.fillGlow(cx + 50, 198, 42, 255, 192, 86, 180);
    c.fillRect(cx + 40, 180, 20, 34, 68, 56, 48, 255);
    c.fillRect(cx + 44, 185, 12, 24, 255, 218, 122, 255);
  } else if (config.propKind === 'oak-staff') {
    c.drawSegment(cx + 54, 58, cx + 52, 379, 6, 122, 84, 50, 255);
    c.fillGlow(cx + 54, 64, 34, 248, 196, 98, 185);
    c.fillEllipse(cx + 54, 64, 13, 13, 252, 216, 126, 255);
    c.fillEllipse(cx - 48, 192, 22, 26, 98, 110, 130, 255);
  } else if (config.propKind === 'censer-blade') {
    c.drawSegment(cx + 46, 160, cx + 50, 232, 5, 176, 184, 202, 255);
    c.fillTrapezoid(cx + 46, 128, 164, 2, 11, 214, 222, 236, 255);
    c.drawSegment(cx - 42, 172, cx - 48, 218, 2.5, 116, 124, 120, 255);
    c.fillGlow(cx - 48, 222, 38, 142, 224, 182, 165);
    c.fillEllipse(cx - 48, 222, 15, 17, 102, 118, 112, 255);
  } else if (config.propKind === 'iron-halberd') {
    c.drawSegment(cx + 56, 30, cx + 56, 379, 5.5, 92, 76, 64, 255);
    c.fillTrapezoid(cx + 56, 8, 52, 3, 14, 196, 204, 218, 255);
    c.fillTrapezoid(cx + 34, 54, 102, 24, 10, 178, 188, 204, 255);
    c.fillRect(cx + 50, 50, 12, 8, 210, 172, 86, 255);
  }

  return c;
}

function paintLanternPedestalStrip(): PixelCanvas {
  // 2-frame 512x256 (256x256/frame) freestanding wrought-iron & carved dark-oak Reliquary Stand
  // Grounded oak/iron feet flush to y = 255 — zero grey stone block duplicating 3DGS walls
  const c = new PixelCanvas(512, 256);
  for (let f = 0; f < 2; f++) {
    const ox = f * 256;
    const cx = ox + 128;
    // Ground contact shadow flush at bottom edge
    c.fillEllipse(cx, 251, 74, 5, 10, 12, 20, 165, 0.04);
    // Back splayed oak legs
    c.drawSegment(cx - 46, 148, cx - 56, 248, 6.5, 72, 48, 34, 255);
    c.drawSegment(cx + 46, 148, cx + 56, 248, 6.5, 72, 48, 34, 255);
    // Lower oak stretcher shelf + wrought-iron corner brackets
    c.fillRect(cx - 58, 206, 116, 11, 88, 58, 40, 255);
    c.fillRect(cx - 60, 204, 120, 4, 134, 106, 72, 255);
    // Front carved dark-oak legs seated flush on iron shoes at y = 255
    c.drawSegment(cx - 56, 142, cx - 64, 249, 8, 96, 64, 42, 255);
    c.drawSegment(cx + 56, 142, cx + 64, 249, 8, 96, 64, 42, 255);
    c.fillRect(cx - 72, 245, 20, 11, 118, 102, 84, 255);
    c.fillRect(cx + 52, 245, 20, 11, 118, 102, 84, 255);
    // Carved oak tabletop & bevelled lip
    c.fillRect(cx - 74, 132, 148, 15, 108, 72, 46, 255);
    c.fillRect(cx - 78, 126, 156, 8, 142, 98, 62, 255);
    // Iron-banded oak reliquary chest
    c.fillRect(cx - 52, 84, 104, 46, 84, 54, 38, 255);
    // Vertical iron straps & rivets
    for (const sx of [-38, 30]) {
      c.fillRect(cx + sx, 84, 8, 46, 72, 76, 86, 255);
      c.fillEllipse(cx + sx + 4, 94, 2.5, 2.5, 198, 166, 96, 255);
      c.fillEllipse(cx + sx + 4, 118, 2.5, 2.5, 198, 166, 96, 255);
    }
    if (f === 0) {
      // Closed chest lid + brass lockplate + warm glowing wrought-iron lantern perched atop + golden key
      c.fillRect(cx - 56, 74, 112, 13, 102, 68, 46, 255);
      c.fillRect(cx - 56, 74, 112, 4, 152, 122, 82, 255);
      c.fillRect(cx - 10, 88, 20, 22, 224, 180, 78, 255);
      c.fillRect(cx - 3, 95, 6, 10, 44, 32, 22, 255);
      // Warm amber lantern resting on top of chest
      c.fillGlow(cx, 48, 48, 255, 194, 82, 190);
      c.fillTrapezoid(cx, 16, 30, 6, 20, 68, 64, 62, 255);
      c.fillRect(cx - 18, 30, 36, 42, 58, 54, 52, 255);
      c.fillRect(cx - 12, 34, 24, 32, 255, 218, 120, 255);
      c.fillRect(cx - 2, 34, 4, 32, 62, 54, 48, 255);
      // Hanging golden Nave Key on right side
      c.fillEllipse(cx + 62, 148, 7, 7, 238, 194, 84, 255);
      c.fillRect(cx + 60, 154, 4, 18, 238, 194, 84, 255);
      c.fillRect(cx + 64, 164, 6, 4, 238, 194, 84, 255);
    } else {
      // Opened chest lid lifted back + radiant sanctified glow spilling out
      c.fillRect(cx - 56, 52, 112, 14, 114, 78, 52, 255);
      c.fillRect(cx - 56, 52, 112, 4, 164, 132, 88, 255);
      c.fillGlow(cx, 78, 56, 255, 224, 126, 210);
      c.fillRect(cx - 42, 76, 84, 16, 255, 228, 146, 255);
    }
  }
  return c;
}

function paintCourtyardBrazierStrip(): PixelCanvas {
  // 2-frame 512x256 (256x256/frame) sculpted three-legged wrought-iron & hammered-bronze Vigil Brazier
  const c = new PixelCanvas(512, 256);
  for (let f = 0; f < 2; f++) {
    const ox = f * 256;
    const cx = ox + 128;
    // Ground contact shadow flush at y = 255
    c.fillEllipse(cx, 251, 70, 5, 10, 12, 20, 165, 0.04);
    // Center rear leg + bronze foot flush to y = 255
    c.drawSegment(cx, 152, cx, 249, 7, 62, 66, 76, 255);
    c.fillRect(cx - 10, 245, 20, 11, 134, 112, 84, 255);
    // Sculpted curved left & right tripod legs seated flush at y = 255
    c.drawSegment(cx - 24, 144, cx - 50, 198, 8, 76, 80, 92, 255);
    c.drawSegment(cx - 50, 198, cx - 64, 249, 8.5, 86, 88, 100, 255);
    c.drawSegment(cx + 24, 144, cx + 50, 198, 8, 76, 80, 92, 255);
    c.drawSegment(cx + 50, 198, cx + 64, 249, 8.5, 86, 88, 100, 255);
    // Warm bronze specular edge strokes along legs so unlit frame pops against dark stone
    c.drawSegment(cx - 52, 198, cx - 66, 246, 2.5, 168, 138, 96, 235);
    c.drawSegment(cx + 52, 198, cx + 66, 246, 2.5, 168, 138, 96, 235);
    // Flared bronze tripod scroll feet flush at y = 255
    c.fillRect(cx - 76, 244, 24, 12, 152, 124, 86, 255);
    c.fillRect(cx + 52, 244, 24, 12, 152, 124, 86, 255);
    // Mid-height riveted bronze bracing ring
    c.fillRect(cx - 48, 192, 96, 10, 148, 118, 78, 255);
    c.fillRect(cx - 48, 192, 96, 3, 196, 162, 112, 255);
    // Upper collar ring beneath bowl
    c.fillRect(cx - 32, 146, 64, 10, 154, 124, 82, 255);
    // Fluted wrought-iron fire bowl with hammered bronze rim & rivets
    c.fillTrapezoid(cx, 102, 152, 66, 34, 82, 86, 98, 255);
    c.fillRect(cx - 68, 98, 136, 10, 178, 142, 90, 255);
    c.fillRect(cx - 68, 98, 136, 3, 218, 184, 126, 255);
    for (const rx of [-46, -22, 0, 22, 46]) {
      c.fillEllipse(cx + rx, 118, 3.5, 3.5, 194, 158, 98, 255);
    }
    c.fillEllipse(cx, 104, 58, 11, 44, 44, 52, 255);
    if (f === 0) {
      // Unlit mounded charcoal + faint metallic ash glint
      c.fillEllipse(cx, 99, 42, 10, 50, 48, 56, 255);
      c.fillEllipse(cx - 12, 96, 14, 5, 76, 74, 84, 220);
      c.fillEllipse(cx + 14, 98, 12, 4, 86, 78, 72, 210);
    } else {
      // Layered blazing amber-gold fire + rising sparks + warm bounce on rim
      c.fillGlow(cx, 72, 74, 255, 152, 48, 220);
      c.fillTrapezoid(cx, 24, 102, 8, 44, 248, 120, 32, 255);
      c.fillTrapezoid(cx - 16, 44, 100, 5, 24, 252, 152, 44, 240);
      c.fillTrapezoid(cx + 16, 48, 100, 5, 22, 252, 144, 38, 240);
      c.fillTrapezoid(cx, 44, 102, 5, 28, 255, 218, 92, 255);
      c.fillEllipse(cx - 26, 36, 5, 5, 255, 236, 154, 245);
      c.fillEllipse(cx + 28, 42, 4.5, 4.5, 255, 216, 118, 240);
      c.fillEllipse(cx - 8, 18, 4, 4, 255, 242, 178, 230);
    }
  }
  return c;
}

function paintAltarLedgerStrip(): PixelCanvas {
  // 2-frame 512x256 (256x256/frame) freestanding carved dark-oak & brass Vesper Lectern
  // Replaces grey stone block so it harmonizes beside the real 3DGS sanctuary altar!
  const c = new PixelCanvas(512, 256);
  for (let f = 0; f < 2; f++) {
    const ox = f * 256;
    const cx = ox + 128;
    // Contact shadow flush at bottom edge
    c.fillEllipse(cx, 251, 74, 5, 14, 10, 14, 165, 0.04);
    // Stepped carved dark-oak base & brass corner feet seated flush at y = 255
    c.fillRect(cx - 66, 238, 132, 18, 86, 56, 38, 255);
    c.fillRect(cx - 72, 246, 20, 10, 188, 152, 78, 255);
    c.fillRect(cx + 52, 246, 20, 10, 188, 152, 78, 255);
    c.fillRect(cx - 52, 224, 104, 16, 104, 68, 46, 255);
    // Fluted dark-oak central lectern column + turned brass collar rings
    c.fillTrapezoid(cx, 126, 226, 22, 30, 94, 62, 42, 255);
    c.fillRect(cx - 28, 198, 56, 9, 196, 158, 78, 255);
    c.fillRect(cx - 26, 142, 52, 9, 196, 158, 78, 255);
    // Angled carved oak reading desk
    c.fillTrapezoid(cx, 96, 132, 76, 62, 114, 76, 50, 255);
    c.fillRect(cx - 78, 124, 156, 10, 144, 102, 64, 255);
    // Crimson velvet runner draped down the lectern front with gold fringe
    c.fillRect(cx - 34, 124, 68, 76, 144, 34, 44, 255);
    c.fillRect(cx - 34, 196, 68, 7, 218, 178, 82, 255);
    c.fillRect(cx - 28, 128, 4, 66, 204, 164, 74, 220);
    c.fillRect(cx + 24, 128, 4, 66, 204, 164, 74, 220);
    // Twin brass candle sconces on sculpted side arms
    for (const side of [-1, 1]) {
      const sx = cx + side * 66;
      c.drawSegment(cx + side * 44, 120, sx, 106, 3.5, 194, 158, 76, 255);
      c.fillRect(sx - 6, 70, 12, 38, 226, 212, 184, 255);
      c.fillRect(sx - 9, 102, 18, 7, 198, 162, 78, 255);
      c.fillGlow(sx, 60, f === 1 ? 34 : 22, 255, 206, 98, f === 1 ? 215 : 135);
      c.fillEllipse(sx, 62, 5.5, 9.5, 255, 234, 146, 255);
    }
    if (f === 0) {
      // Sealed leather codex + scarlet wax seal & brass corners
      c.fillRect(cx - 36, 74, 72, 42, 76, 46, 36, 255);
      c.fillRect(cx - 36, 74, 72, 5, 128, 86, 62, 255);
      c.fillRect(cx - 36, 112, 72, 4, 188, 152, 76, 255);
      c.fillEllipse(cx, 95, 10, 10, 192, 42, 48, 255);
      c.fillEllipse(cx, 95, 5, 5, 232, 182, 92, 240);
    } else {
      // Revealed illuminated Abbot's Charter parchment + warm golden sigil glow
      c.fillGlow(cx, 84, 52, 248, 214, 124, 195);
      c.fillRect(cx - 46, 66, 92, 48, 242, 226, 182, 255);
      c.fillRect(cx - 46, 66, 92, 4, 212, 174, 86, 255);
      c.fillRect(cx - 30, 77, 60, 5, 128, 92, 48, 255);
      c.fillRect(cx - 30, 88, 48, 5, 128, 92, 48, 255);
      c.fillRect(cx - 30, 99, 36, 4, 128, 92, 48, 255);
      c.fillEllipse(cx + 26, 98, 8, 8, 218, 170, 62, 255);
    }
  }
  return c;
}

/**
 * Builds *The Chapel Threshold* Living Showcase (`charter-worlds init <dir> --demo --living`):
 * - 3 procedural thin-surfel 3DGS `.spz` v3 rooms (`cloister-courtyard`, `chapel-nave`, `crypt-threshold`) + 2D `crypt-threshold` anchor fallback
 * - 4 synthesized MIT WebP character standees + 3 synthesized MIT 2-frame `prop-strip` WebP sheets (0 B git/npm bloat)
 * - Full Phase 10–12 Living Worlds RPG: quests (`charter.quest.reconcile`), 5-slot equipment (`effectiveStat()`),
 *   consumables, `campaign-memory` witness attitudes, deterministic `@mcptoolshop/roll` skill check,
 *   tactical combat + defeat rewind, peaceful parley (`pacify-hostile`), Kokoro `voiceId` + `{emotion}` tags
 *   (0 unbaked `voiceStems` -> 0 HTTP 404s), and 0 errors / 0 warnings on `auditTownReachability()`.
 */
export async function buildLivingDemoAssets(): Promise<BuiltLivingDemoAssets> {
  const { spz: courtyardSpz, cloud: courtyardDecoded } = generateDemoCourtyardSpz(2026);
  const { spz: naveSpz, cloud: naveDecoded } = generateDemoNaveSpz(42);
  const { spz: cryptSpz, cloud: cryptDecoded } = generateDemoCryptSpz(77);
  const cryptAnchor = await generateSyntheticCryptAnchorJpeg(20_000);

  const [
    maraSprite,
    anselmSprite,
    acolyteSprite,
    sentinelSprite,
    lanternSprite,
    brazierSprite,
    altarSprite,
  ] = await Promise.all([
    encodeCanvasSprite({
      canvas: paintCharacterSilhouette({
        robeRgb: [62, 74, 108],
        mantleRgb: [176, 184, 202],
        accentRgb: [198, 162, 86],
        skinRgb: [224, 194, 168],
        eyeRgb: [46, 54, 74],
        propKind: 'lantern-book',
      }),
      relativePath: 'sprites/sister-mara.webp',
      kind: 'cutout-1dir',
      frameCount: 1,
      worldHeightMeters: 1.68,
      worldWidthMeters: 0.72,
      attribution: 'Procedural MIT Sister Mara standee generated by Charter Worlds',
    }),
    encodeCanvasSprite({
      canvas: paintCharacterSilhouette({
        robeRgb: [118, 76, 52],
        mantleRgb: [148, 102, 64],
        accentRgb: [212, 174, 96],
        skinRgb: [216, 184, 156],
        eyeRgb: [52, 46, 42],
        propKind: 'oak-staff',
      }),
      relativePath: 'sprites/brother-anselm.webp',
      kind: 'cutout-1dir',
      frameCount: 1,
      worldHeightMeters: 1.76,
      worldWidthMeters: 0.76,
      attribution: 'Procedural MIT Brother Anselm standee generated by Charter Worlds',
    }),
    encodeCanvasSprite({
      canvas: paintCharacterSilhouette({
        robeRgb: [74, 62, 88],
        mantleRgb: [96, 84, 114],
        accentRgb: [122, 168, 146],
        skinRgb: [164, 172, 168],
        eyeRgb: [164, 242, 204],
        propKind: 'censer-blade',
      }),
      relativePath: 'sprites/hollow-acolyte.webp',
      kind: 'cutout-1dir',
      frameCount: 1,
      worldHeightMeters: 1.72,
      worldWidthMeters: 0.74,
      attribution: 'Procedural MIT Hollow Acolyte standee generated by Charter Worlds',
    }),
    encodeCanvasSprite({
      canvas: paintCharacterSilhouette({
        robeRgb: [78, 84, 96],
        mantleRgb: [112, 120, 134],
        accentRgb: [154, 42, 48],
        skinRgb: [120, 126, 136],
        eyeRgb: [255, 186, 78],
        propKind: 'iron-halberd',
        helm: true,
      }),
      relativePath: 'sprites/oathbound-sentinel.webp',
      kind: 'cutout-1dir',
      frameCount: 1,
      worldHeightMeters: 1.92,
      worldWidthMeters: 0.84,
      attribution: 'Procedural MIT Oathbound Sentinel standee generated by Charter Worlds',
    }),
    encodeCanvasSprite({
      canvas: paintLanternPedestalStrip(),
      relativePath: 'sprites/lantern-pedestal.webp',
      kind: 'prop-strip',
      frameCount: 2,
      worldHeightMeters: 0.92,
      worldWidthMeters: 0.72,
      attribution: 'Procedural MIT 2-frame Lantern Pedestal prop-strip generated by Charter Worlds',
    }),
    encodeCanvasSprite({
      canvas: paintCourtyardBrazierStrip(),
      relativePath: 'sprites/courtyard-brazier.webp',
      kind: 'prop-strip',
      frameCount: 2,
      worldHeightMeters: 1.02,
      worldWidthMeters: 0.74,
      attribution: 'Procedural MIT 2-frame Courtyard Brazier prop-strip generated by Charter Worlds',
    }),
    encodeCanvasSprite({
      canvas: paintAltarLedgerStrip(),
      relativePath: 'sprites/altar-ledger.webp',
      kind: 'prop-strip',
      frameCount: 2,
      worldHeightMeters: 1.04,
      worldWidthMeters: 0.74,
      attribution: 'Procedural MIT 2-frame Vesper Altar prop-strip generated by Charter Worlds',
    }),
  ]);

  const sprites: SynthesizedDemoSprite[] = [
    maraSprite,
    anselmSprite,
    acolyteSprite,
    sentinelSprite,
    lanternSprite,
    brazierSprite,
    altarSprite,
  ];

  const courtyardSpawnPose = {
    position: [0, 1.6, 3.2] as [number, number, number],
    yawDeg: 0,
    moveRadiusMeters: 4.5,
  };
  const courtyardEntryPoses = {
    'chapel-nave': {
      position: [0, 1.6, -2.5] as [number, number, number],
      yawDeg: 180,
      moveRadiusMeters: 4.5,
    },
  };
  const courtyardPortalAnchors = {
    'courtyard--nave': {
      position: [0, 1.55, -4.25] as [number, number, number],
      label: 'Chapel Archway',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
  };
  const courtyardWalkGrid = extractWalkGrid(courtyardDecoded, {
    spawnPose: courtyardSpawnPose,
    entryPoses: courtyardEntryPoses,
    portalAnchors: courtyardPortalAnchors,
  }).walkGrid;

  const naveSpawnPose = {
    position: [0, 1.6, 3.2] as [number, number, number],
    yawDeg: 0,
    moveRadiusMeters: 4.2,
  };
  const naveEntryPoses = {
    'crypt-threshold': {
      position: [-2.0, 1.6, -2.1] as [number, number, number],
      yawDeg: -140,
      moveRadiusMeters: 4.2,
    },
  };
  const navePortalAnchors = {
    'courtyard--nave': {
      position: [0, 1.5, 4.15] as [number, number, number],
      label: 'Return to Cloister Courtyard',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
    'nave--crypt': {
      position: [-2.6, 1.35, -3.5] as [number, number, number],
      label: 'Descend to Crypt Threshold',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
  };
  const naveWalkGrid = extractWalkGrid(naveDecoded, {
    spawnPose: naveSpawnPose,
    entryPoses: naveEntryPoses,
    portalAnchors: navePortalAnchors,
  }).walkGrid;

  const cryptSpawnPose = {
    position: [0, 1.6, 2.2] as [number, number, number],
    yawDeg: 0,
    moveRadiusMeters: 3.4,
  };
  const cryptEntryPoses = {
    'chapel-nave': {
      position: [0, 1.6, 2.2] as [number, number, number],
      yawDeg: 0,
      moveRadiusMeters: 3.4,
    },
  };
  const cryptPortalAnchors = {
    'nave--crypt': {
      position: [0, 1.5, 3.1] as [number, number, number],
      label: 'Ascend to Chapel Nave',
      triggerRadiusMeters: 0.9,
      walkThroughEnabled: true,
    },
  };
  const cryptWalkGrid = extractWalkGrid(cryptDecoded, {
    spawnPose: cryptSpawnPose,
    entryPoses: cryptEntryPoses,
    portalAnchors: cryptPortalAnchors,
  }).walkGrid;

  const rawProject: WalkWorldProject = {
    schemaVersion: '1.0.0',
    id: LIVING_DEMO_PROJECT_ID,
    name: LIVING_DEMO_PROJECT_NAME,
    genre: 'dark gothic mystery',
    artPresetId: 'storybook-gouache',
    artDirectionPrompt:
      'Hand-painted nocturnal storybook gouache architecture, moonlit damp limestone, warm amber lantern light, zero modern text',
    tones: ['atmospheric', 'mysterious', 'reverent'],
    startingRoomId: 'cloister-courtyard',
    districts: [
      {
        id: 'cloister-grounds',
        name: 'Cloister Grounds',
        moodPrompt: 'quiet moonlit monastic courtyard overlooking a weathered stone chapel',
        architecturePrompt: 'weathered pale limestone arches, flagstones, wrought iron lanterns',
        controllingFaction: 'cloister-order',
        safety: 'tense',
        tags: ['cloister', 'moonlit'],
      },
    ],
    buildings: [
      {
        id: 'old-chapel',
        name: 'Old Cloister Chapel',
        exteriorRoomId: 'cloister-courtyard',
        interiorRoomId: 'chapel-nave',
        entryExitId: 'courtyard--nave',
        facadeVisualPrompt: 'pointed stone archway with bolted oak doors and warm amber rose oculus',
      },
    ],
    hubs: [],
    rooms: [
      {
        id: 'cloister-courtyard',
        name: 'Cloister Courtyard',
        scaleKind: 'courtyard',
        districtId: 'cloister-grounds',
        graphRect: { gridX: 0, gridY: 0, gridWidth: 12, gridHeight: 10 },
        povOpeningClause:
          'First-person POV standing on moonlit cobblestones inside a quiet stone cloister courtyard',
        architectureAndMaterials:
          'Central pale flagstone walk framed by arcaded limestone walls, mossy stone well on the left, cold iron brazier, and a bolted chapel archway ahead with a warm glowing lantern pedestal beside it',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt: 'cool silver moonlight over wet stone with warm amber lantern glow to the right',
          weatherPrompt: 'calm mist drifting low across flagstones',
          foleyAudioCues: [
            'gentle night breeze through cypress needles',
            'soft footsteps across damp courtyard flagstones',
          ],
        },
        landmarks: [
          {
            id: 'cloister-well',
            name: 'Mossy Cloister Well',
            visualPrompt: 'circular weathered limestone well with peaked timber canopy to the left',
            distanceHint: 'midground',
          },
          {
            id: 'chapel-arch-landmark',
            name: 'Chapel Archway',
            visualPrompt: 'tall pointed stone archway with iron-banded oak doors straight ahead',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'sister-mara',
            name: 'Sister Mara',
            role: 'npc',
            appearancePrompt: 'monastic keeper in a slate-indigo habit and silver veil holding a brass lantern',
            waitForTrigger: true,
            greetingDialogue: 'The Oathbound Sentinel guards the crypt steps within the nave.',
            engineEntityId: 'sister-mara',
            dialogueId: 'dlg-sister-mara',
            faction: 'cloister-order',
            aiProfile: 'passive',
            combatStats: { maxHp: 14, maxStamina: 6, might: 2, agility: 3, will: 5 },
          },
          {
            id: 'brother-anselm',
            name: 'Brother Anselm',
            role: 'companion',
            appearancePrompt: 'weathered friar in a russet cloak leaning on a carved oak lantern staff',
            waitForTrigger: true,
            greetingDialogue: 'Light the courtyard brazier and show me the Votive Seal — I will walk with you.',
            engineEntityId: 'brother-anselm',
            dialogueId: 'dlg-brother-anselm',
            faction: 'player-party',
            aiProfile: 'follower',
            combatStats: { maxHp: 14, maxStamina: 6, might: 2, agility: 3, will: 4 },
          },
        ],
        interactables: [
          {
            id: 'lantern-pedestal',
            name: 'Lantern Pedestal',
            visualPrompt: 'carved stone pedestal bearing an iron reliquary and warm wrought-iron lantern',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Lantern Pedestal',
            inspectText:
              'Inside the iron reliquary rest the Nave Key, a Sanctified Lantern (+2 Will), two Monastery Tonics (+6 HP), and the Votive Seal.',
            iconKind: 'key',
          },
          {
            id: 'courtyard-brazier',
            name: 'Courtyard Brazier',
            visualPrompt: 'wrought-iron vigil brazier standing cold on the western flagstones',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Courtyard Brazier',
            inspectText:
              'The cold iron bowl awaits a sanctified flame to wake the cloister watch.',
            iconKind: 'inspect',
          },
        ],
        neural: {
          bakedSplat: {
            relativePath: 'splats/cloister-courtyard.spz',
            format: 'spz',
            byteLength: courtyardSpz.byteLength,
            sha256: sha256Hex(courtyardSpz),
            gaussianCount: courtyardDecoded.originalCount,
            spawnPose: courtyardSpawnPose,
            entryPoses: courtyardEntryPoses,
            portalAnchors: courtyardPortalAnchors,
            occupantAnchors: {
              'sister-mara': {
                position: [-1.55, 0, 1.1],
                facingYawDeg: 35,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.2,
                dialogueId: 'dlg-sister-mara',
                standeeVisual: maraSprite.visual,
                solid: true,
                label: 'Sister Mara',
              },
              'brother-anselm': {
                position: [1.55, 0, 1.15],
                facingYawDeg: -35,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.2,
                dialogueId: 'dlg-brother-anselm',
                standeeVisual: anselmSprite.visual,
                solid: true,
                label: 'Brother Anselm',
              },
            },
            hotspotAnchors: {
              'lantern-pedestal': {
                position: [1.45, 0, -0.75],
                standeeVisual: lanternSprite.visual,
                propMachine: {
                  initialState: 'closed',
                  states: [
                    {
                      id: 'closed',
                      label: 'Lantern Pedestal (Iron Reliquary)',
                      inspectText:
                        'An iron reliquary rests beside the lantern bail, holding the Nave Key, Sanctified Lantern, two Monastery Tonics, and the Votive Seal.',
                      visible: true,
                      spriteLayerIndex: 0,
                    },
                    {
                      id: 'opened',
                      label: 'Lantern Pedestal (Opened)',
                      inspectText:
                        'The iron reliquary stands open beneath the steady amber lantern. The chapel archway is unlocked.',
                      visible: true,
                      spriteLayerIndex: 1,
                    },
                  ],
                  transitions: [
                    {
                      id: 'open-reliquary',
                      fromState: 'closed',
                      toState: 'opened',
                      actionLabel: 'Take Nave Key & Reliquary Supplies',
                      setsFlags: ['nave_key'],
                      grantsItems: [
                        'sanctified-lantern',
                        'monastery-tonic',
                        'monastery-tonic',
                        'votive-seal',
                      ],
                      narration:
                        'You slip the Nave Key free and gather the Sanctified Lantern (+2 Will), two Monastery Tonics (+6 HP), and the Votive Seal. Open Bag (I) to equip the lantern.',
                    },
                  ],
                },
              },
              'courtyard-brazier': {
                position: [-1.35, 0, -1.45],
                standeeVisual: brazierSprite.visual,
                propMachine: {
                  initialState: 'unlit',
                  states: [
                    {
                      id: 'unlit',
                      label: 'Courtyard Brazier (Unlit)',
                      inspectText:
                        'Cold char fills the wrought-iron vigil brazier. Fetch the Sanctified Lantern from the Lantern Pedestal to kindle it.',
                      visible: true,
                      spriteLayerIndex: 0,
                    },
                    {
                      id: 'lit',
                      label: 'Courtyard Brazier (Blazing)',
                      inspectText:
                        'Warm golden fire dances across the courtyard flagstones. Brother Anselm nods in solemn approval.',
                      visible: true,
                      spriteLayerIndex: 1,
                    },
                  ],
                  transitions: [
                    {
                      id: 'kindle-brazier',
                      fromState: 'unlit',
                      toState: 'lit',
                      actionLabel: 'Kindle Courtyard Brazier',
                      requiresItems: ['sanctified-lantern'],
                      setsFlags: ['brazier_lit'],
                      narration:
                        'You touch the Sanctified Lantern to the cold oil. Amber flame leaps across the cloister stones — speak with Brother Anselm.',
                    },
                  ],
                },
              },
            },
            walkGrid: courtyardWalkGrid,
            atmosphere: {
              exposure: 1.05,
              tint: [0.97, 0.99, 1.05],
              fogColor: [0.05, 0.08, 0.14],
              fogDensity: 0.032,
            },
            provenance: {
              generatorId: 'charter-synthetic-demo',
              bakedAt: LIVING_DEMO_FIXED_TIMESTAMP,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT 3DGS Cloister Courtyard generated by Charter Worlds',
            },
          },
          causalRules: [],
        },
      },
      {
        id: 'chapel-nave',
        name: 'Chapel Nave',
        scaleKind: 'interior-room',
        districtId: 'cloister-grounds',
        graphRect: { gridX: 16, gridY: 0, gridWidth: 12, gridHeight: 10 },
        povOpeningClause:
          'First-person POV stepping into the vaulted limestone Chapel Nave illuminated by twin candle braziers',
        architectureAndMaterials:
          'Weathered dark-oak pews flanking a damp flagstone aisle, moonlight lancet windows along both walls, crimson-draped Vesper Altar ahead, and narrow steps descending left toward the crypt',
        ambient: {
          timeOfDay: 'night',
          lightingPrompt: 'warm golden candle braziers contrasting cool silver moonlight through tall lancets',
          foleyAudioCues: [
            'quiet reverberant stone hall air',
            'soft footsteps along chapel flagstones',
          ],
        },
        landmarks: [
          {
            id: 'rose-window',
            name: 'Pointed Rose Window',
            visualPrompt: 'amber and cobalt stained-glass rose window glowing high behind the stone altar',
            distanceHint: 'far',
          },
        ],
        occupants: [
          {
            id: 'hollow-acolyte',
            name: 'Hollow Acolyte',
            role: 'hostile',
            appearancePrompt: 'tattered ash-violet acolyte clutching a smoking iron censer and curved dagger',
            waitForTrigger: true,
            greetingDialogue: 'The hollow figure hisses from the west aisle, steel gleaming in candlelight.',
            engineEntityId: 'hollow-acolyte',
            faction: 'crypt-wardens',
            aiProfile: 'aggressive',
            engageOnEntry: false,
            combatStats: { maxHp: 9, maxStamina: 6, might: 4, agility: 3, will: 2 },
          },
          {
            id: 'oathbound-sentinel',
            name: 'Oathbound Sentinel',
            role: 'hostile',
            appearancePrompt: 'tall armored iron guardian in a crimson tabard gripping a long steel halberd before the crypt steps',
            waitForTrigger: true,
            greetingDialogue: 'Halt at the north steps. Show the Abbot’s Charter with trusted witness, or prove your claim in steel.',
            engineEntityId: 'oathbound-sentinel',
            dialogueId: 'dlg-oathbound-sentinel',
            faction: 'crypt-wardens',
            aiProfile: 'territorial',
            engageOnEntry: false,
            defeatSetsFlag: 'crypt_sentinel_cleared',
            combatStats: { maxHp: 14, maxStamina: 6, might: 5, agility: 3, will: 4 },
          },
        ],
        interactables: [
          {
            id: 'altar-ledger',
            name: 'Vesper Altar',
            visualPrompt: 'crimson-draped stone altar bearing a wax-sealed sexton ledger between brass candelabras',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Vesper Altar',
            inspectText:
              'A wax-sealed ledger rests upon the Vesper Altar. Focusing your Will (boosted by the Sanctified Lantern) may reveal the Abbot’s hidden Charter.',
            iconKind: 'lore',
          },
        ],
        neural: {
          bakedSplat: {
            relativePath: 'splats/chapel-nave.spz',
            format: 'spz',
            byteLength: naveSpz.byteLength,
            sha256: sha256Hex(naveSpz),
            gaussianCount: naveDecoded.originalCount,
            spawnPose: naveSpawnPose,
            entryPoses: naveEntryPoses,
            portalAnchors: navePortalAnchors,
            occupantAnchors: {
              'hollow-acolyte': {
                position: [1.05, 0, 0.35],
                facingYawDeg: -45,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.2,
                standeeVisual: acolyteSprite.visual,
                solid: true,
                label: 'Hollow Acolyte',
              },
              'oathbound-sentinel': {
                position: [-2.45, 0, -3.1],
                facingYawDeg: 30,
                collisionRadiusMeters: 0.3,
                interactRadiusMeters: 2.4,
                dialogueId: 'dlg-oathbound-sentinel',
                standeeVisual: sentinelSprite.visual,
                solid: true,
                label: 'Oathbound Sentinel',
              },
            },
            hotspotAnchors: {
              'altar-ledger': {
                position: [0.25, 0, -2.85],
                standeeVisual: altarSprite.visual,
                propMachine: {
                  initialState: 'sealed',
                  states: [
                    {
                      id: 'sealed',
                      label: 'Vesper Altar (Sealed Ledger)',
                      inspectText:
                        'The wax-sealed sexton ledger guards a recessed compartment. Equip the Sanctified Lantern (+2 Will) in Bag (I) to steady your reading.',
                      visible: true,
                      spriteLayerIndex: 0,
                    },
                    {
                      id: 'revealed',
                      label: 'Vesper Altar (Charter Revealed)',
                      inspectText:
                        'The brass candelabras flare gently over the unfurled Abbot’s Charter and the recovered Vesper Charm.',
                      visible: true,
                      spriteLayerIndex: 1,
                    },
                  ],
                  transitions: [
                    {
                      id: 'decipher-vesper-altar',
                      fromState: 'sealed',
                      toState: 'revealed',
                      actionLabel: 'Decipher Vesper Altar Ledger (1d20+will vs DC 6)',
                      setsFlags: ['ledger_read'],
                      grantsItems: ['abbots-charter', 'vesper-charm'],
                      skillCheck: {
                        expression: '1d20+will',
                        dc: 6,
                        retryable: true,
                      },
                      narration:
                        'Guided by steady resolve, you lift the false folio and recover the Abbot’s Charter and Vesper Charm (+2 Agility, +1 Will, +2 Stamina).',
                    },
                  ],
                },
              },
            },
            walkGrid: naveWalkGrid,
            atmosphere: {
              exposure: 1.06,
              tint: [1.04, 1.0, 0.95],
              fogColor: [0.08, 0.06, 0.07],
              fogDensity: 0.024,
            },
            provenance: {
              generatorId: 'charter-synthetic-demo',
              bakedAt: LIVING_DEMO_FIXED_TIMESTAMP,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT 3DGS Chapel Nave generated by Charter Worlds',
            },
          },
          causalRules: [],
        },
      },
      {
        id: 'crypt-threshold',
        name: 'Crypt Threshold',
        scaleKind: 'interior-room',
        districtId: 'cloister-grounds',
        graphRect: { gridX: 32, gridY: 0, gridWidth: 12, gridHeight: 10 },
        povOpeningClause:
          'First-person POV descending damp limestone steps into the quiet vaulted Crypt Threshold',
        architectureAndMaterials:
          'Cold blue-slate ashlar archway framing a warm amber hanging lantern and a dark iron-bound reliquary resting on a weathered stone plinth',
        ambient: {
          timeOfDay: 'underground',
          lightingPrompt: 'single warm hanging lantern reflecting off damp slate stonework',
          foleyAudioCues: [
            'slow water drip echoing in stone crypt',
            'cool subterranean draft along damp steps',
          ],
        },
        landmarks: [
          {
            id: 'crypt-arch',
            name: 'Slate Vault Archway',
            visualPrompt: 'beveled blue-slate stone arch framing the recessed reliquary niche',
            distanceHint: 'midground',
          },
        ],
        occupants: [],
        interactables: [
          {
            id: 'sealed-reliquary',
            name: 'Sealed Reliquary',
            visualPrompt: 'iron-bound reliquary chest stamped with an intact lantern wax crest',
            distanceHint: 'midground',
            actionKey: 'KeyE',
            actionLabel: 'Sealed Reliquary',
            inspectText:
              'The iron-bound reliquary rests unbroken beneath the north vault, its three-lantern crest glowing warm in the crypt air. Return to Sister Mara in the Cloister Courtyard for your epilogue.',
            setsFlag: 'reliquary_noted',
            iconKind: 'clue',
          },
        ],
        neural: {
          bakedSplat: {
            relativePath: 'splats/crypt-threshold.spz',
            format: 'spz',
            byteLength: cryptSpz.byteLength,
            sha256: sha256Hex(cryptSpz),
            gaussianCount: cryptDecoded.originalCount,
            spawnPose: cryptSpawnPose,
            entryPoses: cryptEntryPoses,
            portalAnchors: cryptPortalAnchors,
            hotspotAnchors: {
              'sealed-reliquary': {
                position: [0, 1.25, -2.55],
              },
            },
            walkGrid: cryptWalkGrid,
            atmosphere: {
              exposure: 1.04,
              tint: [0.95, 0.98, 1.06],
              fogColor: [0.04, 0.06, 0.11],
              fogDensity: 0.028,
            },
            provenance: {
              generatorId: 'charter-synthetic-demo',
              bakedAt: LIVING_DEMO_FIXED_TIMESTAMP,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT 3DGS Crypt Threshold generated by Charter Worlds',
            },
          },
          canonicalAnchor: {
            relativePath: 'anchors/crypt-threshold.jpg',
            mimeType: 'image/jpeg',
            width: ANCHOR_WIDTH,
            height: ANCHOR_HEIGHT,
            byteLength: cryptAnchor.buffer.byteLength,
            sha256: cryptAnchor.sha256,
            architecturalOnly: true,
            provenance: {
              kind: 'still-pregen',
              providerId: 'charter-synthetic-demo',
              capturedAt: LIVING_DEMO_FIXED_TIMESTAMP,
              synthIdWatermarked: false,
              license: 'MIT',
              commercialUseAllowed: true,
              attribution: 'Procedural MIT raw-RGB Crypt Threshold anchor generated by Charter Worlds',
            },
          },
          causalRules: [],
        },
      },
    ],
    exits: [
      {
        id: 'courtyard--nave',
        fromRoomId: 'cloister-courtyard',
        toRoomId: 'chapel-nave',
        bidirectional: true,
        kind: 'archway',
        visualPortalPrompt: 'pointed limestone archway with bolted iron-banded oak chapel doors',
        transitionLabel: 'Chapel Archway',
        transitionNarration:
          'The Nave Key turns with a heavy iron click. You step through the stone archway into the candlelit Chapel Nave.',
        requiresFlag: 'nave_key',
        lockedMessage:
          'The iron chapel latch is cold and bolted. Inspect the Lantern Pedestal beside the arch.',
      },
      {
        id: 'nave--crypt',
        fromRoomId: 'chapel-nave',
        toRoomId: 'crypt-threshold',
        bidirectional: true,
        kind: 'stairs',
        visualPortalPrompt: 'narrow damp limestone stairs descending beneath the north transept',
        transitionLabel: 'Descend to Crypt Threshold',
        transitionNarration:
          'Cold stone steps wind beneath the north transept into the quiet Crypt Threshold.',
        requiresFlag: 'crypt_sentinel_cleared',
        lockedMessage:
          'The Oathbound Sentinel bars the crypt steps. Parley with the Abbot’s Charter and Brother Anselm’s trust, or confront the Sentinel.',
      },
    ],
    rpg: {
      enabled: true,
      seed: 2026,
      rulesetId: 'standard-v1',
      playerName: 'Warden',
      playerCombatStats: {
        maxHp: 16,
        maxStamina: 8,
        might: 4,
        agility: 4,
        will: 3,
      },
      startingInventory: [],
      startingFlags: [],
      savePersistence: 'opt-in-browser',
      items: [
        {
          id: 'sanctified-lantern',
          name: 'Sanctified Lantern',
          description: 'A consecrated brass storm-lantern that steadies Will (+2) and kindles cloister braziers.',
          unique: true,
          equipment: {
            slot: 'tool',
            rarity: 'uncommon',
            statModifiers: { will: 2 },
          },
        },
        {
          id: 'monastery-tonic',
          name: 'Monastery Tonic',
          description: 'Bitter herbal restorative distilled in the cloister still (+6 HP).',
          stackable: true,
          usable: {
            consumeOnUse: true,
            resourceDeltas: { hp: 6 },
            useText: 'You drink the Monastery Tonic and recover 6 HP.',
          },
        },
        {
          id: 'votive-seal',
          name: 'Votive Seal',
          description: 'Stamped beeswax token entrusted to keepers of the cloister watch.',
          unique: true,
        },
        {
          id: 'wardens-mace',
          name: "Warden's Mace",
          description: 'Flanged iron chapel mace consecrated for defending the cloister (+3 Might).',
          unique: true,
          equipment: {
            slot: 'weapon',
            rarity: 'rare',
            statModifiers: { might: 3 },
          },
        },
        {
          id: 'cloister-hauberk',
          name: 'Cloister Hauberk',
          description: 'Riveted mail tunic worn beneath monastic wool (+4 Max HP).',
          unique: true,
          equipment: {
            slot: 'armor',
            rarity: 'rare',
            resourceModifiers: { maxHp: 4 },
          },
        },
        {
          id: 'abbots-charter',
          name: "Abbot's Charter",
          description: 'Wax-sealed parchment granting peaceful descent beneath the Chapel Nave to trusted wardens.',
          unique: true,
        },
        {
          id: 'vesper-charm',
          name: 'Vesper Charm',
          description: 'Silver bell-charm from the Vesper Altar (+2 Agility, +1 Will, +2 Max Stamina).',
          unique: true,
          equipment: {
            slot: 'trinket',
            rarity: 'rare',
            statModifiers: { agility: 2, will: 1 },
            resourceModifiers: { maxStamina: 2 },
          },
        },
      ],
      dialogues: [
        {
          id: 'dlg-sister-mara',
          speakers: ['sister-mara'],
          entryNodeId: 'greet',
          nodes: {
            greet: {
              id: 'greet',
              speaker: 'Sister Mara',
              voiceId: 'bf_emma',
              effects: [{ type: 'set-flag', params: { key: 'mara_quest_offered', value: true } }],
              text: [
                {
                  text: '{calm} Peace be with you, Warden. The Oathbound Sentinel bars the crypt stairs inside the nave. Gather supplies from the Lantern Pedestal, kindle the brazier for Brother Anselm, and cross the Crypt Threshold.{/calm}',
                  condition: { type: 'not-flag', params: { id: 'reliquary_noted' } },
                },
                {
                  text: '{serious} You have reached the Sealed Reliquary beneath the nave. Tell me how the passage was won.{/serious}',
                  condition: { type: 'has-flag', params: { id: 'reliquary_noted' } },
                },
              ],
              choices: [
                {
                  id: 'report-peaceful',
                  text: 'Report peaceful passage under the Abbot’s Charter',
                  nextNodeId: 'epilogue_peace',
                  condition: { type: 'has-flag', params: { id: 'pacified:oathbound-sentinel' } },
                  effects: [
                    {
                      type: 'adjust-attitude',
                      params: { entityId: 'sister-mara', trust: 0.35, admiration: 0.25 },
                    },
                  ],
                },
                {
                  id: 'report-combat',
                  text: 'Report that the Oathbound Sentinel fell in combat',
                  nextNodeId: 'epilogue_blood',
                  condition: { type: 'has-flag', params: { id: 'slain:oathbound-sentinel' } },
                  effects: [
                    {
                      type: 'adjust-attitude',
                      params: { entityId: 'sister-mara', fear: 0.35, trust: -0.15 },
                    },
                  ],
                },
                {
                  id: 'ask-guidance',
                  text: 'Ask about the Sentinel and the Vesper Altar',
                  nextNodeId: 'guidance',
                },
                {
                  id: 'leave-mara',
                  text: 'Continue the watch',
                  nextNodeId: 'farewell',
                },
              ],
            },
            guidance: {
              id: 'guidance',
              speaker: 'Sister Mara',
              voiceId: 'bf_emma',
              text: '{whisper} Two paths open the crypt stairs: earn Brother Anselm’s trust and decipher the Vesper Altar with the Sanctified Lantern equipped to parley in peace, or arm yourself with Anselm’s mace and confront the Sentinel directly.{/whisper}',
              choices: [
                {
                  id: 'back-greet',
                  text: 'Return',
                  nextNodeId: 'greet',
                },
              ],
            },
            epilogue_peace: {
              id: 'epilogue_peace',
              speaker: 'Sister Mara',
              voiceId: 'bf_emma',
              text: [
                {
                  text: '{happy} Not a drop of blood spilled upon the chapel flags! Brother Anselm vouches for your restraint, the Sentinel keeps watch in peace, and the cloister remembers mercy above iron.{/happy}',
                  condition: { type: 'has-flag', params: { id: 'reliquary_noted' } },
                },
                {
                  text: '{happy} The Sentinel stands down in peace — descend to the Sealed Reliquary in the Crypt Threshold whenever you are ready.{/happy}',
                  condition: { type: 'not-flag', params: { id: 'reliquary_noted' } },
                },
              ],
            },
            epilogue_blood: {
              id: 'epilogue_blood',
              speaker: 'Sister Mara',
              voiceId: 'bf_emma',
              text: [
                {
                  text: '{serious} Brother Anselm returned pale from the nave — steel rang where hymns should hold. The Sealed Reliquary is accounted for, yet the cloister will long remember the bloodshed.{/serious}',
                  condition: { type: 'has-flag', params: { id: 'reliquary_noted' } },
                },
                {
                  text: '{serious} The Sentinel has fallen by steel. Descend and inspect the Sealed Reliquary before the nave grows colder.{/serious}',
                  condition: { type: 'not-flag', params: { id: 'reliquary_noted' } },
                },
              ],
            },
            farewell: {
              id: 'farewell',
              speaker: 'Sister Mara',
              voiceId: 'bf_emma',
              text: '{calm} Keep your lantern bright, Warden.{/calm}',
            },
          },
        },
        {
          id: 'dlg-brother-anselm',
          speakers: ['brother-anselm'],
          entryNodeId: 'greet',
          nodes: {
            greet: {
              id: 'greet',
              speaker: 'Brother Anselm',
              voiceId: 'bm_george',
              text: '{calm} The night mist sits heavy on these stones. Kindle the Courtyard Brazier or present the Votive Seal from the Lantern Pedestal, and I will stand witness beside you inside the nave.{/calm}',
              choices: [
                {
                  id: 'present-votive-seal',
                  text: 'Present the Votive Seal and vow to guard the cloister',
                  nextNodeId: 'blessed',
                  condition: { type: 'has-item', params: { id: 'votive-seal' } },
                  maxPurchases: 1,
                  effects: [
                    { type: 'remove-item', params: { itemId: 'votive-seal', count: 1 } },
                    {
                      type: 'adjust-attitude',
                      params: { entityId: 'brother-anselm', trust: 0.3, familiarity: 0.25 },
                    },
                    { type: 'give-item', params: { itemId: 'wardens-mace', count: 1 } },
                    { type: 'give-item', params: { itemId: 'cloister-hauberk', count: 1 } },
                  ],
                },
                {
                  id: 'witness-brazier',
                  text: 'Point to the lit Courtyard Brazier',
                  nextNodeId: 'brazier_praise',
                  condition: { type: 'has-flag', params: { id: 'brazier_lit' } },
                  maxPurchases: 1,
                  effects: [
                    {
                      type: 'adjust-attitude',
                      params: { entityId: 'brother-anselm', trust: 0.15, admiration: 0.15 },
                    },
                  ],
                },
                {
                  id: 'leave-anselm',
                  text: 'Walk with me when I enter the nave',
                  nextNodeId: 'farewell',
                },
              ],
            },
            blessed: {
              id: 'blessed',
              speaker: 'Brother Anselm',
              voiceId: 'bm_george',
              text: "{happy} You bear the Votive Seal with steady hands. Take the Warden's Mace (+3 Might) and Cloister Hauberk (+4 Max HP) — equip them in Bag (I), and my word will vouch for you before the Sentinel.{/happy}",
            },
            brazier_praise: {
              id: 'brazier_praise',
              speaker: 'Brother Anselm',
              voiceId: 'bm_george',
              text: '{happy} The vigil fire burns again! The Order sees your faith — you have earned my trust.{/happy}',
            },
            farewell: {
              id: 'farewell',
              speaker: 'Brother Anselm',
              voiceId: 'bm_george',
              text: '{calm} Step into the nave whenever you are ready; I follow at your shoulder.{/calm}',
            },
          },
        },
        {
          id: 'dlg-oathbound-sentinel',
          speakers: ['oathbound-sentinel'],
          entryNodeId: 'challenge',
          nodes: {
            challenge: {
              id: 'challenge',
              speaker: 'Oathbound Sentinel',
              voiceId: 'am_fenrir',
              text: [
                {
                  text: '{serious} Halt before the north steps! None descend to the Crypt Threshold without the Abbot’s Charter and trusted witness — or victory in trial of iron.{/serious}',
                  condition: { type: 'not-flag', params: { id: 'pacified:oathbound-sentinel' } },
                },
                {
                  text: '{calm} The Abbot’s Charter holds, Warden. The steps to the Crypt Threshold lie open to you in peace.{/calm}',
                  condition: { type: 'has-flag', params: { id: 'pacified:oathbound-sentinel' } },
                },
              ],
              choices: [
                {
                  id: 'present-charter',
                  text: "Present the Abbot's Charter",
                  nextNodeId: 'charter_check',
                  condition: { type: 'has-item', params: { id: 'abbots-charter' } },
                },
                {
                  id: 'draw-weapon',
                  text: 'Draw weapon — [Confront]',
                  nextNodeId: 'fight',
                  condition: { type: 'not-flag', params: { id: 'pacified:oathbound-sentinel' } },
                  effects: [
                    { type: 'start-encounter', params: { targetId: 'oathbound-sentinel' } },
                  ],
                },
                {
                  id: 'step-back',
                  text: 'Step back from the crypt stairs',
                  nextNodeId: 'withdraw',
                },
              ],
            },
            charter_check: {
              id: 'charter_check',
              speaker: 'Oathbound Sentinel',
              voiceId: 'am_fenrir',
              text: '{serious} The wax seal is genuine, yet parchment alone is easily stolen. Will Brother Anselm vouch for your trust with the Order?{/serious}',
              choices: [
                {
                  id: 'invoke-charter',
                  text: "Invoke the Abbot's Charter (Trust >= 0.25 with Brother Anselm)",
                  nextNodeId: 'parley_passed',
                  condition: {
                    type: 'min-trust',
                    params: { entityId: 'brother-anselm', value: 0.25 },
                  },
                  effects: [
                    { type: 'pacify-hostile', params: { entityId: 'oathbound-sentinel' } },
                    { type: 'set-flag', params: { key: 'crypt_sentinel_cleared', value: true } },
                    { type: 'set-flag', params: { key: 'crypt_pass_peaceful', value: true } },
                  ],
                },
                {
                  id: 'confront-from-charter',
                  text: 'Settle this by steel instead — [Confront]',
                  nextNodeId: 'fight',
                  effects: [
                    { type: 'start-encounter', params: { targetId: 'oathbound-sentinel' } },
                  ],
                },
                {
                  id: 'return-challenge',
                  text: 'Withdraw and earn Brother Anselm’s trust first',
                  nextNodeId: 'challenge',
                },
              ],
            },
            parley_passed: {
              id: 'parley_passed',
              speaker: 'Oathbound Sentinel',
              voiceId: 'am_fenrir',
              text: '{calm} Brother Anselm’s witness suffices. I lower my halberd — descend to the Crypt Threshold in peace, Warden.{/calm}',
            },
            fight: {
              id: 'fight',
              speaker: 'Oathbound Sentinel',
              voiceId: 'am_fenrir',
              text: '{urgent} Then prove your right to the crypt in iron!{/urgent}',
            },
            withdraw: {
              id: 'withdraw',
              speaker: 'Oathbound Sentinel',
              voiceId: 'am_fenrir',
              text: '{serious} My vigil endures.{/serious}',
            },
          },
        },
      ],
      quests: [
        {
          id: 'cross-crypt-threshold',
          name: 'Cross the Crypt Threshold',
          description:
            'Unlock the Chapel Archway, resolve the Oathbound Sentinel by tactical combat or peaceful parley, and inspect the Sealed Reliquary in the Crypt Threshold.',
          triggers: [
            {
              event: 'flag-set',
              params: { flag: 'mara_quest_offered' },
              effect: { type: 'offer', params: {} },
            },
          ],
          stages: [
            {
              id: 'unlock-nave',
              name: 'Unlock the Chapel Archway',
              objectives: [
                'Retrieve the Nave Key and supplies from the Lantern Pedestal in Cloister Courtyard.',
              ],
              triggers: [
                {
                  event: 'flag-set',
                  params: { flag: 'nave_key' },
                  effect: { type: 'advance', params: {} },
                },
              ],
              nextStage: 'pass-sentinel',
            },
            {
              id: 'pass-sentinel',
              name: 'Resolve the Oathbound Sentinel',
              objectives: [
                'Defeat the Oathbound Sentinel in tactical combat or parley peacefully with the Abbot’s Charter and Brother Anselm’s trust.',
              ],
              triggers: [
                {
                  event: 'flag-set',
                  params: { flag: 'crypt_sentinel_cleared' },
                  effect: { type: 'advance', params: {} },
                },
              ],
              nextStage: 'inspect-reliquary',
            },
            {
              id: 'inspect-reliquary',
              name: 'Inspect the Sealed Reliquary',
              objectives: [
                'Descend into the Crypt Threshold and inspect the Sealed Reliquary.',
              ],
              triggers: [
                {
                  event: 'flag-set',
                  params: { flag: 'reliquary_noted' },
                  effect: { type: 'advance', params: {} },
                },
              ],
            },
          ],
          rewards: [
            {
              type: 'set-flag',
              params: { key: 'crypt_threshold_crossed', value: true },
            },
          ],
        },
      ],
    },
  };

  const project = WalkWorldProjectSchema.parse(rawProject);
  const audit = auditTownReachability(project);
  const blockingFindings = audit.findings.filter(
    (f) => f.severity === 'error' || f.severity === 'warning',
  );
  if (!audit.solvable || blockingFindings.length > 0) {
    throw new Error(
      `Generated living demo failed town reachability audit (${blockingFindings.map((f) => `${f.code}: ${f.message}`).join('; ')})`,
    );
  }

  return {
    project,
    courtyardSpz,
    naveSpz,
    cryptSpz,
    cryptAnchorJpeg: cryptAnchor.buffer,
    sprites,
  };
}
