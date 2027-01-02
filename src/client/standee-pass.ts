// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/standee-pass.ts
// Lazy-loaded (< 4 KiB gz) WebGL2 TEXTURE_2D_ARRAY standee billboard + premultiplied
// contact-shadow fog + procedural role silhouette + Canvas2D fallback pass.
// Loaded on demand by BakedSplatRenderer only when a room has placed occupant/prop standees.

import type { SplatAtmosphere } from '../shared/splat-math.js';
import {
  MAX_ACTIVE_STANDEES,
  MAX_CONTACT_SHADOW_RADIUS_METERS,
  clampStandeeWidthMeters,
  computeContactShadowFogRgba,
  computeInterleavedSplatSlices,
  computeStandeeProximityState,
  computeStandeeSplitDepth,
  premultiplyAndDilateRgba,
  selectStandeeDirectionLayer,
  type InterleavedDrawOp,
  type StandeeSliceItem,
} from '../shared/standee-math.js';
import type { StandeeRenderEntry, StandeeRoleKind } from './splat-renderer.js';

export const STANDEE_VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad;

uniform mat4 uView;
uniform vec3 uFootPos;
uniform vec3 uRightAxis;
uniform vec2 uSize;
uniform vec2 uViewport;
uniform vec2 uFocal;

out vec2 vUv;
out float vDepth;

void main() {
  vec3 worldPos = uFootPos + uRightAxis * (aQuad.x * uSize.x) + vec3(0.0, aQuad.y * uSize.y, 0.0);
  vec4 cam = uView * vec4(worldPos, 1.0);
  float w = max(0.05, -cam.z);
  vec2 clipXY = vec2(
    (cam.x * uFocal.x) / (0.5 * uViewport.x),
    (cam.y * uFocal.y) / (0.5 * uViewport.y)
  );
  gl_Position = vec4(clipXY, 0.0, w);
  vUv = vec2(aQuad.x + 0.5, 1.0 - aQuad.y);
  vDepth = w;
}
`;

export const STANDEE_FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;
precision highp sampler2DArray;

uniform sampler2DArray uStandeeTex;
uniform float uLayer;
uniform float uFadeAlpha;
uniform vec4 uColorTintExposure;
uniform vec4 uFogColorDensity;

in vec2 vUv;
in float vDepth;
out vec4 fragColor;

void main() {
  vec4 tex = texture(uStandeeTex, vec3(vUv, uLayer)) * uFadeAlpha;
  if (tex.a < 0.01) discard;
  vec3 lit = clamp(tex.rgb * uColorTintExposure.rgb * uColorTintExposure.w, vec3(0.0), vec3(tex.a));
  float fogFactor = exp(-max(0.0, vDepth) * uFogColorDensity.w);
  fragColor = vec4(mix(lit, uFogColorDensity.rgb * tex.a, 1.0 - fogFactor), tex.a);
}
`;

export const SHADOW_VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad;

uniform mat4 uView;
uniform vec3 uFootPos;
uniform float uRadius;
uniform vec2 uViewport;
uniform vec2 uFocal;

out vec2 vLocal;
out float vDepth;

void main() {
  vec2 local = vec2(aQuad.x * 2.0, (aQuad.y - 0.5) * 2.0);
  vec3 worldPos = uFootPos + vec3(local.x * uRadius, 0.015, local.y * uRadius);
  vec4 cam = uView * vec4(worldPos, 1.0);
  float w = max(0.05, -cam.z);
  vec2 clipXY = vec2(
    (cam.x * uFocal.x) / (0.5 * uViewport.x),
    (cam.y * uFocal.y) / (0.5 * uViewport.y)
  );
  gl_Position = vec4(clipXY, 0.0, w);
  vLocal = local;
  vDepth = w;
}
`;

export const SHADOW_FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

uniform float uShadowOpacity;
uniform vec4 uFogColorDensity;

in vec2 vLocal;
in float vDepth;
out vec4 fragColor;

void main() {
  float r2 = dot(vLocal, vLocal);
  if (r2 >= 1.0) discard;
  float shadowAlpha = uShadowOpacity * exp(-3.2 * r2) * (1.0 - r2);
  if (shadowAlpha < 0.006) discard;
  float fogFactor = exp(-max(0.0, vDepth) * uFogColorDensity.w);
  fragColor = vec4(uFogColorDensity.rgb * ((1.0 - fogFactor) * shadowAlpha), shadowAlpha);
}
`;

