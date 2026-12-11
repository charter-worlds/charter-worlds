// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/splat-atmosphere-and-collision.test.ts
// PR 7B unit & real-boundary tests for SplatCropBox / SplatAtmosphere schemas,
// shader premultiplied-alpha fog & grading order, BakedSplatRenderer WalkGrid sliding-capsule
// containment (with smooth eye-height step climb), crop culling, and init --demo WalkGrids.

import { describe, expect, it } from 'vitest';
import {
  BakedSplatRenderer,
  SPLAT_FRAGMENT_SHADER_SRC,
  SPLAT_VERTEX_SHADER_SRC,
} from '../src/client/splat-renderer.js';
import { buildInteractiveDemoAssets } from '../src/server/project-init.js';
import {
  BakedSplatRefSchema,
  SplatAtmosphereSchema,
  SplatCropBoxSchema,
} from '../src/shared/schema.js';
import { decodePlySplat, generateSyntheticChapelSplatPly } from '../src/shared/splat-codec.js';
import {
  DEFAULT_SPLAT_ATMOSPHERE,
  normalizeSplatAtmosphere,
  normalizeSplatCropBox,
} from '../src/shared/splat-math.js';
import { computeWalkGridTransformHash, encodeWalkGridRle } from '../src/shared/walk-grid.js';
import {
  WALK_CELL_BLOCKED,
  decodeWalkGrid,
  resolveWalkGridSlide,
  sampleWalkGridFloorY,
} from '../src/shared/walk-grid-runtime.js';

function makeMockCanvas2D(): {
  canvas: HTMLCanvasElement;
  fillStyles: string[];
  arcCount: () => number;
} {
  const fillStyles: string[] = [];
  let arcs = 0;
  const ctx2d = {
    set fillStyle(val: string) {
      fillStyles.push(val);
    },
    get fillStyle(): string {
      return fillStyles[fillStyles.length - 1] ?? '';
    },
    fillRect: () => {},
    beginPath: () => {},
    arc: () => {
      arcs++;
    },
    fill: () => {},
  };
  const canvas = {
    width: 640,
    height: 360,
    addEventListener: () => {},
    removeEventListener: () => {},
    getContext: (kind: string) => (kind === '2d' ? ctx2d : null),
  } as unknown as HTMLCanvasElement;
  return { canvas, fillStyles, arcCount: () => arcs };
}

function makeMockWebGL2Canvas(): {
  canvas: HTMLCanvasElement;
  clearColors: Array<[number, number, number, number]>;
  uniformCalls: Map<string, number[]>;
} {
  const clearColors: Array<[number, number, number, number]> = [];
  const uniformCalls = new Map<string, number[]>();
  const locNames = new Map<object, string>();
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_INT: 0x1405,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE3: 0x84c3,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    RGBA32F: 0x8814,
    RGBA: 0x1908,
    MAX_TEXTURE_SIZE: 0x0d33,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLE_STRIP: 0x0005,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => {},
    getUniformLocation: (_prog: unknown, name: string) => {
      const loc = { name };
      locNames.set(loc, name);
      return loc;
    },
    useProgram: () => {},
    uniform1i: (loc: object | null, v: number) => {
      if (loc && locNames.has(loc)) uniformCalls.set(locNames.get(loc)!, [v]);
    },
    uniform1f: (loc: object | null, v: number) => {
      if (loc && locNames.has(loc)) uniformCalls.set(locNames.get(loc)!, [v]);
    },
    uniform2f: (loc: object | null, a: number, b: number) => {
      if (loc && locNames.has(loc)) uniformCalls.set(locNames.get(loc)!, [a, b]);
    },
    uniform3f: (loc: object | null, a: number, b: number, c: number) => {
      if (loc && locNames.has(loc)) uniformCalls.set(locNames.get(loc)!, [a, b, c]);
    },
    uniform4f: (loc: object | null, a: number, b: number, c: number, d: number) => {
      if (loc && locNames.has(loc)) uniformCalls.set(locNames.get(loc)!, [a, b, c, d]);
    },
    uniformMatrix3fv: () => {},
    uniformMatrix4fv: (loc: object | null, _t: boolean, data: Float32Array) => {
      if (loc && locNames.has(loc)) uniformCalls.set(locNames.get(loc)!, Array.from(data));
    },
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    bufferSubData: () => {},
    deleteBuffer: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribIPointer: () => {},
    vertexAttribDivisor: () => {},
    disable: () => {},
    enable: () => {},
    blendFunc: () => {},
    getParameter: () => 2048,
    createTexture: () => ({}),
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    deleteTexture: () => {},
    activeTexture: () => {},
    viewport: () => {},
    clearColor: (r: number, g: number, b: number, a: number) => {
      clearColors.push([r, g, b, a]);
    },
    clear: () => {},
    drawArraysInstanced: () => {},
  };
  const canvas = {
    width: 640,
    height: 360,
    addEventListener: () => {},
    removeEventListener: () => {},
    getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
  } as unknown as HTMLCanvasElement;
  return { canvas, clearColors, uniformCalls };
}

