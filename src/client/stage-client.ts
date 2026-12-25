// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/stage-client.ts
// Browser client for ws://127.0.0.1:4310/api/stage binary relay (0x01 JPEG -> ImageBitmap,
// 0x02 48kHz Int16 PCM -> 250ms jitter-buffered WebAudio playback, JSON controls).

import {
  STAGE_BIN_JPEG,
  STAGE_BIN_PCM16,
  type ClientStageMessage,
  type ServerStageMessage,
} from '../shared/stage-protocol.js';

export interface StageClientCallbacks {
  onServerMessage(msg: ServerStageMessage): void;
  onVideoBitmap(bitmap: ImageBitmap): void;
  onConnectionChange(connected: boolean): void;
}

/** 250 ms (6-chunk) WebAudio jitter cushion for 48 kHz 16-bit LE stereo PCM streams (e.g. Genie 4). */
class PcmJitterPlayer {
  private ctx: AudioContext | null = null;
  private prebuffer: Float32Array[][] = [];
  private primed = false;
  private nextPlayTime = 0;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.reset();
  }

  pushPcm16(bytes: Uint8Array): void {
    if (this.muted || bytes.byteLength < 4) return;
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext({ sampleRate: 48_000 });
    }
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const frameCount = Math.floor(bytes.byteLength / 4); // 2 channels * 2 bytes
    const left = new Float32Array(frameCount);
    const right = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      left[i] = view.getInt16(i * 4, true) / 32768;
      right[i] = view.getInt16(i * 4 + 2, true) / 32768;
    }

    if (!this.primed) {
      this.prebuffer.push([left, right]);
      if (this.prebuffer.length >= 6) {
        // 6 chunks @ 41.67 ms = 250 ms cushion absorbing 18.4-22.5 fps arrival jitter
        this.primed = true;
        this.nextPlayTime = this.ctx.currentTime + 0.04;
        while (this.prebuffer.length > 0) {
          const [l, r] = this.prebuffer.shift()!;
          this.schedulePair(l!, r!);
        }
      }
      return;
    }

    this.schedulePair(left, right);
  }

  private schedulePair(left: Float32Array, right: Float32Array): void {
    if (!this.ctx) return;
    const buf = this.ctx.createBuffer(2, left.length, 48_000);
    buf.getChannelData(0).set(left);
    buf.getChannelData(1).set(right);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    const now = this.ctx.currentTime;
    if (this.nextPlayTime < now) {
      this.nextPlayTime = now + 0.02;
    }
    src.start(this.nextPlayTime);
    this.nextPlayTime += buf.duration;
  }

  reset(): void {
    this.prebuffer = [];
    this.primed = false;
    this.nextPlayTime = 0;
  }

  dispose(): void {
    this.reset();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

export class StageClient {
  private ws: WebSocket | null = null;
  private disposed = false;
  private decodingFrame = false;
  private readonly pcmPlayer = new PcmJitterPlayer();

  constructor(
    private readonly csrfToken: string,
    private readonly callbacks: StageClientCallbacks,
  ) {}

  connect(): void {
    if (this.disposed || this.ws) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/api/stage?token=${encodeURIComponent(this.csrfToken)}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        return;
      }
      this.callbacks.onConnectionChange(true);
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      this.pcmPlayer.reset();
      if (!this.disposed) {
        this.callbacks.onConnectionChange(false);
      }
    };

    ws.onmessage = (ev) => {
      if (this.disposed) return;
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data) as ServerStageMessage;
          if (msg.type === 'stage.frozen') {
            this.pcmPlayer.reset();
          }
          this.callbacks.onServerMessage(msg);
        } catch {
          // ignore
        }
        return;
      }

      if (ev.data instanceof ArrayBuffer && ev.data.byteLength >= 2) {
        const bytes = new Uint8Array(ev.data);
        const prefix = bytes[0];
        if (prefix === STAGE_BIN_JPEG) {
          if (this.decodingFrame) return; // Drop stale frame if GPU bitmap decode is still busy
          this.decodingFrame = true;
          const blob = new Blob([bytes.subarray(1)], { type: 'image/jpeg' });
          void createImageBitmap(blob)
            .then((bmp) => {
              if (!this.disposed) {
                this.callbacks.onVideoBitmap(bmp);
              } else {
                bmp.close();
              }
            })
            .catch(() => {})
            .finally(() => {
              this.decodingFrame = false;
            });
        } else if (prefix === STAGE_BIN_PCM16) {
          this.pcmPlayer.pushPcm16(bytes.subarray(1));
        }
      }
    };
  }

  setNativeAudioMuted(muted: boolean): void {
    this.pcmPlayer.setMuted(muted);
  }

  resetNativeAudio(): void {
    this.pcmPlayer.reset();
  }

  send(msg: ClientStageMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (msg.type === 'stage.freeze') {
      this.pcmPlayer.reset();
    }
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.pcmPlayer.dispose();
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
  }
}