const ROLE_PALETTE: Record<StandeeRoleKind | 'prop', readonly [number, number, number]> = {
  npc: [212, 206, 192],
  merchant: [232, 182, 88],
  guard: [130, 174, 224],
  hostile: [218, 92, 84],
  companion: [96, 212, 162],
  prop: [198, 154, 102],
};

const PROCEDURAL_W = 48;
const PROCEDURAL_H = 96;

/**
 * Pure zero-DOM premultiplied RGBA procedural role-coded silhouette standee (`48x96`)
 * so placed 3D occupants & props render immediately even before custom PNG/WebP art is uploaded.
 */
export function rasterizeProceduralStandee(
  kind: 'occupant' | 'prop',
  role?: StandeeRoleKind,
): Uint8Array {
  const accent = ROLE_PALETTE[kind === 'prop' ? 'prop' : role ?? 'npc'];
  const raw = new Uint8ClampedArray(PROCEDURAL_W * PROCEDURAL_H * 4);

  for (let y = 0; y < PROCEDURAL_H; y++) {
    const ny = y / (PROCEDURAL_H - 1);
    for (let x = 0; x < PROCEDURAL_W; x++) {
      const nx = (x / (PROCEDURAL_W - 1)) * 2 - 1;
      let cov = 0;
      let isEmblem = false;
      let edgeRim = 0;

      if (kind === 'prop') {
        const inside = Math.max(Math.abs(nx) / 0.56, Math.abs(ny - 0.56) / 0.36);
        if (inside < 1.0) {
          cov = Math.min(1, (1.0 - inside) * 6);
          edgeRim = inside > 0.78 ? 1 : 0;
          if (Math.hypot(nx, (ny - 0.52) * 1.4) < 0.22) isEmblem = true;
        }
      } else {
        const headD = Math.hypot(nx / 0.24, (ny - 0.16) / 0.105);
        const halfW =
          ny < 0.25
            ? 0
            : ny < 0.42
              ? 0.22 + ((ny - 0.25) / 0.17) * 0.36
              : 0.58 - ((ny - 0.42) / 0.58) * 0.14;
        const bodyDist = ny >= 0.25 && ny <= 0.96 ? Math.abs(nx) / Math.max(0.01, halfW) : 2;
        const best = Math.min(headD, bodyDist);
        if (best < 1.0) {
          cov = Math.min(1, (1.0 - best) * 5.5);
          edgeRim = best > 0.76 ? 1 : 0;
          if (Math.hypot(nx / 0.18, (ny - 0.43) / 0.085) < 1.0) isEmblem = true;
        }
      }

      if (cov <= 0.005) continue;
      const shade = 0.52 + (1 - ny) * 0.35 + edgeRim * 0.22;
      const idx = (y * PROCEDURAL_W + x) * 4;
      raw[idx] = isEmblem ? accent[0] : Math.min(255, Math.round((32 + accent[0] * 0.38) * shade));
      raw[idx + 1] = isEmblem ? accent[1] : Math.min(255, Math.round((36 + accent[1] * 0.38) * shade));
      raw[idx + 2] = isEmblem ? accent[2] : Math.min(255, Math.round((46 + accent[2] * 0.38) * shade));
      raw[idx + 3] = Math.round(cov * 246);
    }
  }

  return premultiplyAndDilateRgba(raw, PROCEDURAL_W, PROCEDURAL_H);
}

interface StandeeRuntimeRecord {
  entry: StandeeRenderEntry;
  clampedWidth: number;
  lastLayer: number;
  lastBillboardYawRad: number;
  texture: WebGLTexture | null;
  loadedUrl: string | null;
  layerCount: number;
  canvas2dImg: HTMLImageElement | null;
}

export interface VisibleStandeeFrameItem {
  readonly rec: StandeeRuntimeRecord;
  readonly footDepth: number;
  readonly splitDepth: number;
  readonly billboardYawRad: number;
  readonly fadeAlpha: number;
  readonly layer: number;
}

