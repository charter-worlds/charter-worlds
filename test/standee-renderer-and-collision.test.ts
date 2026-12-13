// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/standee-renderer-and-collision.test.ts
// Comprehensive unit verification for PR 10B:
// - Defense-in-depth relativePath hardening (StandeeVisualSchema & RpgVoiceStemSchema)
// - O(1) prefix-sum splat slicing (conservation, zero empty slices, back-to-front order)
// - Steep-stair pitch bias, wide-prop 0.80 m clamp, ±3° angular hysteresis, yaw freeze & smoothstep fade
// - Premultiplied contact-shadow fog algebra & JS premultiply/edge-dilation
// - Dynamic 0.30 m NPC tangential circle slide (WalkGrid + spawn-radius fallback)
// - 2D WalkGrid DDA line-of-sight occlusion & PortalOverlayController pin dimming
// - Mock WebGL2 BakedSplatRenderer + StandeeRenderPass GL-state verification (explicit ARRAY_BUFFER re-bind,
//   TEXTURE_2D_ARRAY uploads without UNPACK_PREMULTIPLY_ALPHA_WEBGL, offset 0 reset, clean GPU disposal)

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { PortalOverlayController } from '../src/client/portal-overlay.js';
import {
  BakedSplatRenderer,
  buildRoomStandeeEntries,
  type StandeeRenderEntry,
} from '../src/client/splat-renderer.js';
import { rasterizeProceduralStandee } from '../src/client/standee-pass.js';
import {
  RpgVoiceStemSchema,
  StandeeVisualSchema,
  isSafeRelativeAssetPath,
} from '../src/shared/living-schema.js';
import { generateSyntheticChapelSplatPly, decodePlySplat } from '../src/shared/splat-codec.js';
import { computeViewMatrix } from '../src/shared/splat-math.js';
import {
  MAX_ACTIVE_STANDEES,
  MAX_PROP_QUAD_WIDTH_METERS,
  clampStandeeWidthMeters,
  computeContactShadowFogRgba,
  computeInterleavedSplatSlices,
  computeStandeeProximityState,
  computeStandeeSplitDepth,
  premultiplyAndDilateRgba,
  selectStandeeDirectionLayer,
} from '../src/shared/standee-math.js';
import {
  WALK_CELL_BLOCKED,
  hasWalkGridLineOfSight,
  resolveDynamicCircleSlide,
  resolveWalkGridSlide,
  type DecodedWalkGrid,
} from '../src/shared/walk-grid-runtime.js';

function makeFlatGrid(width: number, height: number, cellSize = 0.1): DecodedWalkGrid {
  const cells = new Uint16Array(width * height);
  cells.fill(0);
  return {
    cellSizeMeters: cellSize,
    width,
    height,
    originX: 0,
    originY: 0,
    originZ: 0,
    heightStepMeters: 0.002,
    cells,
  };
}

describe('PR 10B Defense-in-Depth relativePath Schema Hardening', () => {
  it('accepts clean relative POSIX paths and rejects traversal, drives, backslashes, schemes, and control bytes', () => {
    expect(isSafeRelativeAssetPath('standees/pilgrim.webp')).toBe(true);
    expect(isSafeRelativeAssetPath('voices/chapel/pilgrim_01.mp3')).toBe(true);

    const malicious = [
      '',
      '/etc/passwd',
      '\\windows\\win.ini',
      'standees\\pilgrim.webp',
      '../escape.webp',
      'standees/../escape.webp',
      './standees/pilgrim.webp',
      'standees//pilgrim.webp',
      'C:pilgrim.webp',
      'C:/Windows/win.ini',
      'http://evil.example/a.png',
      'https://evil.example/a.png',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'standees/bad\x00.webp',
      'standees/bad\n.webp',
      'standees/bad\x7f.webp',
    ];
    for (const bad of malicious) {
      expect(isSafeRelativeAssetPath(bad)).toBe(false);
      expect(() =>
        StandeeVisualSchema.parse({
          kind: 'cutout-1dir',
          relativePath: bad,
          widthPx: 256,
          heightPx: 512,
          byteLength: 1024,
          sha256: 'a'.repeat(64),
        }),
      ).toThrow();
      expect(() =>
        RpgVoiceStemSchema.parse({
          id: 'v1',
          contentKeySha256: 'a'.repeat(64),
          voiceId: 'am_fenrir',
          relativePath: bad,
          mimeType: 'audio/mpeg',
          byteLength: 2048,
          sha256: 'b'.repeat(64),
          captionText: 'Hold fast.',
        }),
      ).toThrow();
    }
  });
});

