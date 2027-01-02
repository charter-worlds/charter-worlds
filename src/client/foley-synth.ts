// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/client/foley-synth.ts
// Lightweight $0 local WebAudio broadband physical Foley fallback (room acoustic filter + footsteps + door/inspect cues)
// with shared outputMuteGain + ambient duckGain bus for optional lazy VoiceStemPlayer speech playback.

import type { AcousticFilterSpec, RoomAcousticProfile } from '../shared/player-state.js';
import type { RoomNode } from '../shared/schema.js';

// Kept local to lazy foley-synth chunk so Rollup never hoists acoustic regexes/specs into main player index-*.js
const ACOUSTIC_PROFILE_SPECS: Readonly<Record<RoomAcousticProfile, AcousticFilterSpec>> =
  /*#__PURE__*/ Object.freeze({
    'stone-hall': { freqHz: 340, q: 1.1, gain: 0.11 },
    'open-air': { freqHz: 620, q: 0.7, gain: 0.12 },
    hearth: { freqHz: 240, q: 1.8, gain: 0.13 },
    crypt: { freqHz: 155, q: 2.2, gain: 0.1 },
    silent: { freqHz: 220, q: 0.7, gain: 0 },
  });

function inferRoomAcousticProfile(
  room: Pick<RoomNode, 'scaleKind' | 'name' | 'ambient'>,
): RoomAcousticProfile {
  const cues = room.ambient?.foleyAudioCues ?? [];
  const cuesText = `${room.name} ${cues.join(' ')}`.toLowerCase();
  if (/\b(silent|silence|vacuum|airlock|void)\b/.test(cuesText)) return 'silent';
  if (/\b(crypt|vault|tomb|catacomb|cellar|sewer|cavern|drip)\b/.test(cuesText)) return 'crypt';
  if (/\b(hearth|fireplace|crackle|tavern|inn|forge|embers)\b/.test(cuesText)) return 'hearth';
  if (
    room.scaleKind === 'courtyard' ||
    room.scaleKind === 'street' ||
    room.scaleKind === 'clearing' ||
    /\b(harbor|sea|rain|gust|breeze|outdoor|courtyard)\b/.test(cuesText)
  ) {
    return 'open-air';
  }
  return cues.length ? 'stone-hall' : 'silent';
}

export interface FoleyAudioBus {
  readonly ctx: AudioContext;
  readonly output: GainNode;
}

const DUCK_GAIN_ACTIVE = 0.28;
const DUCK_RAMP_SEC = 0.18;
const MUTE_RAMP_SEC = 0.025;

export class LocalFoleySynth {
  private ctx: AudioContext | null = null;
  private outputMuteGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private activeProfile: RoomAcousticProfile = 'stone-hall';
  private muted = true;
  private ambientDuckLevel = 1.0;

