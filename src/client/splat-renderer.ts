// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/splat-renderer.ts
// Zero-dependency WebGL2 instanced EWA 3D Gaussian Splatting renderer (.ply & .spz)
// with O(N) 16-bit counting depth sort, static RGBA32F texelFetch storage, WASD + mouse-look,
// strict spawnPose.moveRadiusMeters clamping, live FPS telemetry, and safe Canvas2D fallback.

import type { HotspotAnchor3D, RoomNode } from '../shared/schema.js';
import type { DecodedSplatCloud } from '../shared/splat-codec.js';
import {
  DEFAULT_SPLAT_FOV_Y_DEG,
  clampPositionToSpawnRadius,
  clampRelativeYawRad,
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  computeViewMatrix,
  extractMat3FromMat4,
  mulMat3,
  mulMat4,
  normalizeSplatAtmosphere,
  normalizeSplatCropBox,
  normalizeSplatTransform,
  type SplatAtmosphere,
  type SplatCameraState,
  type SplatClampResult,
  type SplatCropBox,
  type SplatSpawnPose,
  type SplatTransform,
} from '../shared/splat-math.js';
import {
  resolveDynamicCircleSlide,
  resolveObstaclePushOut,
  resolveWalkGridSlide,
  sampleWalkGridFloorY,
  type DecodedWalkGrid,
  type DynamicCircleObstacle,
} from '../shared/walk-grid-runtime.js';
import type { StandeeRenderPass } from './standee-pass.js';

export {
  clampPositionToSpawnRadius,
  computeViewMatrix,
  type SplatAtmosphere,
  type SplatCameraState,
  type SplatClampResult,
  type SplatCropBox,
  type SplatSpawnPose,
  type SplatTransform,
};

export interface SplatYawLock {
  centerYawDeg: number;
  maxDeviationDeg: number;
}

export interface SplatTelemetry {
  fps: number;
  gaussianCount: number;
  rendererKind: 'webgl2' | 'canvas2d-fallback';
  distanceFromSpawn: number;
  moveRadiusMeters: number;
  atClampBoundary: boolean;
  hasWalkGrid: boolean;
  standeeCount: number;
}

export type StandeeRoleKind = 'npc' | 'merchant' | 'guard' | 'hostile' | 'companion';

export interface StandeeRenderEntry {
  readonly id: string;
  readonly kind: 'occupant' | 'prop';
  readonly label: string;
  readonly role?: StandeeRoleKind;
  readonly position: readonly [number, number, number];
  readonly facingYawDeg: number;
  readonly worldHeightMeters: number;
  readonly worldWidthMeters: number;
  readonly collisionRadiusMeters: number;
  readonly solid: boolean;
  readonly frameCount: number;
  readonly imageUrl?: string;
  readonly fixedLayerIndex?: number;
  readonly visible?: boolean;
  readonly colliderOnly?: boolean;
  readonly preloadImageUrls?: readonly string[];
}

/**
 * Returns `true` when a prop hotspot is currently in a terminal hidden state (`visible: false`,
 * zero outgoing transitions, and no state `inspectText`), suppressing ghost `[Inspect]`/`[E]` pins.
 */
export function isTerminalHiddenProp(
  anchor: HotspotAnchor3D | undefined,
  currentStateId?: string,
): boolean {
  const pm = anchor?.propMachine;
  if (!pm) return false;
  const sid = currentStateId ?? pm.initialState;
  const def = pm.states.find((s) => s.id === sid);
  if (!def || def.visible !== false) return false;
  return !pm.transitions.some((tr) => tr.fromState === sid) && !def.inspectText?.trim();
}

/**
 * Extracts placed 3D occupant standees and standee-backed/solid prop hotspots from a RoomNode
 * into `StandeeRenderEntry[]` for `BakedSplatRenderer.setStandees()`, applying live `propStates`.
 */
export function buildRoomStandeeEntries(
  room: Pick<RoomNode, 'occupants' | 'interactables' | 'neural'> & Partial<Pick<RoomNode, 'id'>>,
  resolveAssetUrl?: (relativePath: string) => string,
  propStates?: Readonly<Record<string, string>>,
  activeFlags?: ReadonlySet<string>,
): StandeeRenderEntry[] {
  const splat = room.neural.bakedSplat;
  if (!splat) return [];
  const entries: StandeeRenderEntry[] = [];

  if (splat.occupantAnchors) {
    for (const occ of room.occupants) {
      const anchor = splat.occupantAnchors[occ.id];
      if (!anchor) continue;
      const entityId = occ.engineEntityId ?? occ.id;
      const isPacified = Boolean(
        activeFlags && (activeFlags.has(`pacified:${entityId}`) || activeFlags.has(`pacified:${occ.id}`)),
      );
      const isDefeated = Boolean(
        activeFlags && (activeFlags.has(`defeated:${entityId}`) || activeFlags.has(`defeated:${occ.id}`)),
      );
      const unblocked = isDefeated || isPacified;
      const visible = !isDefeated || isPacified;
      const vis = anchor.standeeVisual;
      entries.push({
        id: `occ:${occ.id}`,
        kind: 'occupant',
        label: anchor.label?.trim() || occ.name,
        role: occ.role,
        position: [anchor.position[0], anchor.position[1], anchor.position[2]],
        facingYawDeg: anchor.facingYawDeg ?? 0,
        worldHeightMeters: vis?.worldHeightMeters ?? 1.72,
        worldWidthMeters: vis?.worldWidthMeters ?? 0.72,
        collisionRadiusMeters: unblocked ? 0 : (anchor.collisionRadiusMeters ?? 0.3),
        solid: unblocked ? false : anchor.solid !== false,
        frameCount: vis?.frameCount ?? 1,
        imageUrl: vis?.relativePath && resolveAssetUrl ? resolveAssetUrl(vis.relativePath) : undefined,
        visible,
      });
    }
  }

  if (splat.hotspotAnchors) {
    for (const ia of room.interactables) {
      const anchor = splat.hotspotAnchors[ia.id];
      if (!anchor) continue;
      const pm = anchor.propMachine;
      const propKey = room.id ? `${room.id}:${ia.id}` : ia.id;
      const activeStateId = pm ? (propStates?.[propKey] ?? propStates?.[ia.id] ?? pm.initialState) : undefined;
      const stateDef = pm ? pm.states.find((s) => s.id === activeStateId) : undefined;
      const vis = stateDef?.standeeVisual ?? anchor.standeeVisual;
      const visible = stateDef ? stateDef.visible !== false : true;
      const collisionRadiusMeters = visible ? (stateDef?.collisionRadiusMeters ?? 0) : 0;
      const solid = visible && collisionRadiusMeters > 0;
      if (!vis && !solid) continue;

      const preloadImageUrls =
        pm && resolveAssetUrl
          ? pm.states
              .map((s) => s.standeeVisual?.relativePath)
              .filter((p): p is string => Boolean(p))
              .map(resolveAssetUrl)
          : [];

      entries.push({
        id: `prop:${ia.id}`,
        kind: 'prop',
        label: stateDef?.label?.trim() || ia.name,
        position: [anchor.position[0], anchor.position[1], anchor.position[2]],
        facingYawDeg: 0,
        worldHeightMeters: vis?.worldHeightMeters ?? 1.0,
        worldWidthMeters: vis?.worldWidthMeters ?? 0.72,
        collisionRadiusMeters,
        solid,
        frameCount: vis?.frameCount ?? 1,
        imageUrl: vis && resolveAssetUrl ? resolveAssetUrl(vis.relativePath) : undefined,
        ...(stateDef?.spriteLayerIndex !== undefined
          ? { fixedLayerIndex: stateDef.spriteLayerIndex }
          : {}),
        visible,
        ...(!vis ? { colliderOnly: true } : {}),
        ...(preloadImageUrls.length > 0 ? { preloadImageUrls } : {}),
      });
    }
  }

  return entries;
}