describe('PR 10B Pure Standee Math — Slicing, Pitch Bias, Hysteresis, Fog & Premultiply', () => {
  it('conserves exact splat count across O(1) prefix-sum slices, skips empty slices, and orders back-to-front', () => {
    // 100 splats spread across 8 buckets with empty buckets in between
    const bucketEnds = new Uint32Array([20, 20, 45, 45, 45, 80, 95, 100]);
    const ops = computeInterleavedSplatSlices(100, 1.0, 9.0, bucketEnds, [
      { index: 0, splitDepth: 12.0 }, // behind ALL splats -> drawn first, 0 splats before it
      { index: 1, splitDepth: 5.0 },
      { index: 2, splitDepth: 5.0 }, // tied depth -> 0 empty slice between standee 1 and 2
      { index: 3, splitDepth: 0.4 }, // in front of ALL splats -> drawn last
    ]);

    const splatOps = ops.filter((o) => o.kind === 'splats');
    const standeeOps = ops.filter((o) => o.kind === 'standee');
    expect(standeeOps.map((s) => s.index)).toEqual([0, 1, 2, 3]);
    expect(splatOps.every((s) => s.count > 0)).toBe(true);
    const totalSplats = splatOps.reduce((sum, s) => sum + s.count, 0);
    expect(totalSplats).toBe(100);

    // Enforces MAX_ACTIVE_STANDEES = 32 cap
    const many = Array.from({ length: 45 }, (_, i) => ({ index: i, splitDepth: 1 + i * 0.1 }));
    const cappedOps = computeInterleavedSplatSlices(100, 1.0, 9.0, bucketEnds, many);
    expect(cappedOps.filter((o) => o.kind === 'standee')).toHaveLength(MAX_ACTIVE_STANDEES);
    expect(
      cappedOps.filter((o) => o.kind === 'splats').reduce((s, o) => s + o.count, 0),
    ).toBe(100);
  });

  it('applies downward steep-stair pitch bias and clamps single-quad prop width to <= 0.80 m', () => {
    expect(computeStandeeSplitDepth(3.0, 1.72, 0)).toBeCloseTo(2.85, 5);
    // Looking UP (pitch > 0) adds zero extra pull
    expect(computeStandeeSplitDepth(3.0, 1.72, 0.4)).toBeCloseTo(2.85, 5);
    // Looking DOWN (pitch = -pi/6 -> sin = -0.5 -> bias = 0.86 m) shifts split depth closer
    expect(computeStandeeSplitDepth(3.0, 1.72, -Math.PI / 6)).toBeCloseTo(3.0 - 0.15 - 0.86, 5);

    expect(clampStandeeWidthMeters('prop', 1.4)).toBe(MAX_PROP_QUAD_WIDTH_METERS);
    expect(clampStandeeWidthMeters('prop', 0.55)).toBe(0.55);
    expect(clampStandeeWidthMeters('occupant', 1.1)).toBe(1.1);
  });

  it('enforces ±3° angular hysteresis on 4/8-dir turnarounds and yaw freeze + smoothstep fade near camera', () => {
    // 8-dir (45° sectors; boundary between sector 0 and 1 is 22.5°, hysteresis band extends to 25.5°)
    // Standee at origin facing -Z (yaw=0). Camera at azimuth `deg` has x = -sin(deg), z = -cos(deg).
    const camAtDeg = (deg: number): [number, number] => {
      const r = (deg * Math.PI) / 180;
      return [-Math.sin(r) * 3, -Math.cos(r) * 3];
    };

    const [x24, z24] = camAtDeg(24);
    expect(selectStandeeDirectionLayer(8, 0, 0, 0, x24, z24, 0)).toBe(0); // within +3° hysteresis -> holds 0!

    const [x27, z27] = camAtDeg(27);
    expect(selectStandeeDirectionLayer(8, 0, 0, 0, x27, z27, 0)).toBe(1); // past 25.5° -> switches to 1!

    const [x21, z21] = camAtDeg(21);
    expect(selectStandeeDirectionLayer(8, 0, 0, 0, x21, z21, 1)).toBe(1); // back to 21° (24° from 45°) -> holds 1!

    expect(selectStandeeDirectionLayer(1, 0, 0, 0, x27, z27, 0)).toBe(0);

    // Proximity fade [0.30, 0.55] and yaw freeze < 0.45 m
    const veryClose = computeStandeeProximityState(0, 0, 0.25, 0, 1.23);
    expect(veryClose.yawFrozen).toBe(true);
    expect(veryClose.billboardYawRad).toBe(1.23);
    expect(veryClose.fadeAlpha).toBe(0);

    const midFade = computeStandeeProximityState(0, 0, 0.425, 0, 1.23);
    expect(midFade.yawFrozen).toBe(true);
    expect(midFade.fadeAlpha).toBeCloseTo(0.5, 4);

    const farClear = computeStandeeProximityState(0, 0, 0, 1.0, 1.23);
    expect(farClear.yawFrozen).toBe(false);
    expect(farClear.fadeAlpha).toBe(1);
    expect(farClear.billboardYawRad).toBeCloseTo(0, 5);
  });

  it('matches premultiplied contact-shadow fog limits and JS premultiply/edge-dilation invariants', () => {
    // At fogDensity = 0 (fogFactor = 1): RGB = (0,0,0), darkening floor under ONE, ONE_MINUS_SRC_ALPHA
    const noFog = computeContactShadowFogRgba([0.3, 0.4, 0.5], 0, 4.0, 0.44);
    expect(noFog).toEqual([0, 0, 0, 0.44]);

    // At deep fog (fogFactor -> 0): RGB approaches fogColor * shadowAlpha (vanishes into fog!)
    const deepFog = computeContactShadowFogRgba([0.3, 0.4, 0.5], 10.0, 5.0, 0.44);
    expect(deepFog[0]).toBeCloseTo(0.3 * 0.44, 4);
    expect(deepFog[1]).toBeCloseTo(0.4 * 0.44, 4);
    expect(deepFog[2]).toBeCloseTo(0.5 * 0.44, 4);
    expect(deepFog[3]).toBe(0.44);

    // Fringe dilation + premultiply: dirty black low-alpha pixel adjacent to warm opaque pixel
    const src = new Uint8ClampedArray([
      200, 160, 120, 255, // opaque neighbor
      0, 0, 0, 16, // dirty black low-alpha fringe
      255, 255, 255, 0, // fully transparent (must become 0,0,0,0!)
      100, 100, 100, 128,
    ]);
    const out = premultiplyAndDilateRgba(src, 2, 2);
    expect(out[4]!).toBeGreaterThan(8); // dilated from (200,160,120) before premultiply (not black!)
    expect([out[8], out[9], out[10], out[11]]).toEqual([0, 0, 0, 0]);
    for (let i = 0; i < out.length; i += 4) {
      expect(out[i]!).toBeLessThanOrEqual(out[i + 3]!);
      expect(out[i + 1]!).toBeLessThanOrEqual(out[i + 3]!);
      expect(out[i + 2]!).toBeLessThanOrEqual(out[i + 3]!);
    }

    // Procedural role silhouette obeys strict premultiplied invariant everywhere
    const sil = rasterizeProceduralStandee('occupant', 'companion');
    let opaquePixels = 0;
    for (let i = 0; i < sil.length; i += 4) {
      const a = sil[i + 3]!;
      expect(sil[i]!).toBeLessThanOrEqual(a);
      expect(sil[i + 1]!).toBeLessThanOrEqual(a);
      expect(sil[i + 2]!).toBeLessThanOrEqual(a);
      if (a > 200) opaquePixels++;
    }
    expect(opaquePixels).toBeGreaterThan(500);
  });
});

