// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/voice-stem-player.ts
// Lazy-only WebAudio voice stem player (0 B in core walkthrough index-*.js):
// - Pure fetch + decodeAudioData (zero <audio> blob: URLs, strict CSP unchanged)
// - 16-entry decoded AudioBuffer LRU (never caches/detaches raw ArrayBuffers)
// - Safari 'suspended' | 'interrupted' non-blocking resume
// - Pop-free 18 ms linear micro-ramp stop (zero Firefox-incompatible cancelAndHoldAtTime, zero duckGain pumping)
// - Single-announce WCAG 2.1 AA captions (bottom pill mounts ONLY when Dialogue Drawer is closed)

import type { RpgVoiceStem } from '../shared/living-schema.js';
import { stripVoiceMarkupForCaption } from '../shared/voice-text.js';

export interface VoiceAudioBusHost {
  getAudioBus(): { ctx: AudioContext; output: GainNode } | null;
  setAmbientDuck(ducked: boolean): void;
  isMuted(): boolean;
}

export interface VoicePlaybackState {
  readonly activeStemId: string | null;
  readonly speaking: boolean;
  readonly captionText: string | null;
}

export interface VoiceStemPlayerOptions {
  readonly stems: readonly RpgVoiceStem[];
  readonly resolveAssetUrl: (relativePath: string) => string;
  readonly audioBus?: VoiceAudioBusHost | null;
  readonly mountParent?: HTMLElement | null;
  readonly isDialogueDrawerOpen: () => boolean;
  readonly onStateChange?: (state: VoicePlaybackState) => void;
  readonly maxCacheEntries?: number;
  readonly fetchImpl?: typeof fetch;
}

interface ActiveVoiceLine {
  readonly seq: number;
  readonly source: AudioBufferSourceNode;
  readonly envGain: GainNode;
  readonly ctx: AudioContext;
}

const VOICE_BUS_GAIN = 0.9;
const MICRO_RAMP_SEC = 0.018;
const STOP_AFTER_RAMP_SEC = 0.02;
const MIN_CAPTION_MS = 2500;
const CAPTION_TAIL_PAD_MS = 600;
const DEFAULT_MAX_LRU = 16;

export class VoiceStemPlayer {
  private stemsById = new Map<string, RpgVoiceStem>();
  private readonly resolveAssetUrl: (relativePath: string) => string;
  private readonly audioBus: VoiceAudioBusHost | null;
  private readonly isDialogueDrawerOpen: () => boolean;
  private readonly onStateChange?: (state: VoicePlaybackState) => void;
  private readonly maxCacheEntries: number;
  private readonly fetchImpl: typeof fetch;

  private readonly bufferLru = new Map<string, AudioBuffer>();
  private cachedCtx: AudioContext | null = null;
  private voiceGain: GainNode | null = null;
  private activeLine: ActiveVoiceLine | null = null;
  private activeAbort: AbortController | null = null;
  private playbackSeq = 0;
  private lastStemId: string | null = null;
  private captionTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  private readonly captionAsideEl: HTMLElement | null = null;
  private readonly captionTextEl: HTMLParagraphElement | null = null;

  constructor(options: VoiceStemPlayerOptions) {
    this.resolveAssetUrl = options.resolveAssetUrl;
    this.audioBus = options.audioBus ?? null;
    this.isDialogueDrawerOpen = options.isDialogueDrawerOpen;
    this.onStateChange = options.onStateChange;
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? DEFAULT_MAX_LRU);
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.updateStems(options.stems);