  private ensureContext(): AudioContext | null {
    if (typeof globalThis === 'undefined' || typeof globalThis.AudioContext === 'undefined') {
      return null;
    }
    if (!this.ctx) {
      const ctx = new globalThis.AudioContext();
      this.ctx = ctx;

      const outMute = ctx.createGain();
      outMute.gain.value = this.muted ? 0 : 1;
      outMute.connect(ctx.destination);
      this.outputMuteGain = outMute;

      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(outMute);
      this.masterGain = master;

      const duck = ctx.createGain();
      duck.gain.value = this.ambientDuckLevel;
      duck.connect(master);
      this.duckGain = duck;
    }
    const state = this.ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Returns the shared WebAudio context and global `outputMuteGain` node so lazy `VoiceStemPlayer`
   * speech stems route through global Mute (`outputMuteGain -> destination`) while bypassing
   * the `<= 0.14` ambient `masterGain` ceiling.
   */
  getAudioBus(): FoleyAudioBus | null {
    const ctx = this.ensureContext();
    if (!ctx || !this.outputMuteGain) return null;
    return { ctx, output: this.outputMuteGain };
  }

  /**
   * Smoothly ducks ambient room bed (`1.0 <-> 0.28` for boolean, or explicit `[0.1, 1.0]` gain level)
   * over `180 ms` without Firefox-incompatible `cancelAndHoldAtTime`.
   */
  setAmbientDuck(duckedOrLevel: boolean | number): void {
    const target =
      typeof duckedOrLevel === 'number'
        ? Math.max(0.1, Math.min(1.0, Number.isFinite(duckedOrLevel) ? duckedOrLevel : 1.0))
        : duckedOrLevel
          ? DUCK_GAIN_ACTIVE
          : 1.0;
    this.ambientDuckLevel = target;
    if (!this.ctx || !this.duckGain) return;
    const now = this.ctx.currentTime;
    const g = this.duckGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(target, now + DUCK_RAMP_SEC);
  }

  isAmbientDucked(): boolean {
    return this.ambientDuckLevel < 0.99;
  }

  getAmbientDuckLevel(): number {
    return this.ambientDuckLevel;
  }

  getAcousticProfile(): RoomAcousticProfile {
    return this.activeProfile;
  }

  /** Infers and applies the room's broadband acoustic filter profile. */
  setRoom(room: Pick<RoomNode, 'name' | 'scaleKind' | 'ambient'>): void {
    this.setAcousticProfile(inferRoomAcousticProfile(room));
  }

  /** Smoothly ramps the existing brown-noise lowpass filter + gain (capped <= 0.14) over 0.35 s. */
  setAcousticProfile(profile: RoomAcousticProfile): void {
    this.activeProfile = profile;
    const spec = ACOUSTIC_PROFILE_SPECS[profile] ?? ACOUSTIC_PROFILE_SPECS['stone-hall'];
    if (!this.ctx || !this.masterGain || !this.ambientFilter) return;
    const now = this.ctx.currentTime;
    this.ambientFilter.frequency.cancelScheduledValues(now);
    this.ambientFilter.frequency.setValueAtTime(this.ambientFilter.frequency.value, now);
    this.ambientFilter.frequency.linearRampToValueAtTime(spec.freqHz, now + 0.35);
    this.ambientFilter.Q.cancelScheduledValues(now);
    this.ambientFilter.Q.setValueAtTime(this.ambientFilter.Q.value, now);
    this.ambientFilter.Q.linearRampToValueAtTime(spec.q, now + 0.35);
    if (!this.muted) {
      this.fadeAmbient(Math.min(0.14, spec.gain), 0.35);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.outputMuteGain) {
      const now = this.ctx.currentTime;
      const g = this.outputMuteGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(muted ? 0 : 1, now + MUTE_RAMP_SEC);
    }
    if (muted) {
      this.fadeAmbient(0, 0.25);
    } else {
      this.startAmbientLoop();
      if (this.ctx && this.outputMuteGain) {
        const now = this.ctx.currentTime;
        const g = this.outputMuteGain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(1, now + MUTE_RAMP_SEC);
      }
      const spec = ACOUSTIC_PROFILE_SPECS[this.activeProfile] ?? ACOUSTIC_PROFILE_SPECS['stone-hall'];
      this.fadeAmbient(Math.min(0.14, spec.gain), 0.25);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  private fadeAmbient(target: number, durationSec: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(Math.min(0.14, Math.max(0, target)), now + durationSec);
  }

  private startAmbientLoop(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.duckGain || this.ambientSource) return;

    // 3-second soft pink/brown filtered air noise (zero melody/music — pure broadband draft Foley)
    const length = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = lastOut * 2.4;
    }

    const spec = ACOUSTIC_PROFILE_SPECS[this.activeProfile] ?? ACOUSTIC_PROFILE_SPECS['stone-hall'];
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = spec.freqHz;
    filter.Q.value = spec.q;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(filter);
    filter.connect(this.duckGain);
    src.start();
    this.ambientFilter = filter;
    this.ambientSource = src;
  }

  playFootstep(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(95 + Math.random() * 25, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.08);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  playThresholdLatch(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.18);
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  /** Subtle muted iron latch thud when bumping or clicking a locked doorway. */
  playLockedLatch(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.11);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /** Soft discovery chime when inspecting a hotspot or unlocking a flag. */
  playInspectChime(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.16);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  dispose(): void {
    try {
      this.ambientSource?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ambientSource = null;
    this.ambientFilter = null;
    this.duckGain = null;
    this.masterGain = null;
    this.outputMuteGain = null;
    this.ctx = null;
  }
}
