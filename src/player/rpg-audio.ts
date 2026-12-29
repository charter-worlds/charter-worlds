// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/player/rpg-audio.ts
// Lazy-only procedural WebAudio stinger renderer + AudioDirector + activeDucks min-aggregator.
// Imported strictly inside lazy `src/player/rpg-engine.ts` (`0 B` in core walkthrough `index-*.js`).
// Runs strictly outside `Engine` / `stateHash` using `Math.floor(performance.now())` ms clock.

import { AudioDirector, type AudioCommand } from '@ai-rpg-engine/audio-director';
import {
  buildNarrationPlan,
  type NarrationPlan,
  type NarrationSourceEvent,
} from '@ai-rpg-engine/presentation';
import type { VoiceAudioBusHost } from './voice-stem-player.js';

export interface DuckableAudioBusHost {
  getAudioBus(): { ctx: AudioContext; output: GainNode } | null;
  setAmbientDuck(duckedOrLevel: boolean | number): void;
  isMuted(): boolean;
  setMuted?(muted: boolean): void;
}

export type AmbientDuckSource = 'voice' | 'director';

const VOICE_DUCK_LEVEL = 0.28;
const DIRECTOR_DUCK_LEVEL = 0.55;
const STINGER_BUS_GAIN = 0.2; // Strictly <= 0.22 ceiling
const STINGER_STAGGER_SEC = 0.18; // +180 ms multi-actor round stagger
const EARLY_ADVANCE_FADE_SEC = 0.015; // 15 ms pop-free early-advance fade

/** Adapts a boolean-only `VoiceAudioBusHost` so unducked `1.0` maps to `false` instead of truthy `true`. */
export function adaptBooleanAudioBusHost(host: VoiceAudioBusHost): DuckableAudioBusHost {
  return {
    getAudioBus: () => host.getAudioBus(),
    setAmbientDuck: (duckedOrLevel: boolean | number) => {
      host.setAmbientDuck(
        typeof duckedOrLevel === 'number' ? duckedOrLevel < 0.999 : Boolean(duckedOrLevel),
      );
    },
    isMuted: () => host.isMuted(),
  };
}

/**
 * Min-aggregator over `'voice'` and `'director'` ambient ducking channels so a short stinger
 * ending after 0.6 s NEVER cancels an active `-18 LUFS` `VoiceStemPlayer` speech duck mid-sentence.
 */
export class AmbientDuckCoordinator {
  private readonly host: DuckableAudioBusHost | null;
  private readonly activeDucks = new Map<AmbientDuckSource, number>();

  constructor(host: DuckableAudioBusHost | null | undefined) {
    this.host = host ?? null;
  }

  setDuck(source: AmbientDuckSource, level: number | null): void {
    if (level === null || !Number.isFinite(level) || level >= 0.999) {
      this.activeDucks.delete(source);
    } else {
      this.activeDucks.set(source, Math.max(0.1, Math.min(1.0, level)));
    }
    this.syncHost();
  }

  getEffectiveDuckLevel(): number {
    if (this.activeDucks.size === 0) return 1.0;
    return Math.min(1.0, ...this.activeDucks.values());
  }

  getActiveSources(): ReadonlyMap<AmbientDuckSource, number> {
    return this.activeDucks;
  }

  clearAll(): void {
    this.activeDucks.clear();
    this.syncHost();
  }

  private syncHost(): void {
    if (!this.host) return;
    this.host.setAmbientDuck(this.getEffectiveDuckLevel());
  }

  /** Returns a `VoiceAudioBusHost` wrapper routing VoiceStemPlayer duck requests through `'voice'`. */
  createVoiceHostAdapter(): VoiceAudioBusHost | null {
    if (!this.host) return null;
    const host = this.host;
    return {
      getAudioBus: () => host.getAudioBus(),
      setAmbientDuck: (ducked: boolean) => {
        this.setDuck('voice', ducked ? VOICE_DUCK_LEVEL : null);
      },
      isMuted: () => host.isMuted(),
    };
  }
}

export type ProceduralCueKind =
  | 'combat.hit'
  | 'combat.miss'
  | 'combat.guard'
  | 'combat.victory'
  | 'combat.defeat'
  | 'combat.retreat'
  | 'item.equipped'
  | 'quest.advanced';