describe('PR 7B Schemas, Normalization & Stale WalkGrid Hash Invalidation', () => {
  it('validates SplatCropBoxSchema and SplatAtmosphereSchema and rejects inverted or out-of-range values', () => {
    expect(SplatCropBoxSchema.parse({ min: [-5, -1, -5], max: [5, 4, 5] })).toEqual({
      min: [-5, -1, -5],
      max: [5, 4, 5],
    });
    expect(() => SplatCropBoxSchema.parse({ min: [5, -1, -5], max: [5, 4, 5] })).toThrow();
    expect(() => SplatCropBoxSchema.parse({ min: [-5, 4, -5], max: [5, 2, 5] })).toThrow();
    expect(() => SplatCropBoxSchema.parse({ min: [-5, -1, 6], max: [5, 4, 5] })).toThrow();

    expect(SplatAtmosphereSchema.parse({})).toEqual(DEFAULT_SPLAT_ATMOSPHERE);
    expect(
      SplatAtmosphereSchema.parse({
        exposure: 1.35,
        tint: [1.1, 0.95, 0.85],
        fogColor: [0.07, 0.08, 0.12],
        fogDensity: 0.06,
      }),
    ).toEqual({
      exposure: 1.35,
      tint: [1.1, 0.95, 0.85],
      fogColor: [0.07, 0.08, 0.12],
      fogDensity: 0.06,
    });
    expect(() => SplatAtmosphereSchema.parse({ exposure: 0.1 })).toThrow();
    expect(() => SplatAtmosphereSchema.parse({ exposure: 4.5 })).toThrow();
    expect(() => SplatAtmosphereSchema.parse({ fogDensity: 0.6 })).toThrow();
    expect(() => SplatAtmosphereSchema.parse({ tint: [2.5, 1, 1] })).toThrow();
    expect(() => SplatAtmosphereSchema.parse({ fogColor: [0, 1.2, 0] })).toThrow();

    // Backward-compatible BakedSplatRef parsing with & without optional cropBox / atmosphere
    const baseRef = {
      relativePath: 'splats/test.ply',
      format: 'ply' as const,
      byteLength: 1024,
      sha256: 'a'.repeat(64),
      provenance: { generatorId: 'manual-upload', bakedAt: '2026-12-10T00:00:00.000Z' },
    };
    const parsedBare = BakedSplatRefSchema.parse(baseRef);
    expect(parsedBare.cropBox).toBeUndefined();
    expect(parsedBare.atmosphere).toBeUndefined();

    const parsedRich = BakedSplatRefSchema.parse({
      ...baseRef,
      cropBox: { min: [-6, -0.5, -6], max: [6, 5, 6] },
      atmosphere: { exposure: 1.15, tint: [1.05, 1, 0.95], fogColor: [0.05, 0.06, 0.09], fogDensity: 0.04 },
    });
    expect(parsedRich.cropBox?.max[1]).toBe(5);
    expect(parsedRich.atmosphere?.fogDensity).toBe(0.04);
  });

  it('normalizes atmosphere & cropBox safely and invalidates WalkGrid hash when cropBox changes', () => {
    expect(normalizeSplatAtmosphere(undefined)).toEqual(DEFAULT_SPLAT_ATMOSPHERE);
    expect(
      normalizeSplatAtmosphere({
        exposure: 99,
        tint: [-5, Number.NaN, 10],
        fogColor: [-1, 0.5, 9],
        fogDensity: 2,
      }),
    ).toEqual({
      exposure: 4,
      tint: [0, 1, 2],
      fogColor: [0, 0.5, 1],
      fogDensity: 0.5,
    });

    expect(normalizeSplatCropBox(null)).toBeNull();
    expect(normalizeSplatCropBox({ min: [1, 0, 0], max: [1, 2, 2] })).toBeNull();
    expect(normalizeSplatCropBox({ min: [0, Number.NaN, 0], max: [1, 2, 2] })).toBeNull();
    expect(normalizeSplatCropBox({ min: [-4, -1, -4], max: [4, 5, 4] })).toEqual({
      min: [-4, -1, -4],
      max: [4, 5, 4],
    });

    const hNone = computeWalkGridTransformHash(undefined, undefined);
    const hCropA = computeWalkGridTransformHash(undefined, { min: [-6, -1, -6], max: [6, 5, 6] });
    const hCropB = computeWalkGridTransformHash(undefined, { min: [-4, -1, -6], max: [6, 5, 6] });
    expect(hCropA).not.toBe(hNone);
    expect(hCropB).not.toBe(hCropA);
  });
});

