// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/splat-renderer.ts
// Zero-dependency WebGL2 instanced EWA 3D Gaussian Splatting renderer (.ply & .spz)
// with O(N) 16-bit counting depth sort, static RGBA32F texelFetch storage, WASD + mouse-look,
// strict spawnPose.moveRadiusMeters clamping, live FPS telemetry, and safe Canvas2D fallback.

import type { DecodedSplatCloud } from '../shared/splat-codec.js';
import {
  DEFAULT_SPLAT_FOV_Y_DEG,
  clampPositionToSpawnRadius,
  composeSplatModelMatrix,
  composeSplatRotationMatrix3,
  computeViewMatrix,
  extractMat3FromMat4,
  mulMat3,
  mulMat4,
  normalizeSplatTransform,
  type SplatCameraState,
  type SplatClampResult,
  type SplatSpawnPose,
  type SplatTransform,
} from '../shared/splat-math.js';

export {
  clampPositionToSpawnRadius,
  computeViewMatrix,
  type SplatCameraState,
  type SplatClampResult,
  type SplatSpawnPose,
  type SplatTransform,
};

export interface SplatTelemetry {
  fps: number;
  gaussianCount: number;
  rendererKind: 'webgl2' | 'canvas2d-fallback';
  distanceFromSpawn: number;
  moveRadiusMeters: number;
  atClampBoundary: boolean;
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in uint aSplatIndex;

uniform sampler2D uPosTex;
uniform sampler2D uScaleTex;
uniform sampler2D uRotTex;
uniform sampler2D uColorTex;
uniform int uTexWidth;

uniform mat4 uModelView;
uniform mat3 uModelRotView;
uniform float uModelScale;
uniform float uAntialiased;
uniform vec2 uViewport;
uniform vec2 uFocal;
uniform vec2 uTanFov;

out vec2 vLocal;
out vec4 vColor;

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

  vec4 cam = uModelView * vec4(pos, 1.0);
  // Camera looks along -Z in view space; cull behind or right on near plane (in post-transform meters)
  if (cam.z > -0.05 || col.a < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vColor = vec4(0.0);
    return;
  }

  vec3 rawScale = texelFetch(uScaleTex, tc, 0).xyz;
  // Scale radii before squaring into V so 0.001x mm/cm scans retain float32 precision in det(cov2d)
  vec3 worldScale = max(vec3(1e-5), rawScale * uModelScale);
  vec4 rot = texelFetch(uRotTex, tc, 0);

  // 3D world covariance V = R * S_world * S_world^T * R^T
  mat3 R = quatToMat3(rot);
  mat3 M = mat3(R[0] * worldScale.x, R[1] * worldScale.y, R[2] * worldScale.z);
  mat3 V = M * transpose(M);

  // Perspective EWA Jacobian at clamped camera coordinates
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

  // uModelRotView = mat3(uView) * R_model (orthonormal SO(3), det === +1)
  mat3 T = J * uModelRotView;
  mat3 cov = T * V * transpose(T);

  // Niantic SPZ FLAG_ANTIALIASED (Mip-Splatting) alpha compensation before 0.30 px^2 low-pass dilation
  float aRaw = cov[0][0];
  float b = cov[0][1];
  float cRaw = cov[1][1];
  float detRaw = max(0.0, aRaw * cRaw - b * b);

  // Low-pass filter (0.30 px^2) prevents sub-pixel aliasing on high-density splats
  float a = aRaw + 0.30;
  float c = cRaw + 0.30;
  float detFilt = max(1e-6, a * c - b * b);
  col.a *= mix(1.0, sqrt(clamp(detRaw / detFilt, 0.0, 1.0)), uAntialiased);
  if (col.a < 0.008) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vColor = vec4(0.0);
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
  vec2 axis1 = e1 * min(180.0, sigmaLimit * sqrt(lambda1));
  vec2 axis2 = e2 * min(180.0, sigmaLimit * sqrt(lambda2));