function compileAndLink(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const mk = (type: number, src: string): WebGLShader => {
    const sh = gl.createShader(type);
    if (!sh) throw new Error('WebGL2 failed to allocate standee shader');
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) ?? 'shader compile error';
      gl.deleteShader(sh);
      throw new Error(`Standee shader compile failed: ${log}`);
    }
    return sh;
  };
  const vs = mk(gl.VERTEX_SHADER, vsSrc);
  const fs = mk(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('WebGL2 failed to allocate standee program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'link failed';
    gl.deleteProgram(prog);
    throw new Error(`Standee program link failed: ${log}`);
  }
  return prog;
}

export class StandeeRenderPass {
  private gl: WebGL2RenderingContext | null = null;
  private standeeProgram: WebGLProgram | null = null;
  private shadowProgram: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private uStView: WebGLUniformLocation | null = null;
  private uStFoot: WebGLUniformLocation | null = null;
  private uStRight: WebGLUniformLocation | null = null;
  private uStSize: WebGLUniformLocation | null = null;
  private uStViewport: WebGLUniformLocation | null = null;
  private uStFocal: WebGLUniformLocation | null = null;
  private uStLayer: WebGLUniformLocation | null = null;
  private uStFade: WebGLUniformLocation | null = null;
  private uStTintExp: WebGLUniformLocation | null = null;
  private uStFog: WebGLUniformLocation | null = null;
  private uShView: WebGLUniformLocation | null = null;
  private uShFoot: WebGLUniformLocation | null = null;
  private uShRadius: WebGLUniformLocation | null = null;
  private uShViewport: WebGLUniformLocation | null = null;
  private uShFocal: WebGLUniformLocation | null = null;
  private uShOpacity: WebGLUniformLocation | null = null;
  private uShFog: WebGLUniformLocation | null = null;
  private records: StandeeRuntimeRecord[] = [];
  private readonly preloadedImages = new Map<string, HTMLImageElement>();
  private genSeq = 0;

  initGl(gl: WebGL2RenderingContext): void {
    this.gl = gl;
    const stProg = compileAndLink(gl, STANDEE_VERTEX_SHADER_SRC, STANDEE_FRAGMENT_SHADER_SRC);
    this.standeeProgram = stProg;
    this.uStView = gl.getUniformLocation(stProg, 'uView');
    this.uStFoot = gl.getUniformLocation(stProg, 'uFootPos');
    this.uStRight = gl.getUniformLocation(stProg, 'uRightAxis');
    this.uStSize = gl.getUniformLocation(stProg, 'uSize');
    this.uStViewport = gl.getUniformLocation(stProg, 'uViewport');
    this.uStFocal = gl.getUniformLocation(stProg, 'uFocal');
    this.uStLayer = gl.getUniformLocation(stProg, 'uLayer');
    this.uStFade = gl.getUniformLocation(stProg, 'uFadeAlpha');
    this.uStTintExp = gl.getUniformLocation(stProg, 'uColorTintExposure');
    this.uStFog = gl.getUniformLocation(stProg, 'uFogColorDensity');
    gl.useProgram(stProg);
    gl.uniform1i(gl.getUniformLocation(stProg, 'uStandeeTex'), 4);

    const shProg = compileAndLink(gl, SHADOW_VERTEX_SHADER_SRC, SHADOW_FRAGMENT_SHADER_SRC);
    this.shadowProgram = shProg;
    this.uShView = gl.getUniformLocation(shProg, 'uView');
    this.uShFoot = gl.getUniformLocation(shProg, 'uFootPos');
    this.uShRadius = gl.getUniformLocation(shProg, 'uRadius');
    this.uShViewport = gl.getUniformLocation(shProg, 'uViewport');
    this.uShFocal = gl.getUniformLocation(shProg, 'uFocal');
    this.uShOpacity = gl.getUniformLocation(shProg, 'uShadowOpacity');
    this.uShFog = gl.getUniformLocation(shProg, 'uFogColorDensity');

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('WebGL2 failed to create standee VAO');
    gl.bindVertexArray(vao);
    this.vao = vao;
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0, 0.5, 0, -0.5, 1, 0.5, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.quadVbo = vbo;
    gl.bindVertexArray(null);

    this.reuploadAllTextures();
  }