describe('PR 7B WebGL2 Premultiplied-Alpha Shader & BakedSplatRenderer Runtime Integration', () => {
  it('applies exposure/tint grading and exponential depth fog strictly BEFORE premultiplying by alpha', () => {
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('#version 300 es');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('uniform mat4 uModel;');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('uniform float uCropEnabled;');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('uniform vec3 uCropMin;');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('uniform vec3 uCropMax;');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('out float vDepth;');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain('vDepth = -cam.z;');
    expect(SPLAT_VERTEX_SHADER_SRC).toContain(
      'float maxRadiusPx = clamp(0.15 * max(uViewport.x, uViewport.y), 160.0, 384.0);',
    );

    expect(SPLAT_FRAGMENT_SHADER_SRC).toContain('uniform vec4 uColorTintExposure;');
    expect(SPLAT_FRAGMENT_SHADER_SRC).toContain('uniform vec4 uFogColorDensity;');
    expect(SPLAT_FRAGMENT_SHADER_SRC).toContain('in float vDepth;');

    const gradeIdx = SPLAT_FRAGMENT_SHADER_SRC.indexOf('vec3 graded = clamp(');
    const fogIdx = SPLAT_FRAGMENT_SHADER_SRC.indexOf('vec3 fogged = mix(uFogColorDensity.rgb, graded, fogFactor);');
    const premulIdx = SPLAT_FRAGMENT_SHADER_SRC.indexOf('fragColor = vec4(fogged * alpha, alpha);');
    expect(gradeIdx).toBeGreaterThan(0);
    expect(fogIdx).toBeGreaterThan(gradeIdx);
    expect(premulIdx).toBeGreaterThan(fogIdx);
  });

  it('enforces WalkGrid wall sliding, step-height smoothing without eye drift, and Canvas2D crop/fog parity', () => {
    const mock2d = makeMockCanvas2D();
    const renderer = new BakedSplatRenderer(mock2d.canvas);
    const cloud = decodePlySplat(generateSyntheticChapelSplatPly(42));

    // Build 20x20 grid (2.0m x 2.0m @ 0.1m), walkable x in [2..14], z in [2..17], 0.16m step at z < 6
    const w = 20;
    const h = 20;
    const cells = new Uint16Array(w * h);
    cells.fill(WALK_CELL_BLOCKED);
    for (let gz = 2; gz < 18; gz++) {
      for (let gx = 2; gx < 15; gx++) {
        cells[gz * w + gx] = gz < 6 ? 80 : 0; // 80 * 0.002 = 0.16 m
      }
    }
    const grid = decodeWalkGrid({
      version: 1,
      cellSizeMeters: 0.1,
      width: w,
      height: h,
      originX: 0,
      originY: 0,
      originZ: 0,
      heightStepMeters: 0.002,
      rleBase64: encodeWalkGridRle(cells),
      sourceTransformHash: 'test-hash',
      reachableCellCount: 16 * 13,
    });

    renderer.setCloud(
      cloud,
      { position: [1.0, 1.6, 1.0], yawDeg: 0, moveRadiusMeters: 2.0 },
      undefined,
      {
        walkGrid: grid,
        atmosphere: {
          exposure: 1.2,
          tint: [1.05, 1.0, 0.92],
          fogColor: [0.06, 0.08, 0.14],
          fogDensity: 0.08,
        },
        cropBox: { min: [-3, -1, -3], max: [3, 4, 3] },
      },
    );

    expect(renderer.getTelemetry(60).hasWalkGrid).toBe(true);

    // Strafe right directly into east wall (x = 1.5); capsule radius 0.22 stops at <= 1.285
    for (let i = 0; i < 30; i++) {
      renderer.stepCamera({ forward: 0, strafe: 1, yawDeltaRad: 0, pitchDeltaRad: 0, dtSec: 0.05 });
    }
    const afterEast = renderer.getCameraPosition();
    expect(afterEast[0]).toBeLessThanOrEqual(1.285);
    expect(afterEast[0]).toBeGreaterThan(1.15);
    expect(renderer.getTelemetry(60).atClampBoundary).toBe(true);

    // Walk forward (-Z) onto the 0.16 m step (z < 0.6) while preserving eye height ~1.60 m (target y = 1.76 m)
    for (let i = 0; i < 40; i++) {
      renderer.stepCamera({ forward: 1, strafe: 0, yawDeltaRad: 0, pitchDeltaRad: 0, dtSec: 0.04 });
    }
    const afterClimb = renderer.getCameraPosition();
    expect(afterClimb[2]).toBeLessThan(0.55);
    expect(afterClimb[1]).toBeCloseTo(1.76, 1);

    // Render in Canvas2D fallback with cropBox + fogColor clear
    renderer.render();
    expect(mock2d.fillStyles[0]).toBe('rgb(15,20,36)');
    expect(mock2d.arcCount()).toBeGreaterThan(0);

    // Tight cropBox far away culls all splats in Canvas2D fallback
    const prevArcs = mock2d.arcCount();
    renderer.setCropBox({ min: [100, 100, 100], max: [101, 101, 101] });
    renderer.render();
    expect(mock2d.arcCount()).toBe(prevArcs);

    // Clearing walkGrid restores spawn-radius clamp mode
    renderer.setWalkGrid(null);
    expect(renderer.getTelemetry(60).hasWalkGrid).toBe(false);
    renderer.updateSpawnPose({ position: [1.0, 1.6, 1.0], yawDeg: 0, moveRadiusMeters: 0.4 });
    expect(renderer.getTelemetry(60).distanceFromSpawn).toBeLessThanOrEqual(0.41);

    renderer.dispose();
  });

  it('binds WebGL2 atmosphere, cropBox, and fog clear-color uniforms cleanly', () => {
    const mockGl = makeMockWebGL2Canvas();
    const renderer = new BakedSplatRenderer(mockGl.canvas);
    const cloud = decodePlySplat(generateSyntheticChapelSplatPly(42));

    renderer.setCloud(cloud, { position: [0, 1.6, 3.2], yawDeg: 0, moveRadiusMeters: 4.0 });
    renderer.setAtmosphere({
      exposure: 1.1,
      tint: [0.95, 1.0, 1.08],
      fogColor: [0.1, 0.15, 0.2],
      fogDensity: 0.05,
    });
    renderer.setCropBox({ min: [-5, -1, -6], max: [5, 6, 6] });
    renderer.render();

    expect(mockGl.clearColors[mockGl.clearColors.length - 1]).toEqual([0.1, 0.15, 0.2, 1.0]);
    expect(mockGl.uniformCalls.get('uCropEnabled')).toEqual([1.0]);
    expect(mockGl.uniformCalls.get('uCropMin')).toEqual([-5, -1, -6]);
    expect(mockGl.uniformCalls.get('uCropMax')).toEqual([5, 6, 6]);
    expect(mockGl.uniformCalls.get('uColorTintExposure')).toEqual([0.95, 1.0, 1.08, 1.1]);
    expect(mockGl.uniformCalls.get('uFogColorDensity')).toEqual([0.1, 0.15, 0.2, 0.05]);
    expect(mockGl.uniformCalls.get('uModel')?.length).toBe(16);

    // Clearing fogDensity & cropBox reverts clear color to dark slate and disables crop
    renderer.setAtmosphere(null);
    renderer.setCropBox(null);
    renderer.render();
    expect(mockGl.clearColors[mockGl.clearColors.length - 1]).toEqual([0.045, 0.055, 0.082, 1.0]);
    expect(mockGl.uniformCalls.get('uCropEnabled')).toEqual([0.0]);

    renderer.dispose();
  });
});