const CUE_ALIASES: Readonly<Record<string, ProceduralCueKind>> = {
  'combat.victory': 'combat.victory',
  'encounter.victory': 'combat.victory',
  'combat.defeat': 'combat.defeat',
  'encounter.defeat': 'combat.defeat',
  'combat.retreat': 'combat.retreat',
  'combat.disengage.success': 'combat.retreat',
  'encounter.retreat': 'combat.retreat',
  'combat.hit': 'combat.hit',
  'combat.damage.applied': 'combat.hit',
  'combat.contact.hit': 'combat.hit',
  'combat.entity.defeated': 'combat.hit',
  'combat.miss': 'combat.miss',
  'combat.contact.miss': 'combat.miss',
  'combat.reposition.fail': 'combat.miss',
  'combat.disengage.fail': 'combat.miss',
  'combat.guard': 'combat.guard',
  'combat.guard.start': 'combat.guard',
  'combat.guard.absorbed': 'combat.guard',
  'combat.brace.start': 'combat.guard',
  'combat.reposition.success': 'combat.guard',
  'combat.reposition.outflank': 'combat.guard',
  'item.equipped': 'item.equipped',
  'item.unequipped': 'item.equipped',
  'quest.advanced': 'quest.advanced',
  'quest.completed': 'quest.advanced',
  'charter.hostile.pacified': 'quest.advanced',
};

type ToneSpec = readonly [OscillatorType, number, number, number, number, number];
const CUE_RECIPES: Readonly<Record<ProceduralCueKind, readonly [number, readonly ToneSpec[]]>> = {
  'combat.hit': [0.18, [['sawtooth', 0, 0.14, 210, 68, 0.72], ['triangle', 0.02, 0.11, 440, 140, 0.45]]],
  'combat.miss': [0.14, [['sine', 0, 0.12, 340, 210, 0.32]]],
  'combat.guard': [0.22, [['triangle', 0, 0.18, 320, 480, 0.52], ['sine', 0.04, 0.16, 640, 520, 0.28]]],
  'combat.victory': [0.58, [['triangle', 0, 0.18, 392, 392, 0.55], ['triangle', 0.11, 0.2, 493.88, 493.88, 0.55], ['triangle', 0.22, 0.34, 587.33, 587.33, 0.65]]],
  'combat.defeat': [0.6, [['sawtooth', 0, 0.24, 220, 165, 0.48], ['triangle', 0.2, 0.38, 165, 98, 0.52]]],
  'combat.retreat': [0.32, [['sine', 0, 0.14, 420, 290, 0.42], ['sine', 0.12, 0.18, 290, 220, 0.36]]],
  'item.equipped': [0.2, [['triangle', 0, 0.09, 520, 740, 0.42], ['sine', 0.07, 0.11, 740, 880, 0.34]]],
  'quest.advanced': [0.4, [['sine', 0, 0.16, 440, 440, 0.45], ['triangle', 0.12, 0.26, 659.25, 659.25, 0.52]]],
};

/** Maps engine event types and presentation cue IDs into our 8 procedural WebAudio stinger recipes. */
export function resolveProceduralCue(rawCue: string): ProceduralCueKind | null {
  return CUE_ALIASES[rawCue.trim().toLowerCase()] ?? null;
}

interface ActiveRoundBus {
  readonly ctx: AudioContext;
  readonly gain: GainNode;
}

export interface RpgAudioControllerOptions {
  readonly audioBus?: DuckableAudioBusHost | null;
  readonly duckCoordinator?: AmbientDuckCoordinator;
  readonly nowMs?: () => number;
}

export interface ScheduledRoundPresentation {
  readonly plan: NarrationPlan;
  readonly commands: AudioCommand[];
  readonly playedCues: ProceduralCueKind[];
}

/**
 * Client-only procedural `AudioDirector` stinger synth:
 * - Uses `Math.floor(performance.now())` ms clock (NEVER `engine.tick`), strictly outside `stateHash`.
 * - Routes every oscillator through `stingerRoundGain -> sfxStingerGain (<= 0.22) -> outputMuteGain`.
 * - Staggers synchronous multi-actor stingers by `+180 ms` (`0 ms`, `+180 ms`, `+360 ms`) with a
 *   `15 ms` linear fade on any previous round bus if the player advances early.
 */