    if (options.mountParent && typeof document !== 'undefined') {
      const aside = document.createElement('aside');
      aside.id = 'rpg-voice-caption';
      aside.className = 'cw-voice-caption';
      aside.setAttribute('aria-label', 'Voice captions');
      aside.hidden = true;

      const p = document.createElement('p');
      p.className = 'cw-voice-caption-text';
      p.setAttribute('aria-live', 'polite');
      p.setAttribute('aria-atomic', 'true');

      aside.appendChild(p);
      options.mountParent.appendChild(aside);
      this.captionAsideEl = aside;
      this.captionTextEl = p;
    }
  }

  updateStems(stems: readonly RpgVoiceStem[]): void {
    this.stemsById = new Map(stems.map((s) => [s.id, s]));
  }

  hasStem(stemId: string | undefined | null): boolean {
    return Boolean(stemId && this.stemsById.has(stemId));
  }

  getStem(stemId: string | undefined | null): RpgVoiceStem | undefined {
    return stemId ? this.stemsById.get(stemId) : undefined;
  }

  getCacheSize(): number {
    return this.bufferLru.size;
  }

  getPlaybackSeq(): number {
    return this.playbackSeq;
  }

  getCaptionElement(): HTMLElement | null {
    return this.captionAsideEl;
  }

  /** Hides and empties the closed-drawer WCAG caption pill whenever the Dialogue Drawer opens. */
  hideCaptionPill(): void {
    if (this.captionTimer !== null) {
      clearTimeout(this.captionTimer);
      this.captionTimer = null;
    }
    if (this.captionAsideEl && this.captionTextEl) {
      this.captionAsideEl.hidden = true;
      this.captionTextEl.textContent = '';
    }
  }

  private showClosedDrawerCaption(text: string, durationMs: number): void {
    if (!this.captionAsideEl || !this.captionTextEl) return;
    if (this.isDialogueDrawerOpen()) {
      // Single-announce WCAG guarantee: never duplicate aria-live captions while Dialogue Drawer is open
      this.hideCaptionPill();
      return;
    }
    if (this.captionTimer !== null) {
      clearTimeout(this.captionTimer);
      this.captionTimer = null;
    }
    this.captionTextEl.textContent = text;
    this.captionAsideEl.hidden = false;
    const holdMs = Math.max(durationMs + CAPTION_TAIL_PAD_MS, MIN_CAPTION_MS);
    this.captionTimer = setTimeout(() => {
      this.captionTimer = null;
      this.hideCaptionPill();
    }, holdMs);
  }

  private ensureVoiceGain(ctx: AudioContext, output: GainNode): GainNode {
    if (this.cachedCtx !== ctx || !this.voiceGain) {
      this.bufferLru.clear();
      this.cachedCtx = ctx;
      const g = ctx.createGain();
      g.gain.value = VOICE_BUS_GAIN;
      g.connect(output);
      this.voiceGain = g;
    }
    return this.voiceGain;
  }

  private fadeOutAndStopActiveLine(): void {
    const active = this.activeLine;
    if (!active) return;
    this.activeLine = null;
    try {
      const now = active.ctx.currentTime;
      const g = active.envGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(0.0001, now + MICRO_RAMP_SEC);
      active.source.stop(now + STOP_AFTER_RAMP_SEC);
    } catch {
      try {
        active.source.stop();
      } catch {
        // already stopped
      }
    }
  }

  private getLruBuffer(cacheKey: string): AudioBuffer | undefined {
    const hit = this.bufferLru.get(cacheKey);
    if (!hit) return undefined;
    this.bufferLru.delete(cacheKey);
    this.bufferLru.set(cacheKey, hit);
    return hit;
  }

  private setLruBuffer(cacheKey: string, audioBuffer: AudioBuffer): void {
    if (this.bufferLru.has(cacheKey)) {
      this.bufferLru.delete(cacheKey);
    } else if (this.bufferLru.size >= this.maxCacheEntries) {
      const oldest = this.bufferLru.keys().next().value;
      if (oldest !== undefined) this.bufferLru.delete(oldest);
    }
    this.bufferLru.set(cacheKey, audioBuffer);
  }

  private emitState(state: VoicePlaybackState): void {
    this.onStateChange?.(state);
  }

  /**
   * Plays a declared voice stem by ID through `LocalFoleySynth`'s shared `outputMuteGain` bus.
   * Rapid calls perform an 18 ms pop-free micro-ramp stop on the previous line without pumping `duckGain`.
   */
  async playStem(stemId: string): Promise<boolean> {
    if (this.disposed) return false;
    const stem = this.stemsById.get(stemId);
    if (!stem) {
      this.stop();
      return false;
    }

    const seq = ++this.playbackSeq;
    this.lastStemId = stem.id;

    // Abort any in-flight decode/fetch and fade previous line without releasing ambient ducking
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.fadeOutAndStopActiveLine();

    const cleanCaption = stripVoiceMarkupForCaption(stem.captionText) || stem.captionText;
    if (this.isDialogueDrawerOpen()) {
      this.hideCaptionPill();
    } else {
      this.showClosedDrawerCaption(cleanCaption, MIN_CAPTION_MS);
    }

    this.emitState({
      activeStemId: stem.id,
      speaking: true,
      captionText: cleanCaption,
    });

    const bus = this.audioBus?.getAudioBus() ?? null;
    if (!bus) {
      // Headless / no-AudioContext fallback: caption already displayed if drawer closed
      this.emitState({
        activeStemId: stem.id,
        speaking: false,
        captionText: cleanCaption,
      });
      return true;
    }

    const { ctx, output } = bus;
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      // Non-blocking Safari / autoplay unlock resume — never deadlock captions or UI
      void ctx.resume().catch(() => {});
    }

    const voiceGain = this.ensureVoiceGain(ctx, output);
    this.audioBus?.setAmbientDuck(true);

    const cacheKey = `${stem.id}:${stem.sha256}`;
    let decoded = this.getLruBuffer(cacheKey);
    if (!decoded) {
      const abort = new AbortController();
      this.activeAbort = abort;
      try {
        const url = this.resolveAssetUrl(stem.relativePath);
        const res = await this.fetchImpl(url, { signal: abort.signal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching voice stem ${stem.relativePath}`);
        }
        const rawBytes = await res.arrayBuffer();
        if (seq !== this.playbackSeq || this.disposed) return false;
        // Pass a fresh slice to decodeAudioData so no detached buffer is ever retained
        decoded = await ctx.decodeAudioData(rawBytes.slice(0));
        if (seq !== this.playbackSeq || this.disposed) return false;
        this.setLruBuffer(cacheKey, decoded);
      } catch {
        if (this.activeAbort === abort) this.activeAbort = null;
        if (seq === this.playbackSeq && !this.disposed) {
          this.audioBus?.setAmbientDuck(false);
          this.emitState({
            activeStemId: stem.id,
            speaking: false,
            captionText: null,
          });
        }
        return false;
      } finally {
        if (this.activeAbort === abort) this.activeAbort = null;
      }
    }

    if (seq !== this.playbackSeq || this.disposed) return false;

    const durationMs = Math.max(250, Math.round((decoded.duration || 1) * 1000));
    if (!this.isDialogueDrawerOpen()) {
      this.showClosedDrawerCaption(cleanCaption, durationMs);
    } else {
      this.hideCaptionPill();
    }

    const envGain = ctx.createGain();
    envGain.gain.value = 1.0;
    envGain.connect(voiceGain);

    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(envGain);

    const lineRecord: ActiveVoiceLine = { seq, source, envGain, ctx };
    this.activeLine = lineRecord;

    source.onended = () => {
      try {
        envGain.disconnect();
      } catch {
        // ignore
      }
      if (this.activeLine === lineRecord) {
        this.activeLine = null;
      }
      if (seq === this.playbackSeq && !this.disposed) {
        this.audioBus?.setAmbientDuck(false);
        this.emitState({
          activeStemId: stem.id,
          speaking: false,
          captionText: null,
        });
      }
    };

    try {
      source.start(0);
    } catch {
      if (this.activeLine === lineRecord) this.activeLine = null;
      if (seq === this.playbackSeq && !this.disposed) {
        this.audioBus?.setAmbientDuck(false);
        this.emitState({
          activeStemId: stem.id,
          speaking: false,
          captionText: null,
        });
      }
      return false;
    }

    return true;
  }

  async replayCurrent(): Promise<boolean> {
    if (!this.lastStemId) return false;
    return this.playStem(this.lastStemId);
  }

  /** Stops any active speech with an 18 ms pop-free ramp and restores ambient duckGain. */
  stop(): void {
    this.playbackSeq += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.fadeOutAndStopActiveLine();
    this.audioBus?.setAmbientDuck(false);
    this.hideCaptionPill();
    this.emitState({
      activeStemId: this.lastStemId,
      speaking: false,
      captionText: null,
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.bufferLru.clear();
    try {
      this.voiceGain?.disconnect();
    } catch {
      // ignore
    }
    this.voiceGain = null;
    this.cachedCtx = null;
    this.captionAsideEl?.remove();
  }
}