export interface BakedSplatRendererOptions {
  /** Opt-in WebGL2 preserveDrawingBuffer for canvas readback (e.g. Studio Pin Frame). Defaults to false for mobile Safari bandwidth safety. */
  readonly preserveDrawingBuffer?: boolean;
}

export const SPLAT_VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in uint aSplatIndex;

uniform sampler2D uPosTex;
uniform sampler2D uScaleTex;
uniform sampler2D uRotTex;
uniform sampler2D uColorTex;
uniform int uTexWidth;

uniform mat4 uModel;
uniform mat4 uModelView;
uniform mat3 uModelRotView;
uniform float uModelScale;
uniform float uAntialiased;
uniform float uCropEnabled;
uniform vec3 uCropMin;
uniform vec3 uCropMax;
uniform vec2 uViewport;
uniform vec2 uFocal;
uniform vec2 uTanFov;

out vec2 vLocal;
out vec4 vColor;
out float vDepth;

ivec2 texCoordForIndex(uint idx) {
  int i = int(idx);
  return ivec2(i % uTexWidth, i / uTexWidth);
}

mat3 quatToMat3(vec4 q) {
  float w = q.x;
  float x = q.y;
  float y = q.z;
  float z = q.w;
  float xx = x * x;
  float yy = y * y;
  float zz = z * z;
  float xy = x * y;
  float xz = x * z;
  float yz = y * z;
  float wx = w * x;
  float wy = w * y;
  float wz = w * z;
  return mat3(
    1.0 - 2.0 * (yy + zz), 2.0 * (xy + wz),       2.0 * (xz - wy),
    2.0 * (xy - wz),       1.0 - 2.0 * (xx + zz), 2.0 * (yz + wx),
    2.0 * (xz + wy),       2.0 * (yz - wx),       1.0 - 2.0 * (xx + yy)
  );
}

void main() {
  ivec2 tc = texCoordForIndex(aSplatIndex);
  vec4 posAlpha = texelFetch(uPosTex, tc, 0);
  vec3 pos = posAlpha.xyz;
  vec4 col = texelFetch(uColorTex, tc, 0);

  if (uCropEnabled > 0.5) {
    vec3 worldPos = (uModel * vec4(pos, 1.0)).xyz;
    if (any(lessThan(worldPos, uCropMin)) || any(greaterThan(worldPos, uCropMax))) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vLocal = vec2(0.0);
      vColor = vec4(0.0);
      vDepth = 0.0;
      return;
    }
  }

  vec4 cam = uModelView * vec4(pos, 1.0);
  if (cam.z > -0.05 || col.a < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vColor = vec4(0.0);
    vDepth = 0.0;
    return;
  }

  vec3 rawScale = texelFetch(uScaleTex, tc, 0).xyz;
  vec3 worldScale = max(vec3(1e-5), rawScale * uModelScale);
  vec4 rot = texelFetch(uRotTex, tc, 0);

  mat3 R = quatToMat3(rot);
  mat3 M = mat3(R[0] * worldScale.x, R[1] * worldScale.y, R[2] * worldScale.z);
  mat3 V = M * transpose(M);

  float tz = cam.z;
  float invZ = 1.0 / tz;
  float limX = 1.35 * uTanFov.x;
  float limY = 1.35 * uTanFov.y;
  float tx = clamp(cam.x * invZ, -limX, limX) * tz;
  float ty = clamp(cam.y * invZ, -limY, limY) * tz;

  mat3 J = mat3(
    uFocal.x * invZ, 0.0, 0.0,
    0.0, uFocal.y * invZ, 0.0,
    -uFocal.x * tx * invZ * invZ, -uFocal.y * ty * invZ * invZ, 0.0
  );

  mat3 T = J * uModelRotView;
  mat3 cov = T * V * transpose(T);

  float aRaw = cov[0][0];
  float b = cov[0][1];
  float cRaw = cov[1][1];
  float detRaw = max(0.0, aRaw * cRaw - b * b);

  float a = aRaw + 0.30;
  float c = cRaw + 0.30;
  float detFilt = max(1e-6, a * c - b * b);
  col.a *= mix(1.0, sqrt(clamp(detRaw / detFilt, 0.0, 1.0)), uAntialiased);
  if (col.a < 0.008) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vColor = vec4(0.0);
    vDepth = 0.0;
    return;
  }

  float mid = 0.5 * (a + c);
  float det = max(0.0, a * c - b * b);
  float rad = sqrt(max(0.0, mid * mid - det));
  float lambda1 = max(0.1, mid + rad);
  float lambda2 = max(0.1, mid - rad);

  vec2 e1 = (abs(b) > 1e-5 || a < c)
    ? normalize(vec2(b, lambda1 - a))
    : vec2(1.0, 0.0);
  if (length(e1) < 0.5) e1 = vec2(1.0, 0.0);
  vec2 e2 = vec2(-e1.y, e1.x);

  float sigmaLimit = 2.8;
  float maxRadiusPx = clamp(0.15 * max(uViewport.x, uViewport.y), 160.0, 384.0);
  vec2 axis1 = e1 * min(maxRadiusPx, sigmaLimit * sqrt(lambda1));
  vec2 axis2 = e2 * min(maxRadiusPx, sigmaLimit * sqrt(lambda2));

  vec2 ndcCenter = vec2(
    (cam.x * uFocal.x) / (-cam.z * 0.5 * uViewport.x),
    (cam.y * uFocal.y) / (-cam.z * 0.5 * uViewport.y)
  );
  vec2 ndcOffset = (aCorner.x * axis1 + aCorner.y * axis2) * (2.0 / uViewport);

  gl_Position = vec4(ndcCenter + ndcOffset, 0.0, 1.0);
  vLocal = aCorner * sigmaLimit;
  vColor = col;
  vDepth = -cam.z;
}
`;

export const SPLAT_FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

uniform vec4 uColorTintExposure;
uniform vec4 uFogColorDensity;

in vec2 vLocal;
in vec4 vColor;
in float vDepth;
out vec4 fragColor;

void main() {
  float r2 = dot(vLocal, vLocal);
  if (r2 > 7.84) discard;
  float alpha = vColor.a * exp(-0.5 * r2);
  if (alpha < 0.008) discard;
  vec3 graded = clamp(vColor.rgb * uColorTintExposure.rgb * uColorTintExposure.w, 0.0, 1.0);
  float fogFactor = exp(-max(0.0, vDepth) * uFogColorDensity.w);
  vec3 fogged = mix(uFogColorDensity.rgb, graded, fogFactor);
  fragColor = vec4(fogged * alpha, alpha);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('WebGL2 failed to allocate shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown shader error';
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader compile failed: ${log}`);
  }
  return sh;
}

function createFloatTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  data: Float32Array,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('WebGL2 failed to allocate texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, data);
  return tex;
}

const SORT_BUCKETS = 4096;

export class BakedSplatRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly preserveDrawingBuffer: boolean;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private rendererKind: 'webgl2' | 'canvas2d-fallback' = 'webgl2';

  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private indexVbo: WebGLBuffer | null = null;
  private posTex: WebGLTexture | null = null;
  private scaleTex: WebGLTexture | null = null;
  private rotTex: WebGLTexture | null = null;
  private colorTex: WebGLTexture | null = null;
  private texWidth = 1;

  private uModelLoc: WebGLUniformLocation | null = null;
  private uModelViewLoc: WebGLUniformLocation | null = null;
  private uModelRotViewLoc: WebGLUniformLocation | null = null;
  private uModelScaleLoc: WebGLUniformLocation | null = null;
  private uAntialiasedLoc: WebGLUniformLocation | null = null;
  private uCropEnabledLoc: WebGLUniformLocation | null = null;
  private uCropMinLoc: WebGLUniformLocation | null = null;
  private uCropMaxLoc: WebGLUniformLocation | null = null;
  private uColorTintExposureLoc: WebGLUniformLocation | null = null;
  private uFogColorDensityLoc: WebGLUniformLocation | null = null;
  private uViewportLoc: WebGLUniformLocation | null = null;
  private uFocalLoc: WebGLUniformLocation | null = null;
  private uTanFovLoc: WebGLUniformLocation | null = null;
  private uTexWidthLoc: WebGLUniformLocation | null = null;

  private cloud: DecodedSplatCloud | null = null;
  private transform: SplatTransform = normalizeSplatTransform();
  private atmosphere: SplatAtmosphere = normalizeSplatAtmosphere();
  private cropBox: SplatCropBox | null = null;
  private walkGrid: DecodedWalkGrid | null = null;
  private yawLock: { centerRad: number; maxDevRad: number } | null = null;
  private targetEyeHeight = 1.65;
  private targetCameraY = 1.65;
  private spawnPose: SplatSpawnPose = {
    position: [0, 1.65, 3.2],
    yawDeg: 0,
    moveRadiusMeters: 3.5,
  };
  private camera: SplatCameraState = { x: 0, y: 1.65, z: 3.2, yawRad: 0, pitchRad: 0 };
  private fovYDeg = DEFAULT_SPLAT_FOV_Y_DEG;
  private onAfterRenderCb: (() => void) | null = null;
  private atClampBoundary = false;
  private distanceFromSpawn = 0;

  // Reusable zero-GC depth sort & matrix buffers
  private depths: Float32Array = new Float32Array(0);
  private buckets: Uint32Array = new Uint32Array(SORT_BUCKETS);
  private sortedIndices: Uint32Array = new Uint32Array(0);
  private visibleCount = 0;
  private lastMinD = 0.05;
  private lastMaxD = 1.0;
  private standeePass: StandeeRenderPass | null = null;
  private standeePassPromise: Promise<void> | null = null;
  private pendingStandees: readonly StandeeRenderEntry[] = [];
  private solidObstacles: DynamicCircleObstacle[] = [];
  private disposed = false;
  private readonly viewMat = new Float32Array(16);
  private readonly modelMat = new Float32Array(16);
  private readonly modelRotMat = new Float32Array(9);
  private readonly viewRotMat = new Float32Array(9);
  private readonly modelViewMat = new Float32Array(16);
  private readonly modelRotViewMat = new Float32Array(9);
  private lastSortKey = '';
  private contextLost = false;
  private readonly handleContextLost: (ev: Event) => void;
  private readonly handleContextRestored: () => void;

  constructor(canvas: HTMLCanvasElement, options?: BakedSplatRendererOptions) {
    this.canvas = canvas;
    this.preserveDrawingBuffer = Boolean(options?.preserveDrawingBuffer);

    this.handleContextLost = (ev: Event) => {
      ev.preventDefault();
      this.contextLost = true;
      this.disposeGpuResources();
    };

    this.handleContextRestored = () => {
      this.contextLost = false;
      const restoredGl = this.canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: this.preserveDrawingBuffer,
      });
      if (!restoredGl) return;
      try {
        this.initWebGL2(restoredGl);
        this.gl = restoredGl;
        this.rendererKind = 'webgl2';
        if (this.cloud) {
          this.uploadCloudToGpu(this.cloud);
          this.standeePass?.initGl(restoredGl);
          this.lastSortKey = '';
          this.render();
        }
      } catch {
        this.gl = null;
        this.ctx2d = this.canvas.getContext('2d');
        this.rendererKind = 'canvas2d-fallback';
      }
    };

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    this.updateModelMatrices();
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.preserveDrawingBuffer,
    });

    if (gl) {
      try {
        this.initWebGL2(gl);
        this.gl = gl;
        this.rendererKind = 'webgl2';
        return;
      } catch {
        // Fall through to safe 2D projection fallback
      }
    }

    this.ctx2d = canvas.getContext('2d');
    this.rendererKind = 'canvas2d-fallback';
  }

  private initWebGL2(gl: WebGL2RenderingContext): void {
    const vs = compileShader(gl, gl.VERTEX_SHADER, SPLAT_VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, SPLAT_FRAGMENT_SHADER_SRC);
    const prog = gl.createProgram();
    if (!prog) throw new Error('WebGL2 failed to create program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) ?? 'link failed';
      gl.deleteProgram(prog);
      throw new Error(`WebGL2 link failed: ${log}`);
    }
    this.program = prog;

    const uLoc = (name: string) => gl.getUniformLocation(prog, name);
    this.uModelLoc = uLoc('uModel');
    this.uModelViewLoc = uLoc('uModelView');
    this.uModelRotViewLoc = uLoc('uModelRotView');
    this.uModelScaleLoc = uLoc('uModelScale');
    this.uAntialiasedLoc = uLoc('uAntialiased');
    this.uCropEnabledLoc = uLoc('uCropEnabled');
    this.uCropMinLoc = uLoc('uCropMin');
    this.uCropMaxLoc = uLoc('uCropMax');
    this.uColorTintExposureLoc = uLoc('uColorTintExposure');
    this.uFogColorDensityLoc = uLoc('uFogColorDensity');
    this.uViewportLoc = uLoc('uViewport');
    this.uFocalLoc = uLoc('uFocal');
    this.uTanFovLoc = uLoc('uTanFov');
    this.uTexWidthLoc = uLoc('uTexWidth');

    gl.useProgram(prog);
    gl.uniform1i(uLoc('uPosTex'), 0);
    gl.uniform1i(uLoc('uScaleTex'), 1);
    gl.uniform1i(uLoc('uRotTex'), 2);
    gl.uniform1i(uLoc('uColorTex'), 3);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('WebGL2 failed to create VAO');
    gl.bindVertexArray(vao);
    this.vao = vao;

    // Instanced quad (triangle strip): (-1,-1), (1,-1), (-1,1), (1,1)
    const quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.quadVbo = quadVbo;

    // Per-instance sorted splat index buffer (4 bytes/splat!)
    const indexVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, indexVbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    this.indexVbo = indexVbo;

    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private updateModelMatrices(): void {
    composeSplatModelMatrix(this.transform, this.modelMat);
    composeSplatRotationMatrix3(this.transform, this.modelRotMat);
    this.lastSortKey = '';
  }

  /** Live-updates vertical field of view in degrees (used by PortalOverlayController 62°->58° transition nudge). */
  setFovYDeg(fovYDeg: number): void {
    if (!Number.isFinite(fovYDeg)) return;
    this.fovYDeg = Math.max(35, Math.min(110, fovYDeg));
  }

  getFovYDeg(): number {
    return this.fovYDeg;
  }

  getViewMatrix(): Float32Array {
    return this.viewMat;
  }

  getCameraPosition(): [number, number, number] {
    return [this.camera.x, this.camera.y, this.camera.z];
  }

  getAspect(): number {
    return this.canvas.width / Math.max(1, this.canvas.height);
  }

  /** Registers a lightweight frame-locked callback invoked immediately after render() for 60 FPS overlay sync. */
  setOnAfterRender(cb: (() => void) | null): void {
    this.onAfterRenderCb = cb;
  }

  /** Live-updates non-destructive SplatTransform at 60 FPS with zero GPU texture re-upload. */
  setTransform(transform?: Partial<SplatTransform> | null): void {
    this.transform = normalizeSplatTransform(transform);
    this.updateModelMatrices();
  }

  /** Live-updates shader exposure, RGB tint, and exponential depth fog with zero GPU re-upload. */
  setAtmosphere(atmosphere?: Partial<SplatAtmosphere> | null): void {
    this.atmosphere = normalizeSplatAtmosphere(atmosphere);
  }

  /** Live-updates optional world-space AABB crop box with zero GPU re-upload. */
  setCropBox(cropBox?: SplatCropBox | null): void {
    this.cropBox = normalizeSplatCropBox(cropBox);
  }

  /** Attaches or clears the 10 cm 2.5D WalkGrid for sliding-capsule wall & step collision. */
  setWalkGrid(walkGrid: DecodedWalkGrid | null): void {
    this.walkGrid = walkGrid;
    this.recomputeTargetEyeHeight();
  }

  /**
   * Attaches up to 32 bucket-interleaved 3D standees and synchronously updates dynamic 0.30 m
   * solid-occupant circle collision obstacles. Lazily loads `standee-pass.js` ONLY when entries > 0.
   */
  setStandees(entries: readonly StandeeRenderEntry[]): void {
    this.pendingStandees = entries;
    const obs: DynamicCircleObstacle[] = [];
    for (const e of entries) {
      if (e.solid && e.visible !== false && e.collisionRadiusMeters > 0) {
        obs.push({ x: e.position[0], z: e.position[2], radiusMeters: e.collisionRadiusMeters });
      }
    }
    this.solidObstacles = obs;

    // Smoothly push camera radially out if a dynamic prop just materialized over the player
    if (obs.length > 0) {
      const push = resolveObstaclePushOut(
        this.camera.x,
        this.camera.z,
        obs,
        this.walkGrid,
        0.22,
        0.02,
      );
      if (push.pushed) {
        if (this.walkGrid) {
          this.camera.x = push.x;
          this.camera.z = push.z;
          const fy = sampleWalkGridFloorY(this.walkGrid, push.x, push.z);
          if (fy !== null) this.targetCameraY = fy + this.targetEyeHeight;
        } else {
          const clamped = clampPositionToSpawnRadius(
            this.spawnPose,
            push.x,
            this.camera.y,
            push.z,
          );
          this.camera.x = clamped.x;
          this.camera.z = clamped.z;
          this.distanceFromSpawn = clamped.distanceFromSpawn;
        }
        this.lastSortKey = '';
      }
    }

    if (this.standeePass) {
      this.standeePass.setEntries(entries);
      return;
    }
    if (entries.length === 0) return;
    if (!this.standeePassPromise) {
      this.standeePassPromise = import('./standee-pass.js')
        .then(({ StandeeRenderPass: PassCtor }) => {
          if (this.disposed) return;
          const pass = new PassCtor();
          if (this.gl && !this.contextLost) {
            pass.initGl(this.gl);
          }
          pass.setEntries(this.pendingStandees);
          this.standeePass = pass;
          if (this.cloud) this.render();
        })
        .catch(() => {
          this.standeePassPromise = null;
        });
    }
  }

  /** Resolves when any pending lazy standee pass finishes loading (instant no-op when empty). */
  whenStandeesReady(): Promise<void> {
    return this.standeePassPromise ?? Promise.resolve();
  }

  /** Soft-clamps camera yaw around a front-hemisphere capture cone center (null disables). */
  setYawLock(lock?: SplatYawLock | null): void {
    this.yawLock = lock
      ? {
          centerRad: (lock.centerYawDeg * Math.PI) / 180,
          maxDevRad: (Math.max(10, Math.min(175, lock.maxDeviationDeg)) * Math.PI) / 180,
        }
      : null;
    if (this.yawLock) {
      this.camera.yawRad = clampRelativeYawRad(
        this.camera.yawRad,
        this.yawLock.centerRad,
        this.yawLock.maxDevRad,
      );
    }
  }

  private recomputeTargetEyeHeight(): void {
    const [sx, sy, sz] = this.spawnPose.position;
    if (this.walkGrid) {
      const floorY = sampleWalkGridFloorY(this.walkGrid, sx, sz);
      if (floorY !== null) {
        this.targetEyeHeight = Math.max(0.5, Math.min(2.5, sy - floorY));
        this.targetCameraY = floorY + this.targetEyeHeight;
        return;
      }
    }
    this.targetEyeHeight = 1.65;
    this.targetCameraY = sy;
  }

  setCloud(
    cloud: DecodedSplatCloud,
    spawnPose?: SplatSpawnPose,
    transform?: Partial<SplatTransform> | null,
    options?: {
      walkGrid?: DecodedWalkGrid | null;
      atmosphere?: Partial<SplatAtmosphere> | null;
      cropBox?: SplatCropBox | null;
      yawLock?: SplatYawLock | null;
    },
  ): void {
    this.cloud = cloud;
    this.transform = normalizeSplatTransform(transform);
    this.updateModelMatrices();
    if (options && 'atmosphere' in options) {
      this.atmosphere = normalizeSplatAtmosphere(options.atmosphere);
    }
    if (options && 'cropBox' in options) {
      this.cropBox = normalizeSplatCropBox(options.cropBox);
    }
    if (options && 'walkGrid' in options) {
      this.walkGrid = options.walkGrid ?? null;
    }
    this.setYawLock(options?.yawLock ?? null);
    this.spawnPose = spawnPose ?? {
      position: [0, 1.65, 3.2],
      yawDeg: 0,
      moveRadiusMeters: 3.5,
    };
    this.resetCameraToSpawn();

    const n = cloud.count;
    this.depths = new Float32Array(n);
    this.sortedIndices = new Uint32Array(n);
    this.lastSortKey = '';

    if (this.gl && !this.contextLost) {
      this.uploadCloudToGpu(cloud);
    }
  }

  private uploadCloudToGpu(cloud: DecodedSplatCloud): void {
    const gl = this.gl;
    if (!gl) return;
    const n = cloud.count;
    this.destroyTextures();
    const maxTex = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    this.texWidth = Math.max(1, Math.min(maxTex, Math.ceil(Math.sqrt(n))));
    const texHeight = Math.max(1, Math.ceil(n / this.texWidth));
    const texels = this.texWidth * texHeight;

    const posData = new Float32Array(texels * 4);
    const scaleData = new Float32Array(texels * 4);
    const rotData = new Float32Array(texels * 4);
    const colorData = new Float32Array(texels * 4);

    for (let i = 0; i < n; i++) {
      posData[i * 4] = cloud.positions[i * 3]!;
      posData[i * 4 + 1] = cloud.positions[i * 3 + 1]!;
      posData[i * 4 + 2] = cloud.positions[i * 3 + 2]!;
      posData[i * 4 + 3] = 1;

      scaleData[i * 4] = cloud.scales[i * 3]!;
      scaleData[i * 4 + 1] = cloud.scales[i * 3 + 1]!;
      scaleData[i * 4 + 2] = cloud.scales[i * 3 + 2]!;
      scaleData[i * 4 + 3] = 0;

      rotData[i * 4] = cloud.rotations[i * 4]!;
      rotData[i * 4 + 1] = cloud.rotations[i * 4 + 1]!;
      rotData[i * 4 + 2] = cloud.rotations[i * 4 + 2]!;
      rotData[i * 4 + 3] = cloud.rotations[i * 4 + 3]!;

      colorData[i * 4] = cloud.colors[i * 4]! / 255;
      colorData[i * 4 + 1] = cloud.colors[i * 4 + 1]! / 255;
      colorData[i * 4 + 2] = cloud.colors[i * 4 + 2]! / 255;
      colorData[i * 4 + 3] = cloud.colors[i * 4 + 3]! / 255;
    }

    this.posTex = createFloatTexture(gl, this.texWidth, texHeight, posData);
    this.scaleTex = createFloatTexture(gl, this.texWidth, texHeight, scaleData);
    this.rotTex = createFloatTexture(gl, this.texWidth, texHeight, rotData);
    this.colorTex = createFloatTexture(gl, this.texWidth, texHeight, colorData);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.indexVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.sortedIndices.byteLength, gl.DYNAMIC_DRAW);
  }

  /** Returns the current live camera position and facing yaw for directional entryPose capture. */
  getCurrentPose(): SplatSpawnPose {
    const deg = ((this.camera.yawRad * 180) / Math.PI) % 360;
    const normalizedDeg = deg > 180 ? deg - 360 : deg < -180 ? deg + 360 : deg;
    return {
      position: [
        Number(this.camera.x.toFixed(3)),
        Number(this.camera.y.toFixed(3)),
        Number(this.camera.z.toFixed(3)),
      ],
      yawDeg: Number(normalizedDeg.toFixed(1)),
      moveRadiusMeters: this.spawnPose.moveRadiusMeters,
    };
  }

  getPitchDeg(): number {
    return Number(((this.camera.pitchRad * 180) / Math.PI).toFixed(1));
  }

  setCameraPose(pos: readonly [number, number, number], yawDeg: number, pitchDeg: number): void {
    let yawRad = (yawDeg * Math.PI) / 180;
    if (this.yawLock) {
      yawRad = clampRelativeYawRad(yawRad, this.yawLock.centerRad, this.yawLock.maxDevRad);
    }
    this.camera = {
      x: pos[0],
      y: pos[1],
      z: pos[2],
      yawRad,
      pitchRad: Math.max(-1.15, Math.min(1.15, (pitchDeg * Math.PI) / 180)),
    };
    this.targetCameraY = pos[1];
    this.lastSortKey = '';
  }

  updateSpawnPose(spawnPose: SplatSpawnPose): void {
    this.spawnPose = spawnPose;
    this.recomputeTargetEyeHeight();
    if (this.walkGrid) {
      this.distanceFromSpawn = Math.hypot(
        this.camera.x - this.spawnPose.position[0],
        this.camera.z - this.spawnPose.position[2],
      );
      return;
    }
    const clamped = clampPositionToSpawnRadius(
      this.spawnPose,
      this.camera.x,
      this.camera.y,
      this.camera.z,
    );
    this.camera.x = clamped.x;
    this.camera.y = clamped.y;
    this.camera.z = clamped.z;
    this.targetCameraY = clamped.y;
    this.distanceFromSpawn = clamped.distanceFromSpawn;
    this.atClampBoundary = clamped.clamped;
  }

  resetCameraToSpawn(): void {
    const [sx, sy, sz] = this.spawnPose.position;
    let yawRad = (this.spawnPose.yawDeg * Math.PI) / 180;
    if (this.yawLock) {
      yawRad = clampRelativeYawRad(yawRad, this.yawLock.centerRad, this.yawLock.maxDevRad);
    }
    this.camera = {
      x: sx,
      y: sy,
      z: sz,
      yawRad,
      pitchRad: 0,
    };
    this.recomputeTargetEyeHeight();
    this.distanceFromSpawn = 0;
    this.atClampBoundary = false;
    this.lastSortKey = '';
  }

  /** Step camera movement & look deltas with WalkGrid sliding-capsule containment or spawnPose clamp fallback. */
  stepCamera(input: {
    forward: number; // -1..1
    strafe: number; // -1..1
    yawDeltaRad: number;
    pitchDeltaRad: number;
    dtSec: number;
  }): void {
    this.camera.yawRad += input.yawDeltaRad;
    if (this.yawLock) {
      this.camera.yawRad = clampRelativeYawRad(
        this.camera.yawRad,
        this.yawLock.centerRad,
        this.yawLock.maxDevRad,
      );
    }
    this.camera.pitchRad = Math.max(-1.15, Math.min(1.15, this.camera.pitchRad + input.pitchDeltaRad));

    const speed = Math.min(2.4, Math.max(0.45, this.spawnPose.moveRadiusMeters * 0.5)); // meters / sec scaled to room radius
    const sinY = Math.sin(this.camera.yawRad);
    const cosY = Math.cos(this.camera.yawRad);
    // Forward in XZ = (-sinY, -cosY); Right = (cosY, -sinY)
    const stepX = (-sinY * input.forward + cosY * input.strafe) * speed * input.dtSec;
    const stepZ = (-cosY * input.forward - sinY * input.strafe) * speed * input.dtSec;

    if (this.walkGrid) {
      const slid = resolveWalkGridSlide(
        this.walkGrid,
        [this.camera.x, this.targetCameraY, this.camera.z],
        [this.camera.x + stepX, this.targetCameraY, this.camera.z + stepZ],
        0.22,
        0.3,
        this.solidObstacles,
      );
      this.camera.x = slid.x;
      this.camera.z = slid.z;
      if (slid.floorY !== null) {
        this.targetCameraY = slid.floorY + this.targetEyeHeight;
      }
      const lerp = Math.min(1, Math.max(0.05, input.dtSec * 12));
      this.camera.y += (this.targetCameraY - this.camera.y) * lerp;
      this.distanceFromSpawn = Math.hypot(
        this.camera.x - this.spawnPose.position[0],
        this.camera.z - this.spawnPose.position[2],
      );
      this.atClampBoundary = slid.collided;
      return;
    }

    const obsSlid = resolveDynamicCircleSlide(
      this.camera.x + stepX,
      this.camera.z + stepZ,
      this.solidObstacles,
      0.22,
    );
    const clamped = clampPositionToSpawnRadius(
      this.spawnPose,
      obsSlid.x,
      this.camera.y,
      obsSlid.z,
    );
    this.camera.x = clamped.x;
    this.camera.y = clamped.y;
    this.camera.z = clamped.z;
    this.targetCameraY = clamped.y;
    this.distanceFromSpawn = clamped.distanceFromSpawn;
    this.atClampBoundary = clamped.clamped || obsSlid.collided;
  }

  private sortBackToFront(): void {
    const cloud = this.cloud;
    if (!cloud || cloud.count === 0) {
      this.visibleCount = 0;
      return;
    }

    const key = `${this.camera.x.toFixed(3)},${this.camera.y.toFixed(3)},${this.camera.z.toFixed(3)},${this.camera.yawRad.toFixed(3)},${this.camera.pitchRad.toFixed(3)}`;
    if (key === this.lastSortKey) return;
    this.lastSortKey = key;

    const n = cloud.count;
    const pos = cloud.positions;
    const m = this.modelViewMat;
    // Camera-space Z via Row-2 dot product of uModelView: mv[2]*x + mv[6]*y + mv[10]*z + mv[14]
    const m2 = m[2]!;
    const m6 = m[6]!;
    const m10 = m[10]!;
    const m14 = m[14]!;

    let minD = Infinity;
    let maxD = -Infinity;
    let vis = 0;
    for (let i = 0; i < n; i++) {
      const d = -(m2 * pos[i * 3]! + m6 * pos[i * 3 + 1]! + m10 * pos[i * 3 + 2]! + m14);
      this.depths[i] = d;
      if (d > 0.05) {
        vis++;
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
      }
    }

    if (vis === 0) {
      this.visibleCount = 0;
      return;
    }

    const buckets = this.buckets;
    buckets.fill(0);
    const invRange = maxD > minD ? (SORT_BUCKETS - 1) / (maxD - minD) : 0;

    // Invert bucket index so farthest depths go FIRST (back-to-front painter's order)
    for (let i = 0; i < n; i++) {
      const d = this.depths[i]!;
      if (d <= 0.05) continue;
      const b = SORT_BUCKETS - 1 - Math.min(SORT_BUCKETS - 1, Math.max(0, ((d - minD) * invRange) | 0));
      buckets[b] = (buckets[b] ?? 0) + 1;
    }

    let acc = 0;
    for (let b = 0; b < SORT_BUCKETS; b++) {
      const c = buckets[b]!;
      buckets[b] = acc;
      acc += c;
    }

    const out = this.sortedIndices;
    for (let i = 0; i < n; i++) {
      const d = this.depths[i]!;
      if (d <= 0.05) continue;
      const b = SORT_BUCKETS - 1 - Math.min(SORT_BUCKETS - 1, Math.max(0, ((d - minD) * invRange) | 0));
      const dst = buckets[b]!;
      buckets[b] = dst + 1;
      out[dst] = i;
    }
    this.visibleCount = vis;
    this.lastMinD = minD;
    this.lastMaxD = maxD;

    if (this.gl && this.indexVbo) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.indexVbo);
      this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, out.subarray(0, vis));
    }
  }

  render(): void {
    if (this.contextLost) return;
    computeViewMatrix(this.camera, this.viewMat);
    mulMat4(this.viewMat, this.modelMat, this.modelViewMat);
    extractMat3FromMat4(this.viewMat, this.viewRotMat);
    mulMat3(this.viewRotMat, this.modelRotMat, this.modelRotViewMat);
    this.sortBackToFront();

    const W = this.canvas.width;
    const H = this.canvas.height;
    const fovYRad = (this.fovYDeg * Math.PI) / 180;
    const tanHalfY = Math.tan(fovYRad * 0.5);
    const tanHalfX = tanHalfY * (W / Math.max(1, H));
    const focalY = (0.5 * H) / tanHalfY;
    const focalX = focalY;

    if (this.gl && this.program && this.vao) {
      const gl = this.gl;
      gl.viewport(0, 0, W, H);
      if (this.atmosphere.fogDensity > 0) {
        gl.clearColor(
          this.atmosphere.fogColor[0],
          this.atmosphere.fogColor[1],
          this.atmosphere.fogColor[2],
          1.0,
        );
      } else {
        gl.clearColor(0.045, 0.055, 0.082, 1.0);
      }
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (this.visibleCount === 0 || !this.posTex || !this.scaleTex || !this.rotTex || !this.colorTex) {
        this.onAfterRenderCb?.();
        return;
      }

      gl.useProgram(this.program);
      gl.uniformMatrix4fv(this.uModelLoc, false, this.modelMat);
      gl.uniformMatrix4fv(this.uModelViewLoc, false, this.modelViewMat);
      gl.uniformMatrix3fv(this.uModelRotViewLoc, false, this.modelRotViewMat);
      gl.uniform1f(this.uModelScaleLoc, this.transform.scale);
      gl.uniform1f(this.uAntialiasedLoc, this.cloud?.antialiased ? 1.0 : 0.0);
      if (this.cropBox) {
        gl.uniform1f(this.uCropEnabledLoc, 1.0);
        gl.uniform3f(
          this.uCropMinLoc,
          this.cropBox.min[0],
          this.cropBox.min[1],
          this.cropBox.min[2],
        );
        gl.uniform3f(
          this.uCropMaxLoc,
          this.cropBox.max[0],
          this.cropBox.max[1],
          this.cropBox.max[2],
        );
      } else {
        gl.uniform1f(this.uCropEnabledLoc, 0.0);
      }
      gl.uniform4f(
        this.uColorTintExposureLoc,
        this.atmosphere.tint[0],
        this.atmosphere.tint[1],
        this.atmosphere.tint[2],
        this.atmosphere.exposure,
      );
      gl.uniform4f(
        this.uFogColorDensityLoc,
        this.atmosphere.fogColor[0],
        this.atmosphere.fogColor[1],
        this.atmosphere.fogColor[2],
        this.atmosphere.fogDensity,
      );
      gl.uniform2f(this.uViewportLoc, W, H);
      gl.uniform2f(this.uFocalLoc, focalX, focalY);
      gl.uniform2f(this.uTanFovLoc, tanHalfX, tanHalfY);
      gl.uniform1i(this.uTexWidthLoc, this.texWidth);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.posTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.scaleTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.rotTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.colorTex);

      const plan = this.standeePass?.planFrame(
        this.viewMat,
        this.camera.x,
        this.camera.z,
        this.camera.pitchRad,
        this.visibleCount,
        this.lastMinD,
        this.lastMaxD,
        this.buckets,
      );
      if (!plan) {
        gl.bindVertexArray(this.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.visibleCount);
        gl.bindVertexArray(null);
        this.onAfterRenderCb?.();
        return;
      }

      for (const op of plan.ops) {
        if (op.kind === 'splats') {
          if (op.count <= 0) continue;
          gl.useProgram(this.program);
          gl.bindVertexArray(this.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.indexVbo);
          gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, op.start * 4);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, op.count);
        } else {
          this.standeePass!.drawGlItem(
            gl,
            plan.items[op.index]!,
            this.viewMat,
            this.atmosphere,
            W,
            H,
            focalX,
            focalY,
          );
        }
      }

      // Reset splatVao attribute 1 offset back to 0 at frame end
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.indexVbo);
      gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
      gl.bindVertexArray(null);
      this.onAfterRenderCb?.();
      return;
    }

    // Safe software Canvas2D projection fallback when WebGL2 is unavailable
    if (this.ctx2d && this.cloud) {
      const ctx = this.ctx2d;
      const atm = this.atmosphere;
      const crop = this.cropBox;
      if (atm.fogDensity > 0) {
        ctx.fillStyle = `rgb(${Math.round(atm.fogColor[0] * 255)},${Math.round(atm.fogColor[1] * 255)},${Math.round(atm.fogColor[2] * 255)})`;
      } else {
        ctx.fillStyle = '#0b0e15';
      }
      ctx.fillRect(0, 0, W, H);
      const pos = this.cloud.positions;
      const scales = this.cloud.scales;
      const cols = this.cloud.colors;
      const m = this.modelViewMat;
      const mm = this.modelMat;
      const modelScale = this.transform.scale;
      const drawSplatRange = (start: number, end: number) => {
        for (let k = start; k < end; k++) {
          const i = this.sortedIndices[k]!;
          const px = pos[i * 3]!;
          const py = pos[i * 3 + 1]!;
          const pz = pos[i * 3 + 2]!;
          if (crop) {
            const wx = mm[0]! * px + mm[4]! * py + mm[8]! * pz + mm[12]!;
            const wy = mm[1]! * px + mm[5]! * py + mm[9]! * pz + mm[13]!;
            const wz = mm[2]! * px + mm[6]! * py + mm[10]! * pz + mm[14]!;
            if (
              wx < crop.min[0] ||
              wx > crop.max[0] ||
              wy < crop.min[1] ||
              wy > crop.max[1] ||
              wz < crop.min[2] ||
              wz > crop.max[2]
            ) {
              continue;
            }
          }
          const vx = m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!;
          const vy = m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!;
          const vz = m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!;
          if (vz >= -0.15) continue;
          const depth = -vz;
          const sx = W * 0.5 + (vx * focalX) / depth;
          const sy = H * 0.5 - (vy * focalY) / depth;
          const rad = Math.min(
            80,
            Math.max(1.5, ((scales[i * 3]! + scales[i * 3 + 1]!) * 0.5 * modelScale * focalY) / depth),
          );
          if (sx + rad < 0 || sx - rad > W || sy + rad < 0 || sy - rad > H) continue;
          const gr = Math.min(1, (cols[i * 4]! / 255) * atm.tint[0] * atm.exposure);
          const gg = Math.min(1, (cols[i * 4 + 1]! / 255) * atm.tint[1] * atm.exposure);
          const gb = Math.min(1, (cols[i * 4 + 2]! / 255) * atm.tint[2] * atm.exposure);
          const fog = atm.fogDensity > 0 ? Math.exp(-depth * atm.fogDensity) : 1;
          const r = Math.round((atm.fogColor[0] * (1 - fog) + gr * fog) * 255);
          const g = Math.round((atm.fogColor[1] * (1 - fog) + gg * fog) * 255);
          const b = Math.round((atm.fogColor[2] * (1 - fog) + gb * fog) * 255);
          ctx.fillStyle = `rgba(${r},${g},${b},${((cols[i * 4 + 3]! / 255) * 0.72).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      const plan = this.standeePass?.planFrame(
        this.viewMat,
        this.camera.x,
        this.camera.z,
        this.camera.pitchRad,
        this.visibleCount,
        this.lastMinD,
        this.lastMaxD,
        this.buckets,
      );
      if (!plan) {
        drawSplatRange(0, this.visibleCount);
      } else {
        for (const op of plan.ops) {
          if (op.kind === 'splats') {
            drawSplatRange(op.start, op.start + op.count);
          } else {
            this.standeePass!.drawCanvas2dItem(
              ctx,
              plan.items[op.index]!,
              this.viewMat,
              atm,
              W,
              H,
              focalX,
              focalY,
            );
          }
        }
      }
    }
    this.onAfterRenderCb?.();
  }

  getTelemetry(fps: number): SplatTelemetry {
    return {
      fps: Math.round(fps),
      gaussianCount: this.cloud?.count ?? 0,
      rendererKind: this.rendererKind,
      distanceFromSpawn: Number(this.distanceFromSpawn.toFixed(2)),
      moveRadiusMeters: this.spawnPose.moveRadiusMeters,
      atClampBoundary: this.atClampBoundary,
      hasWalkGrid: this.walkGrid !== null,
      standeeCount: this.pendingStandees.length,
    };
  }

  private destroyTextures(): void {
    if (!this.gl) return;
    if (this.posTex) this.gl.deleteTexture(this.posTex);
    if (this.scaleTex) this.gl.deleteTexture(this.scaleTex);
    if (this.rotTex) this.gl.deleteTexture(this.rotTex);
    if (this.colorTex) this.gl.deleteTexture(this.colorTex);
    this.posTex = null;
    this.scaleTex = null;
    this.rotTex = null;
    this.colorTex = null;
  }

  /** Releases all WebGL2 textures, VAOs, buffers, and programs cleanly (1-active-room GPU ceiling). */
  disposeGpuResources(): void {
    this.standeePass?.disposeGpu();
    this.destroyTextures();
    if (this.gl) {
      if (this.quadVbo) this.gl.deleteBuffer(this.quadVbo);
      if (this.indexVbo) this.gl.deleteBuffer(this.indexVbo);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.quadVbo = null;
    this.indexVbo = null;
    this.vao = null;
    this.program = null;
    this.uModelLoc =
      this.uModelViewLoc =
      this.uModelRotViewLoc =
      this.uModelScaleLoc =
      this.uAntialiasedLoc =
      this.uCropEnabledLoc =
      this.uCropMinLoc =
      this.uCropMaxLoc =
      this.uColorTintExposureLoc =
      this.uFogColorDensityLoc =
      this.uViewportLoc =
      this.uFocalLoc =
      this.uTanFovLoc =
      this.uTexWidthLoc =
        null;
  }

  dispose(): void {
    this.disposed = true;
    this.onAfterRenderCb = null;
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    this.disposeGpuResources();
    this.standeePass = null;
    this.standeePassPromise = null;
    this.pendingStandees = [];
    this.solidObstacles = [];
    this.gl = null;
    this.ctx2d = null;
    this.cloud = null;
  }
}