export class RpgAudioController {
  private readonly host: DuckableAudioBusHost | null;
  readonly ducks: AmbientDuckCoordinator;
  private readonly clockMs: () => number;
  private director: AudioDirector;

  private cachedCtx: AudioContext | null = null;
  private sfxStingerGain: GainNode | null = null;
  private activeRoundBus: ActiveRoundBus | null = null;
  private duckReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: RpgAudioControllerOptions = {}) {
    this.host = options.audioBus ?? null;
    this.ducks = options.duckCoordinator ?? new AmbientDuckCoordinator(this.host);
    this.clockMs = options.nowMs ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.director = this.createDirector();
  }

  private createDirector(): AudioDirector {
    return new AudioDirector({
      defaultCooldownMs: 120,
      cooldownMs: {
        'combat.hit': 80,
        'combat.miss': 80,
        'combat.guard': 100,
        'combat.victory': 400,
        'combat.defeat': 400,
        'combat.retreat': 300,
        'item.equipped': 120,
        'quest.advanced': 250,
      },
    });
  }

  /** Resets client-side cooldown & stinger state cleanly on new game or snapshot load. */
  reset(): void {
    this.fadeOutActiveRound();
    this.clearDuckTimer();
    this.ducks.setDuck('director', null);
    this.director = this.createDirector();
  }

  private clearDuckTimer(): void {
    if (this.duckReleaseTimer !== null) {
      clearTimeout(this.duckReleaseTimer);
      this.duckReleaseTimer = null;
    }
  }

  private ensureStingerBus(ctx: AudioContext, output: GainNode): GainNode {
    if (this.cachedCtx !== ctx || !this.sfxStingerGain) {
      this.cachedCtx = ctx;
      const g = ctx.createGain();
      g.gain.value = STINGER_BUS_GAIN;
      g.connect(output);
      this.sfxStingerGain = g;
    }
    return this.sfxStingerGain;
  }

  private fadeOutActiveRound(): void {
    const prev = this.activeRoundBus;
    if (!prev) return;
    this.activeRoundBus = null;
    try {
      const now = prev.ctx.currentTime;
      const g = prev.gain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(0.0001, now + EARLY_ADVANCE_FADE_SEC);
    } catch {
      // ignore on closed context
    }
  }

  /**
   * Builds a deterministic `@ai-rpg-engine/presentation` `NarrationPlan`, schedules cues through
   * `AudioDirector` using `Math.floor(performance.now())`, and synthesizes staggered WebAudio stingers.
   */
  presentEncounterRound(params: {
    sceneText: string;
    events: readonly { type: string; actorId?: string; targetId?: string; summary: string }[];
    soundCues?: readonly string[];
    stingCue?: string;
    outcome: 'ongoing' | 'victory' | 'retreat' | 'defeat' | 'pacified';
    playerId: string;
  }): ScheduledRoundPresentation {
    const sourceEvents: NarrationSourceEvent[] = params.events.map((ev) => ({
      type: ev.type,
      actorId: ev.actorId,
      payload: ev.targetId ? { targetId: ev.targetId } : {},
      presentation: { priority: ev.type === 'combat.entity.defeated' ? 'critical' : 'normal' },
    }));

    const plan = buildNarrationPlan({
      sceneText: params.sceneText,
      events: sourceEvents,
      playerId: params.playerId,
    });

    const now = Math.floor(this.clockMs());
    const commands = this.director.schedule(plan, now);

    // Derive ordered multi-actor round cues from events + soundCues + outcome sting
    const orderedCues: ProceduralCueKind[] = [];
    for (const ev of params.events) {
      const mapped = resolveProceduralCue(ev.type);
      if (mapped && orderedCues.length < 4) {
        orderedCues.push(mapped);
      }
    }
    for (const raw of params.soundCues ?? []) {
      const mapped = resolveProceduralCue(raw);
      if (mapped && !orderedCues.includes(mapped) && orderedCues.length < 4) {
        orderedCues.push(mapped);
      }
    }

    const finalSting =
      params.stingCue ??
      (params.outcome === 'victory'
        ? 'combat.victory'
        : params.outcome === 'defeat'
          ? 'combat.defeat'
          : params.outcome === 'retreat'
            ? 'combat.retreat'
            : params.outcome === 'pacified'
              ? 'quest.advanced'
              : undefined);
    if (finalSting) {
      this.director.scheduleStingInto(commands, finalSting, { now });
      const mappedSting = resolveProceduralCue(finalSting);
      if (mappedSting && orderedCues[orderedCues.length - 1] !== mappedSting) {
        orderedCues.push(mappedSting);
      }
    }

    if (orderedCues.length > 0) {
      this.playStaggeredStingers(orderedCues);
    }

    return { plan, commands, playedCues: orderedCues };
  }

  /** Plays a single non-combat procedural cue (`item.equipped`, `quest.advanced`, etc.) via AudioDirector. */
  playCue(cue: ProceduralCueKind): boolean {
    if (this.disposed) return false;
    const now = Math.floor(this.clockMs());
    if (this.director.isOnCooldown(cue, now)) return false;
    this.director.scheduleSting(cue, { now });
    this.playStaggeredStingers([cue]);
    return true;
  }

  /** Synthesizes a staggered sequence (`+180 ms` per cue) routed strictly under `outputMuteGain`. */
  playStaggeredStingers(cues: readonly ProceduralCueKind[]): void {
    if (this.disposed || cues.length === 0) return;
    if (this.host?.isMuted()) return;
    const bus = this.host?.getAudioBus() ?? null;
    if (!bus) return;

    const { ctx, output } = bus;
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      void ctx.resume().catch(() => {});
    }

    const stingerBus = this.ensureStingerBus(ctx, output);

    // 15 ms pop-free early-advance fade on any in-flight prior round bus
    this.fadeOutActiveRound();

    const roundGain = ctx.createGain();
    roundGain.gain.value = 1.0;
    roundGain.connect(stingerBus);
    this.activeRoundBus = { ctx, gain: roundGain };

    const baseTime = ctx.currentTime;
    let totalDurationSec = 0.25;

    for (let i = 0; i < cues.length; i++) {
      const startAt = baseTime + i * STINGER_STAGGER_SEC;
      const cueDur = this.synthesizeCueAt(ctx, roundGain, cues[i]!, startAt);
      totalDurationSec = Math.max(totalDurationSec, i * STINGER_STAGGER_SEC + cueDur);
    }

    this.ducks.setDuck('director', DIRECTOR_DUCK_LEVEL);
    this.clearDuckTimer();
    this.duckReleaseTimer = setTimeout(() => {
      this.duckReleaseTimer = null;
      if (!this.disposed) {
        this.ducks.setDuck('director', null);
      }
    }, Math.ceil((totalDurationSec + 0.08) * 1000));
  }

  private scheduleTone(
    ctx: AudioContext,
    dest: GainNode,
    type: OscillatorType,
    startAt: number,
    durSec: number,
    freqStart: number,
    freqEnd: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startAt);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startAt + durSec);
    }
    env.gain.setValueAtTime(0.0001, startAt);
    env.gain.linearRampToValueAtTime(peakGain, startAt + Math.min(0.015, durSec * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, startAt + durSec);
    osc.connect(env);
    env.connect(dest);
    osc.start(startAt);
    osc.stop(startAt + durSec + 0.01);
  }

  private synthesizeCueAt(
    ctx: AudioContext,
    dest: GainNode,
    cue: ProceduralCueKind,
    t: number,
  ): number {
    const [dur, tones] = CUE_RECIPES[cue];
    for (const [type, delay, d, f0, f1, peak] of tones) {
      this.scheduleTone(ctx, dest, type, t + delay, d, f0, f1, peak);
    }
    return dur;
  }

  dispose(): void {
    this.disposed = true;
    this.fadeOutActiveRound();
    this.clearDuckTimer();
    this.ducks.clearAll();
    try {
      this.sfxStingerGain?.disconnect();
    } catch {
      // ignore
    }
    this.sfxStingerGain = null;
    this.cachedCtx = null;
  }
}