  setEntries(entries: readonly StandeeRenderEntry[]): void {
    const seq = ++this.genSeq;
    const prevById = new Map(this.records.map((r) => [r.entry.id, r]));
    const next: StandeeRuntimeRecord[] = [];
    const kept = new Set<string>();

    for (const entry of entries.slice(0, MAX_ACTIVE_STANDEES)) {
      kept.add(entry.id);
      const prev = prevById.get(entry.id);
      const clampedWidth = clampStandeeWidthMeters(entry.kind, entry.worldWidthMeters);
      const rec: StandeeRuntimeRecord = prev
        ? { ...prev, entry, clampedWidth }
        : {
            entry,
            clampedWidth,
            lastLayer: 0,
            lastBillboardYawRad: 0,
            texture: null,
            loadedUrl: null,
            layerCount: 1,
            canvas2dImg: null,
          };
      if (this.gl && !rec.texture && !entry.colliderOnly) {
        this.uploadProcedural(rec);
      }
      if (entry.preloadImageUrls && typeof Image === 'function') {
        const opaqueOrigin = typeof window !== 'undefined' && window.origin === 'null';
        for (const pUrl of entry.preloadImageUrls) {
          if (pUrl && !this.preloadedImages.has(pUrl)) {
            const pre = new Image();
            if (opaqueOrigin) pre.crossOrigin = 'anonymous';
            pre.decoding = 'async';
            pre.src = pUrl;
            this.preloadedImages.set(pUrl, pre);
          }
        }
      }
      if (
        entry.imageUrl &&
        (entry.imageUrl !== rec.loadedUrl || rec.layerCount !== Math.max(1, entry.frameCount)) &&
        typeof Image === 'function'
      ) {
        this.loadImageArray(rec, entry.imageUrl, seq);
      }
      next.push(rec);
    }

    if (this.gl) {
      for (const [id, prev] of prevById) {
        if (!kept.has(id) && prev.texture) {
          this.gl.deleteTexture(prev.texture);
          prev.texture = null;
        }
      }
    }
    this.records = next;
  }

