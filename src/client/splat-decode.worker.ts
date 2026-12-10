// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/splat-decode.worker.ts
// Module Web Worker decoding .spz / .ply 3DGS clouds off the main thread using Transferable typed arrays.
// Narrowly typed without adding "WebWorker" to tsconfig.client.json (avoids DOM/WebWorker lib collision).

import {
  decodeSplatBytes,
  type DecodeSplatOptions,
  type DecodedSplatCloud,
  type SplatFormat,
} from '../shared/splat-codec.js';

export interface SplatDecodeWorkerRequest {
  id: number;
  buffer: ArrayBuffer;
  format?: SplatFormat;
  options?: DecodeSplatOptions;
}

export type SplatDecodeWorkerResponse =
  | { id: number; ok: true; cloud: DecodedSplatCloud }
  | { id: number; ok: false; error: string };

interface NarrowWorkerScope {
  onmessage: ((ev: MessageEvent<SplatDecodeWorkerRequest>) => void) | null;
  postMessage(message: SplatDecodeWorkerResponse, transfer?: Transferable[]): void;
}

function toTightFloat32(arr: Float32Array): Float32Array {
  if (arr.byteOffset === 0 && arr.byteLength === arr.buffer.byteLength && arr.buffer instanceof ArrayBuffer) {
    return arr;
  }
  const copy = new Float32Array(arr.length);
  copy.set(arr);
  return copy;
}

function toTightUint8(arr: Uint8Array): Uint8Array {
  if (arr.byteOffset === 0 && arr.byteLength === arr.buffer.byteLength && arr.buffer instanceof ArrayBuffer) {
    return arr;
  }
  const copy = new Uint8Array(arr.length);
  copy.set(arr);
  return copy;
}

const workerScope = globalThis as unknown as NarrowWorkerScope;

workerScope.onmessage = (ev: MessageEvent<SplatDecodeWorkerRequest>) => {
  const { id, buffer, format, options } = ev.data;
  void decodeSplatBytes(new Uint8Array(buffer), format, options)
    .then((decoded) => {
      const positions = toTightFloat32(decoded.positions);
      const scales = toTightFloat32(decoded.scales);
      const rotations = toTightFloat32(decoded.rotations);
      const colors = toTightUint8(decoded.colors);
      const cloud: DecodedSplatCloud = {
        ...decoded,
        positions,
        scales,
        rotations,
        colors,
      };
      const transfer: Transferable[] = [
        positions.buffer as ArrayBuffer,
        scales.buffer as ArrayBuffer,
        rotations.buffer as ArrayBuffer,
        colors.buffer as ArrayBuffer,
      ];
      workerScope.postMessage({ id, ok: true, cloud }, transfer);
    })
    .catch((err: unknown) => {
      workerScope.postMessage({
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
};