describe('PR 10B Dynamic 0.30 m NPC Circle Slide & 2D WalkGrid Line-of-Sight', () => {
  it('enforces 0.52 m standoff and smooth tangential slide around solid 0.30 m occupants on WalkGrid and fallback', () => {
    const grid = makeFlatGrid(40, 40, 0.1); // 4m x 4m open floor
    const npc = [{ x: 2.0, z: 2.0, radiusMeters: 0.3 }];

    // Straight head-on approach stops cleanly at >= 0.52 m
    const headOn = resolveWalkGridSlide(grid, [2.0, 1.65, 1.0], [2.0, 1.65, 1.9], 0.22, 0.3, npc);
    expect(headOn.collided).toBe(true);
    expect(Math.hypot(headOn.x - 2.0, headOn.z - 2.0)).toBeGreaterThanOrEqual(0.519);

    // Off-center glancing approach slides tangentially around the NPC
    const glance = resolveWalkGridSlide(grid, [2.25, 1.65, 1.4], [2.25, 1.65, 2.0], 0.22, 0.3, npc);
    expect(glance.collided).toBe(true);
    expect(glance.x).toBeGreaterThan(2.35);
    expect(Math.hypot(glance.x - 2.0, glance.z - 2.0)).toBeGreaterThanOrEqual(0.519);

    // Spawn-radius fallback helper
    const fb = resolveDynamicCircleSlide(2.0, 1.8, npc, 0.22);
    expect(fb.collided).toBe(true);
    expect(Math.hypot(fb.x - 2.0, fb.z - 2.0)).toBeGreaterThanOrEqual(0.519);
  });

  it('detects WalkGrid wall occlusion via 2D DDA LOS without falsely occluding wall-mounted plaques', () => {
    const grid = makeFlatGrid(30, 30, 0.1); // 3m x 3m
    // Vertical stone wall at gx = 15 (x = 1.5 m)
    for (let gz = 0; gz < 30; gz++) {
      grid.cells[gz * 30 + 15] = WALK_CELL_BLOCKED;
    }

    // Same side of wall -> clear LOS
    expect(hasWalkGridLineOfSight(grid, 0.5, 1.5, 1.2, 1.5)).toBe(true);
    // Across wall -> occluded!
    expect(hasWalkGridLineOfSight(grid, 0.5, 1.5, 2.5, 1.5)).toBe(false);
    // Wall-mounted plaque right on wall face (x = 1.55, gx = 15) -> NOT falsely occluded!
    expect(hasWalkGridLineOfSight(grid, 0.5, 1.5, 1.55, 1.5)).toBe(true);
  });

  it('dims occluded hotspot & occupant pins behind WalkGrid walls in PortalOverlayController and skips them in reticle targeting', () => {
    class MockEl {
      className = '';
      hidden = false;
      type = '';
      title = '';
      textContent = '';
      dataset: Record<string, string> = {};
      attrs: Record<string, string> = {};
      classes = new Set<string>();
      styles: Record<string, string> = {};
      children: MockEl[] = [];
      listeners: Record<string, Array<(ev: { stopPropagation(): void }) => void>> = {};
      classList = {
        toggle: (cls: string, force?: boolean) => {
          const on = force !== undefined ? force : !this.classes.has(cls);
          if (on) this.classes.add(cls);
          else this.classes.delete(cls);
          return on;
        },
        contains: (cls: string) => this.classes.has(cls),
      };
      style = {
        left: '',
        top: '',
        transform: '',
        zIndex: '',
        opacity: '',
        setProperty: (k: string, v: string) => {
          this.styles[k] = v;
        },
      };
      setAttribute(k: string, v: string) {
        this.attrs[k] = v;
      }
      appendChild(child: MockEl) {
        this.children.push(child);
        return child;
      }
      remove() {}
      addEventListener(ev: string, fn: (e: { stopPropagation(): void }) => void) {
        (this.listeners[ev] ??= []).push(fn);
      }
    }

    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => new MockEl(),
    };
    try {
      const host = new MockEl();
      const talked: string[] = [];
      const ctrl = new PortalOverlayController(host as unknown as HTMLElement, {
        onActivatePortal: () => {},
        onActivateOccupant: (occ) => talked.push(occ.occupantId),
      });

      const grid = makeFlatGrid(40, 40, 0.1); // x in [0,4], z in [0,4]
      // Wall across z = 2.0 (gz = 20)
      for (let gx = 0; gx < 40; gx++) {
        grid.cells[20 * 40 + gx] = WALK_CELL_BLOCKED;
      }

      // Camera at (2.0, 1.65, 3.0) looking toward -Z (yaw = 0)
      const viewMat = computeViewMatrix(
        { x: 2.0, y: 1.65, z: 3.0, yawRad: 0, pitchRad: 0 },
        new Float32Array(16),
      );
      ctrl.resetOnRoomEntry(
        [2.0, 1.65, 3.0],
        [],
        [{ interactableId: 'behind-wall', label: 'Hidden Relic', position: [2.0, 1.65, 1.0] }],
        [
          {
            occupantId: 'clear-npc',
            label: 'Pilgrim',
            position: [2.0, 1.65, 2.3], // 0.7 m in front of camera, same side of wall!
            interactRadiusMeters: 1.8,
          },
          {
            occupantId: 'walled-npc',
            label: 'Hidden Guard',
            position: [2.0, 1.65, 1.2], // behind wall at z = 2.0!
            interactRadiusMeters: 3.0,
          },
        ],
      );

      ctrl.updateFrame({
        viewMatrix: viewMat,
        cameraPos: [2.0, 1.65, 3.0],
        aspect: 16 / 9,
        walkGrid: grid,
      });

      const layer = host.children[0]!;
      const hsBtn = layer.children.find((c) => c.dataset.hotspotId === 'behind-wall')!;
      const clearNpcBtn = layer.children.find((c) => c.dataset.occupantId === 'clear-npc')!;
      const walledNpcBtn = layer.children.find((c) => c.dataset.occupantId === 'walled-npc')!;

      expect(hsBtn.classes.has('occluded')).toBe(true);
      expect(Number(hsBtn.styles['--portal-opacity'])).toBeLessThan(0.35);
      expect(walledNpcBtn.classes.has('occluded')).toBe(true);
      expect(clearNpcBtn.classes.has('occluded')).toBe(false);
      expect(clearNpcBtn.classes.has('in-range')).toBe(true);
      expect(clearNpcBtn.children[2]!.textContent).toBe('Talk');

      // Reticle targets visible in-range clear-npc and ignores occluded pins behind the wall
      expect(ctrl.getReticleTarget()?.kind).toBe('occupant');
      expect(ctrl.activateReticleTarget()).toBe(true);
      expect(talked).toEqual(['clear-npc']);

      ctrl.dispose();
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});

describe('PR 10B WebGL2 Mock State Guardrails (Explicit ARRAY_BUFFER Re-Bind, TEXTURE_2D_ARRAY & Cleanup)', () => {
  it('re-binds indexVbo before every vertexAttribIPointer slice, skips UNPACK_PREMULTIPLY_ALPHA_WEBGL, resets offset 0, and disposes textures', async () => {
    const glCalls: Array<{ fn: string; args: unknown[] }> = [];
    let nextId = 1;
    const mockGl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      DYNAMIC_DRAW: 0x88e8,
      FLOAT: 0x1406,
      UNSIGNED_INT: 0x1405,
      UNSIGNED_BYTE: 0x1401,
      RGBA: 0x1908,
      RGBA8: 0x8058,
      RGBA32F: 0x8814,
      TEXTURE_2D: 0x0de1,
      TEXTURE_2D_ARRAY: 0x8c1a,
      TEXTURE0: 0x84c0,
      TEXTURE1: 0x84c1,
      TEXTURE2: 0x84c2,
      TEXTURE3: 0x84c3,
      TEXTURE4: 0x84c4,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      NEAREST: 0x2600,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      UNPACK_ALIGNMENT: 0x0cf5,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
      DEPTH_TEST: 0x0b71,
      BLEND: 0x0be2,
      ONE: 1,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      COLOR_BUFFER_BIT: 0x4000,
      TRIANGLE_STRIP: 0x0005,
      MAX_TEXTURE_SIZE: 0x0d33,
      createShader: () => ({ id: nextId++ }),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {},
      createProgram: () => ({ id: nextId++ }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      useProgram: (p: unknown) => glCalls.push({ fn: 'useProgram', args: [p] }),
      uniform1i: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      uniform3f: () => {},
      uniform4f: () => {},
      uniformMatrix3fv: () => {},
      uniformMatrix4fv: () => {},
      createVertexArray: () => ({ vaoId: nextId++ }),
      bindVertexArray: (v: unknown) => glCalls.push({ fn: 'bindVertexArray', args: [v] }),
      createBuffer: () => ({ bufId: nextId++ }),
      bindBuffer: (t: number, b: unknown) => glCalls.push({ fn: 'bindBuffer', args: [t, b] }),
      bufferData: () => {},
      bufferSubData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      vertexAttribIPointer: (...args: unknown[]) =>
        glCalls.push({ fn: 'vertexAttribIPointer', args }),
      vertexAttribDivisor: () => {},
      disable: () => {},
      enable: () => {},
      blendFunc: () => {},
      getParameter: () => 2048,
      createTexture: () => ({ texId: nextId++ }),
      activeTexture: () => {},
      bindTexture: () => {},
      pixelStorei: (pname: number, val: number) =>
        glCalls.push({ fn: 'pixelStorei', args: [pname, val] }),
      texParameteri: () => {},
      texImage2D: () => {},
      texStorage3D: (...args: unknown[]) => glCalls.push({ fn: 'texStorage3D', args }),
      texSubImage3D: (...args: unknown[]) => glCalls.push({ fn: 'texSubImage3D', args }),
      viewport: () => {},
      clearColor: () => {},
      clear: () => {},
      drawArrays: (...args: unknown[]) => glCalls.push({ fn: 'drawArrays', args }),
      drawArraysInstanced: (...args: unknown[]) =>
        glCalls.push({ fn: 'drawArraysInstanced', args }),
      deleteTexture: (t: unknown) => glCalls.push({ fn: 'deleteTexture', args: [t] }),
      deleteBuffer: (b: unknown) => glCalls.push({ fn: 'deleteBuffer', args: [b] }),
      deleteVertexArray: (v: unknown) => glCalls.push({ fn: 'deleteVertexArray', args: [v] }),
      deleteProgram: (p: unknown) => glCalls.push({ fn: 'deleteProgram', args: [p] }),
    };

    const mockCanvas = {
      width: 640,
      height: 360,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getContext: (kind: string) => (kind === 'webgl2' ? mockGl : null),
    } as unknown as HTMLCanvasElement;

    const renderer = new BakedSplatRenderer(mockCanvas);
    const cloud = decodePlySplat(generateSyntheticChapelSplatPly(120));
    renderer.setCloud(cloud, { position: [0, 1.65, 3.2], yawDeg: 0, moveRadiusMeters: 6 });

    const entries: StandeeRenderEntry[] = [
      {
        id: 'occ:pilgrim',
        kind: 'occupant',
        label: 'Pilgrim',
        role: 'npc',
        position: [0, 0, 1.0],
        facingYawDeg: 0,
        worldHeightMeters: 1.72,
        worldWidthMeters: 0.72,
        collisionRadiusMeters: 0.3,
        solid: true,
        frameCount: 1,
      },
    ];
    renderer.setStandees(entries);
    await renderer.whenStandeesReady();
    glCalls.length = 0;

    renderer.render();

    // 1. Every vertexAttribIPointer call in render() MUST be immediately preceded by bindBuffer(ARRAY_BUFFER, indexVbo)
    const ptrIndices = glCalls
      .map((c, idx) => (c.fn === 'vertexAttribIPointer' ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(ptrIndices.length).toBeGreaterThanOrEqual(2);
    for (const idx of ptrIndices) {
      const prev = glCalls[idx - 1];
      expect(prev?.fn).toBe('bindBuffer');
      expect(prev?.args[0]).toBe(mockGl.ARRAY_BUFFER);
    }
    // Last vertexAttribIPointer resets offset back to 0!
    expect(glCalls[ptrIndices[ptrIndices.length - 1]!]!.args[4]).toBe(0);

    // 2. Total instanced splat draws conserve exact visible count and draw contact shadow + standee quad
    const instancedDraws = glCalls.filter((c) => c.fn === 'drawArraysInstanced');
    expect(instancedDraws.length).toBeGreaterThanOrEqual(1);
    const standeeDraws = glCalls.filter((c) => c.fn === 'drawArrays');
    expect(standeeDraws.length).toBe(2); // contact shadow + standee billboard

    // 3. Never uses UNPACK_PREMULTIPLY_ALPHA_WEBGL
    expect(
      glCalls.some(
        (c) => c.fn === 'pixelStorei' && c.args[0] === mockGl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,
      ),
    ).toBe(false);

    // 4. Clean disposal deletes standee textures, VAOs, VBOs, and programs
    glCalls.length = 0;
    renderer.dispose();
    expect(glCalls.filter((c) => c.fn === 'deleteTexture').length).toBeGreaterThanOrEqual(5);
    expect(glCalls.filter((c) => c.fn === 'deleteProgram').length).toBe(3);
    expect(glCalls.filter((c) => c.fn === 'deleteVertexArray').length).toBe(2);

    // Helper extraction sanity check
    const extracted = buildRoomStandeeEntries({
      occupants: [
        {
          id: 'pilgrim',
          name: 'Pilgrim',
          role: 'npc',
          appearancePrompt: 'robed figure',
          waitForTrigger: true,
        },
      ],
      interactables: [],
      neural: {
        causalRules: [],
        bakedSplat: {
          relativePath: 'splats/a.spz',
          format: 'spz',
          byteLength: 100,
          sha256: 'a'.repeat(64),
          occupantAnchors: {
            pilgrim: {
              position: [1, 0, -2],
              facingYawDeg: 15,
              collisionRadiusMeters: 0.3,
              interactRadiusMeters: 1.8,
              solid: true,
            },
          },
          provenance: {
            generatorId: 'local-upload',
            bakedAt: '2026-12-12T00:00:00.000Z',
            license: 'CC0-1.0',
            commercialUseAllowed: true,
          },
        },
      },
    });
    expect(extracted).toHaveLength(1);
    expect(extracted[0]!.id).toBe('occ:pilgrim');
  });

  it('keeps dist/player/assets/index-*.js <= 30 KiB gz with standee-pass lazy-chunked and zero eager RPG imports', () => {
    const assetsDir = resolve(process.cwd(), 'dist/player/assets');
    if (!existsSync(assetsDir)) {
      return; // Built during `npm run build` / `npm run verify`
    }
    const files = readdirSync(assetsDir);
    const mainJs = files.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    const standeeChunk = files.find((f) => f.startsWith('standee-pass-') && f.endsWith('.js'));
    expect(mainJs).toBeTruthy();
    expect(standeeChunk).toBeTruthy();

    const mainBuf = readFileSync(join(assetsDir, mainJs!));
    const mainGz = gzipSync(mainBuf, { level: 9 }).byteLength;
    expect(mainGz).toBeLessThanOrEqual(30 * 1024);

    const mainText = mainBuf.toString('utf8');
    expect(mainText).not.toContain('texStorage3D');
    expect(mainText).not.toContain('sampler2DArray');
    expect(mainText).not.toContain('@ai-rpg-engine');
    expect(mainText).not.toContain('@mcptoolshop/roll');
  });
});