  // Standard OpenGL perspective NDC from view-space point (cam.z < 0)
  vec2 ndcCenter = vec2(
    (cam.x * uFocal.x) / (-cam.z * 0.5 * uViewport.x),
    (cam.y * uFocal.y) / (-cam.z * 0.5 * uViewport.y)
  );
  vec2 ndcOffset = (aCorner.x * axis1 + aCorner.y * axis2) * (2.0 / uViewport);

  gl_Position = vec4(ndcCenter + ndcOffset, 0.0, 1.0);
  vLocal = aCorner * sigmaLimit;
  vColor = col;
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 vLocal;
in vec4 vColor;
out vec4 fragColor;

void main() {
  float r2 = dot(vLocal, vLocal);
  if (r2 > 7.84) discard;
  float alpha = vColor.a * exp(-0.5 * r2);
  if (alpha < 0.008) discard;
  fragColor = vec4(vColor.rgb * alpha, alpha);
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

  private uModelViewLoc: WebGLUniformLocation | null = null;
  private uModelRotViewLoc: WebGLUniformLocation | null = null;
  private uModelScaleLoc: WebGLUniformLocation | null = null;
  private uAntialiasedLoc: WebGLUniformLocation | null = null;
  private uViewportLoc: WebGLUniformLocation | null = null;
  private uFocalLoc: WebGLUniformLocation | null = null;
  private uTanFovLoc: WebGLUniformLocation | null = null;
  private uTexWidthLoc: WebGLUniformLocation | null = null;

  private cloud: DecodedSplatCloud | null = null;
  private transform: SplatTransform = normalizeSplatTransform();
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

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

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
        preserveDrawingBuffer: true,
      });
      if (!restoredGl) return;
      try {
        this.initWebGL2(restoredGl);
        this.gl = restoredGl;
        this.rendererKind = 'webgl2';
        if (this.cloud) {
          this.uploadCloudToGpu(this.cloud);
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
      preserveDrawingBuffer: true, // Enables Pin Frame (<=44 KB JPEG) directly from WebGL2 canvas!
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
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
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

    this.uModelViewLoc = gl.getUniformLocation(prog, 'uModelView');
    this.uModelRotViewLoc = gl.getUniformLocation(prog, 'uModelRotView');
    this.uModelScaleLoc = gl.getUniformLocation(prog, 'uModelScale');
    this.uAntialiasedLoc = gl.getUniformLocation(prog, 'uAntialiased');
    this.uViewportLoc = gl.getUniformLocation(prog, 'uViewport');
    this.uFocalLoc = gl.getUniformLocation(prog, 'uFocal');
    this.uTanFovLoc = gl.getUniformLocation(prog, 'uTanFov');
    this.uTexWidthLoc = gl.getUniformLocation(prog, 'uTexWidth');

    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'uPosTex'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'uScaleTex'), 1);
    gl.uniform1i(gl.getUniformLocation(prog, 'uRotTex'), 2);
    gl.uniform1i(gl.getUniformLocation(prog, 'uColorTex'), 3);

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

  setCloud(
    cloud: DecodedSplatCloud,
    spawnPose?: SplatSpawnPose,
    transform?: Partial<SplatTransform> | null,
  ): void {
    this.cloud = cloud;
    this.transform = normalizeSplatTransform(transform);
    this.updateModelMatrices();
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

  updateSpawnPose(spawnPose: SplatSpawnPose): void {
    this.spawnPose = spawnPose;
    const clamped = clampPositionToSpawnRadius(
      this.spawnPose,
      this.camera.x,
      this.camera.y,
      this.camera.z,
    );
    this.camera.x = clamped.x;
    this.camera.y = clamped.y;
    this.camera.z = clamped.z;
    this.distanceFromSpawn = clamped.distanceFromSpawn;
    this.atClampBoundary = clamped.clamped;
  }

  resetCameraToSpawn(): void {
    const [sx, sy, sz] = this.spawnPose.position;
    this.camera = {
      x: sx,
      y: sy,
      z: sz,
      yawRad: (this.spawnPose.yawDeg * Math.PI) / 180,
      pitchRad: 0,
    };
    this.distanceFromSpawn = 0;
    this.atClampBoundary = false;
    this.lastSortKey = '';
  }

  /** Step camera movement & look deltas with strict spawnPose.moveRadiusMeters clamping. */
  stepCamera(input: {
    forward: number; // -1..1
    strafe: number; // -1..1
    yawDeltaRad: number;
    pitchDeltaRad: number;
    dtSec: number;
  }): void {
    this.camera.yawRad += input.yawDeltaRad;
    this.camera.pitchRad = Math.max(-1.15, Math.min(1.15, this.camera.pitchRad + input.pitchDeltaRad));

    const speed = Math.min(2.4, Math.max(0.45, this.spawnPose.moveRadiusMeters * 0.5)); // meters / sec scaled to room radius
    const sinY = Math.sin(this.camera.yawRad);
    const cosY = Math.cos(this.camera.yawRad);
    // Forward in XZ = (-sinY, -cosY); Right = (cosY, -sinY)
    const stepX = (-sinY * input.forward + cosY * input.strafe) * speed * input.dtSec;
    const stepZ = (-cosY * input.forward - sinY * input.strafe) * speed * input.dtSec;

    const clamped = clampPositionToSpawnRadius(
      this.spawnPose,
      this.camera.x + stepX,
      this.camera.y,
      this.camera.z + stepZ,
    );
    this.camera.x = clamped.x;
    this.camera.y = clamped.y;
    this.camera.z = clamped.z;
    this.distanceFromSpawn = clamped.distanceFromSpawn;
    this.atClampBoundary = clamped.clamped;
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
      gl.clearColor(0.045, 0.055, 0.082, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (this.visibleCount === 0 || !this.posTex || !this.scaleTex || !this.rotTex || !this.colorTex) {
        this.onAfterRenderCb?.();
        return;
      }

      gl.useProgram(this.program);
      gl.uniformMatrix4fv(this.uModelViewLoc, false, this.modelViewMat);
      gl.uniformMatrix3fv(this.uModelRotViewLoc, false, this.modelRotViewMat);
      gl.uniform1f(this.uModelScaleLoc, this.transform.scale);
      gl.uniform1f(this.uAntialiasedLoc, this.cloud?.antialiased ? 1.0 : 0.0);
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

      gl.bindVertexArray(this.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.visibleCount);
      gl.bindVertexArray(null);
      this.onAfterRenderCb?.();
      return;
    }

    // Safe software Canvas2D projection fallback when WebGL2 is unavailable
    if (this.ctx2d && this.cloud) {
      const ctx = this.ctx2d;
      ctx.fillStyle = '#0b0e15';
      ctx.fillRect(0, 0, W, H);
      const pos = this.cloud.positions;
      const scales = this.cloud.scales;
      const cols = this.cloud.colors;
      const m = this.modelViewMat;
      const modelScale = this.transform.scale;
      for (let k = 0; k < this.visibleCount; k++) {
        const i = this.sortedIndices[k]!;
        const px = pos[i * 3]!;
        const py = pos[i * 3 + 1]!;
        const pz = pos[i * 3 + 2]!;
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
        ctx.fillStyle = `rgba(${cols[i * 4]},${cols[i * 4 + 1]},${cols[i * 4 + 2]},${((cols[i * 4 + 3]! / 255) * 0.72).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, rad, 0, Math.PI * 2);
        ctx.fill();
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
    this.uModelViewLoc = null;
    this.uModelRotViewLoc = null;
    this.uModelScaleLoc = null;
    this.uAntialiasedLoc = null;
    this.uViewportLoc = null;
    this.uFocalLoc = null;
    this.uTanFovLoc = null;
    this.uTexWidthLoc = null;
  }

  dispose(): void {
    this.onAfterRenderCb = null;
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    this.disposeGpuResources();
    this.gl = null;
    this.ctx2d = null;
    this.cloud = null;
  }
}