describe('PR 7B init --demo Auto-WalkGrid & Atmospheric Mood Verification', () => {
  it('embeds valid WalkGrids & subtle room moods in Cloister Courtyard and Chapel Nave and supports portal walkthrough + wall stops', async () => {
    const { project } = await buildInteractiveDemoAssets();
    const courtyard = project.rooms.find((r) => r.id === 'cloister-courtyard')!;
    const nave = project.rooms.find((r) => r.id === 'chapel-nave')!;

    for (const room of [courtyard, nave]) {
      const splat = room.neural.bakedSplat!;
      expect(splat.walkGrid).toBeDefined();
      expect(splat.walkGrid!.reachableCellCount).toBeGreaterThan(100);
      expect(splat.walkGrid!.spawnSnappedFrom).toBeUndefined();
      expect(splat.walkGrid!.sourceTransformHash).toBe(
        computeWalkGridTransformHash(splat.transform, splat.cropBox),
      );
      expect(splat.atmosphere).toBeDefined();
      expect(splat.atmosphere!.fogDensity).toBeGreaterThan(0);
    }

    // 1. Cloister Courtyard: walk straight north from spawn [0, 1.6, 3.2] to Chapel Archway portal [0, 1.55, -4.25]
    const cyGrid = decodeWalkGrid(courtyard.neural.bakedSplat!.walkGrid!);
    const cySpawn = courtyard.neural.bakedSplat!.spawnPose!.position;
    expect(sampleWalkGridFloorY(cyGrid, cySpawn[0], cySpawn[2])).not.toBeNull();

    let pos: [number, number, number] = [...cySpawn];
    for (let step = 0; step < 90; step++) {
      const res = resolveWalkGridSlide(cyGrid, pos, [pos[0], pos[1], pos[2] - 0.1], 0.22, 0.3);
      pos = [res.x, res.y, res.z];
    }
    const archway = courtyard.neural.bakedSplat!.portalAnchors!['courtyard--nave']!;
    const distToArchway = Math.hypot(pos[0] - archway.position[0], pos[2] - archway.position[2]);
    expect(distToArchway).toBeLessThanOrEqual(archway.triggerRadiusMeters);

    // 2. Cloister Courtyard: walking east stops cleanly at courtyard wall (never escapes to +10 m)
    let eastPos: [number, number, number] = [...cySpawn];
    let hitEastWall = false;
    for (let step = 0; step < 80; step++) {
      const res = resolveWalkGridSlide(cyGrid, eastPos, [eastPos[0] + 0.12, eastPos[1], eastPos[2]], 0.22, 0.3);
      eastPos = [res.x, res.y, res.z];
      if (res.collided) hitEastWall = true;
    }
    expect(hitEastWall).toBe(true);
    expect(eastPos[0]).toBeLessThan(5.6);

    // 3. Chapel Nave: spawn and crypt entry pose are walkable, and east wall stops player cleanly
    const naveGrid = decodeWalkGrid(nave.neural.bakedSplat!.walkGrid!);
    const naveSpawn = nave.neural.bakedSplat!.spawnPose!.position;
    const cryptReturn = nave.neural.bakedSplat!.entryPoses!['crypt-threshold']!.position;
    expect(sampleWalkGridFloorY(naveGrid, naveSpawn[0], naveSpawn[2])).not.toBeNull();
    expect(sampleWalkGridFloorY(naveGrid, cryptReturn[0], cryptReturn[2])).not.toBeNull();

    let naveEastPos: [number, number, number] = [...naveSpawn];
    let hitNaveWall = false;
    for (let step = 0; step < 80; step++) {
      const res = resolveWalkGridSlide(
        naveGrid,
        naveEastPos,
        [naveEastPos[0] + 0.12, naveEastPos[1], naveEastPos[2]],
        0.22,
        0.3,
      );
      naveEastPos = [res.x, res.y, res.z];
      if (res.collided) hitNaveWall = true;
    }
    expect(hitNaveWall).toBe(true);
    expect(naveEastPos[0]).toBeLessThan(5.6);
  });
});