  private createTextureArray(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    layers: number,
    layerBytes: readonly Uint8Array[],
  ): WebGLTexture {
    const tex = gl.createTexture();
    if (!tex) throw new Error('WebGL2 failed to create standee TEXTURE_2D_ARRAY');
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, w, h, layers);
    for (let l = 0; l < layers; l++) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, layerBytes[l]!);
    }
    return tex;
  }

  private uploadProcedural(rec: StandeeRuntimeRecord): void {
    const gl = this.gl;
    if (!gl) return;
    if (rec.texture) {
      gl.deleteTexture(rec.texture);
      rec.texture = null;
    }
    rec.texture = this.createTextureArray(gl, PROCEDURAL_W, PROCEDURAL_H, 1, [
      rasterizeProceduralStandee(rec.entry.kind, rec.entry.role),
    ]);
    rec.layerCount = 1;
  }

  private reuploadAllTextures(): void {
    for (const rec of this.records) {
      rec.texture = null;
      rec.loadedUrl = null;
      this.uploadProcedural(rec);
      if (rec.entry.imageUrl && typeof Image === 'function') {
        this.loadImageArray(rec, rec.entry.imageUrl, this.genSeq);
      }
    }
  }

  private applyLoadedImage(rec: StandeeRuntimeRecord, img: HTMLImageElement, url: string): void {
    const frames = Math.max(1, rec.entry.frameCount);
    rec.canvas2dImg = img;
    rec.loadedUrl = url;
    rec.layerCount = frames;
    const gl = this.gl;
    if (!gl) return;
    const fw = Math.max(1, Math.floor(img.naturalWidth / frames));
    const fh = Math.max(1, img.naturalHeight);
    const scratch = document.createElement('canvas');
    scratch.width = fw;
    scratch.height = fh;
    const ctx = scratch.getContext('2d');
    if (!ctx) return;
    const layers: Uint8Array[] = [];
    try {
      for (let f = 0; f < frames; f++) {
        ctx.clearRect(0, 0, fw, fh);
        ctx.drawImage(img, f * fw, 0, fw, fh, 0, 0, fw, fh);
        layers.push(premultiplyAndDilateRgba(ctx.getImageData(0, 0, fw, fh).data, fw, fh));
      }
    } catch {
      // Opaque-origin host without CORS headers: preserve procedural standee texture instead of crashing.
      return;
    }
    if (rec.texture) gl.deleteTexture(rec.texture);
    rec.texture = this.createTextureArray(gl, fw, fh, frames, layers);
  }

  private loadImageArray(rec: StandeeRuntimeRecord, url: string, seq: number): void {
    const cached = this.preloadedImages.get(url);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      this.applyLoadedImage(rec, cached, url);
      return;
    }
    const img = new Image();
    if (typeof window !== 'undefined' && window.origin === 'null') {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => {
      this.preloadedImages.set(url, img);
      if (seq !== this.genSeq) return;
      this.applyLoadedImage(rec, img, url);
    };
    img.src = url;
  }

  planFrame(
    viewMat: Float32Array,
    camX: number,
    camZ: number,
    camPitchRad: number,
    visibleSplats: number,
    minD: number,
    maxD: number,
    bucketEnds: Uint32Array,
  ): { items: VisibleStandeeFrameItem[]; ops: InterleavedDrawOp[] } | null {
    if (this.records.length === 0) return null;
    const v2 = viewMat[2]!;
    const v6 = viewMat[6]!;
    const v10 = viewMat[10]!;
    const v14 = viewMat[14]!;
    const items: VisibleStandeeFrameItem[] = [];

    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i]!;
      if (rec.entry.visible === false || rec.entry.colliderOnly) continue;
      const [fx, fy, fz] = rec.entry.position;
      const footDepth = -(v2 * fx + v6 * fy + v10 * fz + v14);
      if (footDepth <= 0.12) continue;

      const prox = computeStandeeProximityState(fx, fz, camX, camZ, rec.lastBillboardYawRad);
      rec.lastBillboardYawRad = prox.billboardYawRad;
      if (prox.fadeAlpha <= 0.005) continue;

      let layer = 0;
      if (rec.entry.fixedLayerIndex !== undefined && rec.entry.fixedLayerIndex >= 0) {
        layer = Math.min(rec.layerCount - 1, rec.entry.fixedLayerIndex);
      } else if (rec.layerCount > 1) {
        layer = Math.min(
          rec.layerCount - 1,
          selectStandeeDirectionLayer(
            rec.entry.frameCount,
            fx,
            fz,
            rec.entry.facingYawDeg,
            camX,
            camZ,
            rec.lastLayer,
            {
              directionOrder: rec.entry.directionOrder,
              azimuthOffsetDeg: rec.entry.azimuthOffsetDeg,
            },
          ),
        );
        rec.lastLayer = layer;
      }

      const splitDepth = computeStandeeSplitDepth(footDepth, rec.entry.worldHeightMeters, camPitchRad);
      items.push({ rec, footDepth, splitDepth, billboardYawRad: prox.billboardYawRad, fadeAlpha: prox.fadeAlpha, layer });
    }

    if (items.length === 0) return null;
    const sliceItems: StandeeSliceItem[] = items.map((s, index) => ({ index, splitDepth: s.splitDepth }));
    const ops = computeInterleavedSplatSlices(visibleSplats, minD, maxD, bucketEnds, sliceItems);
    return { items, ops };
  }

  drawGlItem(
    gl: WebGL2RenderingContext,
    st: VisibleStandeeFrameItem,
    viewMat: Float32Array,
    atm: SplatAtmosphere,
    W: number,
    H: number,
    focalX: number,
    focalY: number,
  ): void {
    if (!this.standeeProgram || !this.shadowProgram || !this.vao) return;
    if (!st.rec.texture) this.uploadProcedural(st.rec);
    const tex = st.rec.texture;
    if (!tex) return;

    const [fx, fy, fz] = st.rec.entry.position;
    const shadowRadius = Math.min(MAX_CONTACT_SHADOW_RADIUS_METERS, Math.max(0.16, st.rec.clampedWidth * 0.36));

    gl.bindVertexArray(this.vao);

    if (st.footDepth > shadowRadius + 0.08) {
      gl.useProgram(this.shadowProgram);
      gl.uniformMatrix4fv(this.uShView, false, viewMat);
      gl.uniform3f(this.uShFoot, fx, fy, fz);
      gl.uniform1f(this.uShRadius, shadowRadius);
      gl.uniform2f(this.uShViewport, W, H);
      gl.uniform2f(this.uShFocal, focalX, focalY);
      gl.uniform1f(this.uShOpacity, 0.44 * st.fadeAlpha);
      gl.uniform4f(this.uShFog, atm.fogColor[0], atm.fogColor[1], atm.fogColor[2], atm.fogDensity);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const footRatio = Math.max(0, Math.min(0.35, st.rec.entry.footBaselineRatio ?? 0));
    const footOffsetMeters = footRatio * st.rec.entry.worldHeightMeters;
    gl.useProgram(this.standeeProgram);
    gl.uniformMatrix4fv(this.uStView, false, viewMat);
    gl.uniform3f(this.uStFoot, fx, fy - footOffsetMeters, fz);
    gl.uniform3f(this.uStRight, Math.cos(st.billboardYawRad), 0, -Math.sin(st.billboardYawRad));
    gl.uniform2f(this.uStSize, st.rec.clampedWidth, st.rec.entry.worldHeightMeters);
    gl.uniform2f(this.uStViewport, W, H);
    gl.uniform2f(this.uStFocal, focalX, focalY);
    gl.uniform1f(this.uStLayer, st.layer);
    gl.uniform1f(this.uStFade, st.fadeAlpha);
    gl.uniform4f(this.uStTintExp, atm.tint[0], atm.tint[1], atm.tint[2], atm.exposure);
    gl.uniform4f(this.uStFog, atm.fogColor[0], atm.fogColor[1], atm.fogColor[2], atm.fogDensity);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  drawCanvas2dItem(
    ctx: CanvasRenderingContext2D,
    st: VisibleStandeeFrameItem,
    vm: Float32Array,
    atm: SplatAtmosphere,
    W: number,
    H: number,
    focalX: number,
    focalY: number,
  ): void {
    const [fx, fy, fz] = st.rec.entry.position;
    const vx = vm[0]! * fx + vm[4]! * fy + vm[8]! * fz + vm[12]!;
    const vy = vm[1]! * fx + vm[5]! * fy + vm[9]! * fz + vm[13]!;
    const vz = vm[2]! * fx + vm[6]! * fy + vm[10]! * fz + vm[14]!;
    if (vz >= -0.15) return;
    const depth = -vz;
    const footSx = W * 0.5 + (vx * focalX) / depth;
    const footSy = H * 0.5 - (vy * focalY) / depth;
    const hPx = (st.rec.entry.worldHeightMeters * focalY) / depth;
    const wPx = (st.rec.clampedWidth * focalX) / depth;
    if (footSx + wPx < 0 || footSx - wPx > W) return;

    const sh = computeContactShadowFogRgba(atm.fogColor, atm.fogDensity, depth, 0.38 * st.fadeAlpha);
    ctx.fillStyle = `rgba(${Math.round(sh[0] * 255)},${Math.round(sh[1] * 255)},${Math.round(sh[2] * 255)},${sh[3].toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(footSx, footSy, wPx * 0.38, Math.max(2, hPx * 0.06), 0, 0, Math.PI * 2);
    ctx.fill();

    if (st.rec.canvas2dImg) {
      const fw = Math.max(1, Math.floor(st.rec.canvas2dImg.naturalWidth / Math.max(1, st.rec.entry.frameCount)));
      const footRatio = Math.max(0, Math.min(0.35, st.rec.entry.footBaselineRatio ?? 0));
      ctx.save();
      ctx.globalAlpha = st.fadeAlpha;
      ctx.drawImage(
        st.rec.canvas2dImg,
        st.layer * fw,
        0,
        fw,
        st.rec.canvas2dImg.naturalHeight,
        footSx - wPx * 0.5,
        footSy - hPx + footRatio * hPx,
        wPx,
        hPx,
      );
      ctx.restore();
    } else {
      const accent = ROLE_PALETTE[st.rec.entry.kind === 'prop' ? 'prop' : st.rec.entry.role ?? 'npc'];
      ctx.fillStyle = `rgba(${accent[0]},${accent[1]},${accent[2]},${(0.75 * st.fadeAlpha).toFixed(2)})`;
      ctx.fillRect(footSx - wPx * 0.32, footSy - hPx * 0.88, wPx * 0.64, hPx * 0.88);
    }
  }

  disposeGpu(): void {
    if (this.gl) {
      for (const rec of this.records) {
        if (rec.texture) {
          this.gl.deleteTexture(rec.texture);
          rec.texture = null;
        }
      }
      if (this.quadVbo) this.gl.deleteBuffer(this.quadVbo);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      if (this.standeeProgram) this.gl.deleteProgram(this.standeeProgram);
      if (this.shadowProgram) this.gl.deleteProgram(this.shadowProgram);
    }
    this.gl = null;
    this.quadVbo = null;
    this.vao = null;
    this.standeeProgram = null;
    this.shadowProgram = null;
  }
}
