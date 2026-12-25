// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/shared/rpg-visual-translator.ts
// Deterministic Visual Beat Translator: converts @ai-rpg-engine/sidecar events & verbs
// into crisp HUD narration lines and concrete dark-fantasy DiT stage.impulse cues
// (never leaks raw stat strings like "6 damage (HP 14/20)" into video world models).

import { VISUAL_SAFETY_REPLACEMENTS } from './prompt-compiler.js';
import type { RpgNarrationEntry } from './rpg-types.js';

export interface SidecarWireEventLike {
  id: string;
  tick: number;
  type: string;
  actorId?: string;
  targetIds?: string[];
  payload?: Record<string, unknown>;
  presentation?: Record<string, unknown>;
}

export interface SidecarFeltLike {
  speaker?: {
    entityId: string;
    text: string;
    emotion?: string;
  };
}

export interface VisualBeatTranslation {
  narrationEntries: RpgNarrationEntry[];
  impulseText: string | null;
  impulseKind: 'environment' | 'interaction' | 'npc_speech';
  subtitle: { speaker: string; text: string } | null;
}

const STAT_NOISE_RE = /\b\d+\s*(?:dmg|damage|hp|stamina|xp|gold|mp)\b|\(\s*hp\s*\d+\s*\/\s*\d+\s*\)/gi;

/** Strips mechanical RPG stat jargon and unsafe/gore phrasing into painterly physical beats. */
export function sanitizeImpulseForDiT(text: string): string {
  let out = text.replace(STAT_NOISE_RE, '');
  for (const rule of VISUAL_SAFETY_REPLACEMENTS) {
    out = out.replace(rule.pattern, rule.impulseReplacement ?? rule.replacement);
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 220);
}

function extractEventText(ev: SidecarWireEventLike): string | null {
  const pres = ev.presentation;
  if (pres) {
    for (const key of ['text', 'narrative', 'description', 'message', 'line']) {
      if (Object.hasOwn(pres, key) && typeof pres[key] === 'string' && pres[key].trim().length > 0) {
        return pres[key].trim();
      }
    }
  }
  const p = ev.payload ?? {};
  for (const key of ['text', 'message', 'description', 'dialogue', 'line', 'reason']) {
    if (Object.hasOwn(p, key) && typeof p[key] === 'string' && p[key].trim().length > 0) {
      return p[key].trim();
    }
  }
  return null;
}

function normalizeDialogueKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function translateRpgEventsToVisualBeat(params: {
  verb?: string;
  tick: number;
  events: readonly SidecarWireEventLike[];
  felt?: SidecarFeltLike;
  entityNamesById: Record<string, string>;
  roomName: string;
  nativeAudioOutput: boolean;
  locationChanged: boolean;
}): VisualBeatTranslation {
  const { verb, tick, events, felt, entityNamesById, roomName, nativeAudioOutput, locationChanged } = params;
  const narrationEntries: RpgNarrationEntry[] = [];
  const seenDialogueKeys = new Set<string>();
  let subtitle: { speaker: string; text: string } | null = null;
  let impulseText: string | null = null;
  let impulseKind: 'environment' | 'interaction' | 'npc_speech' = 'environment';
  let hadRejected = false;
  let hadSucceededOutcome = false;

  if (felt?.speaker?.text && felt.speaker.text.trim().length > 0) {
    const speakerName = Object.hasOwn(entityNamesById, felt.speaker.entityId)
      ? entityNamesById[felt.speaker.entityId]!
      : felt.speaker.entityId;
    const spoken = felt.speaker.text.trim();
    seenDialogueKeys.add(normalizeDialogueKey(spoken));
    subtitle = { speaker: speakerName, text: spoken };
    hadSucceededOutcome = true;
    narrationEntries.push({
      id: `felt-${tick}-${felt.speaker.entityId}`,
      tick,
      kind: 'dialogue',
      speaker: speakerName,
      text: spoken,
    });
  }

  let combatHit = false;
  let combatMiss = false;
  let combatDefeat = false;
  let targetDisplay = '';
  let physicalInteractionDesc = '';

  for (const ev of events) {
    const evType = ev.type.toLowerCase();
    const explicitText = extractEventText(ev);

    // Isolate rejected actions (e.g. action.rejected) into system narration only — never emit impulses or subtitles
    if (evType.includes('rejected')) {
      hadRejected = true;
      narrationEntries.push({
        id: ev.id,
        tick: ev.tick,
        kind: 'system',
        text: explicitText ?? 'Action could not be completed.',
      });
      continue;
    }

    const firstTarget = ev.targetIds?.[0];
    if (firstTarget && !targetDisplay) {
      targetDisplay = Object.hasOwn(entityNamesById, firstTarget)
        ? entityNamesById[firstTarget]!
        : firstTarget;
    }

    if (evType.includes('dialogue') || evType.includes('speak')) {
      const speakerId = String(ev.payload?.speakerId ?? ev.actorId ?? firstTarget ?? 'Speaker');
      const speakerName = Object.hasOwn(entityNamesById, speakerId)
        ? entityNamesById[speakerId]!
        : speakerId;
      const line = (explicitText ?? String(ev.payload?.text ?? '')).trim();
      if (line) {
        hadSucceededOutcome = true;
        if (!subtitle) subtitle = { speaker: speakerName, text: line };
        const key = normalizeDialogueKey(line);
        if (!seenDialogueKeys.has(key)) {
          seenDialogueKeys.add(key);
          narrationEntries.push({
            id: ev.id,
            tick: ev.tick,
            kind: 'dialogue',
            speaker: speakerName,
            text: line,
          });
        }
      }
      continue;
    }

    if (evType.includes('combat') || evType.includes('attack') || evType.includes('damage') || evType.includes('defeat')) {
      hadSucceededOutcome = true;
      if (evType.includes('defeat') || evType.includes('died')) combatDefeat = true;
      else if (evType.includes('miss') || evType.includes('dodge')) combatMiss = true;
      else combatHit = true;

      const amt = typeof ev.payload?.damage === 'number' ? ` (${ev.payload.damage} damage)` : '';
      const line = explicitText ?? `${targetDisplay || 'The foe'} reacts to the strike${amt}.`;
      narrationEntries.push({
        id: ev.id,
        tick: ev.tick,
        kind: 'combat',
        text: line,
      });
      continue;
    }

    if (evType.includes('zone.entered') || evType.includes('moved')) {
      hadSucceededOutcome = true;
      narrationEntries.push({
        id: ev.id,
        tick: ev.tick,
        kind: 'narrative',
        text: explicitText ?? `You step into ${roomName}.`,
      });
      continue;
    }

    if (explicitText) {
      hadSucceededOutcome = true;
      if (verb && ['use', 'interact', 'open', 'unlock', 'light', 'ignite'].includes(verb)) {
        physicalInteractionDesc = explicitText;
      }
      narrationEntries.push({
        id: ev.id,
        tick: ev.tick,
        kind: 'narrative',
        text: explicitText,
      });
    }
  }

  // Room transitions swap anchors / re-seed directly — do not send redundant impulse
  if (locationChanged) {
    return { narrationEntries, impulseText: null, impulseKind: 'environment', subtitle };
  }

  // Turns containing only rejected event(s) stay in HUD system narration with zero visual impulse or subtitle
  if (hadRejected && !hadSucceededOutcome) {
    return { narrationEntries, impulseText: null, impulseKind: 'environment', subtitle: null };
  }

  // Info-only verbs with no physical world change stay in HUD Narration Log only (zero rollout disturbance)
  const lowerVerb = (verb ?? '').toLowerCase();
  if (
    (lowerVerb === 'inspect' || lowerVerb === 'look' || lowerVerb === 'examine' || lowerVerb === 'inventory') &&
    !combatHit &&
    !combatDefeat &&
    !subtitle
  ) {
    if (narrationEntries.length === 0) {
      narrationEntries.push({
        id: `inspect-${tick}`,
        tick,
        kind: 'narrative',
        text: `You take stock of ${roomName}.`,
      });
    }
    return { narrationEntries, impulseText: null, impulseKind: 'environment', subtitle };
  }

  // Translate physical outcomes into DiT-friendly visual motion + light deltas
  if (combatDefeat) {
    impulseKind = 'interaction';
    impulseText = sanitizeImpulseForDiT(
      `Warm lantern sparks flare as ${targetDisplay || 'the armored sentinel'} collapses into drifting ash across the stone floor`,
    );
  } else if (combatHit || lowerVerb === 'attack') {
    impulseKind = 'interaction';
    impulseText = sanitizeImpulseForDiT(
      combatMiss
        ? `A swift arc of steel cuts through swirling dust as ${targetDisplay || 'the figure'} sidesteps into shadow`
        : `Bright amber sparks burst across the chamber mist as ${targetDisplay || 'the figure'} staggers backward`,
    );
  } else if (subtitle || lowerVerb === 'speak') {
    impulseKind = 'npc_speech';
    if (nativeAudioOutput && subtitle) {
      impulseText = sanitizeImpulseForDiT(`${subtitle.speaker} says, "${subtitle.text}"`);
    } else {
      impulseText = sanitizeImpulseForDiT(
        `${subtitle?.speaker ?? targetDisplay ?? 'The robed figure'} gestures warmly with lantern light while speaking`,
      );
    }
  } else if (physicalInteractionDesc || lowerVerb === 'use' || lowerVerb === 'interact') {
    impulseKind = 'interaction';
    impulseText = sanitizeImpulseForDiT(
      physicalInteractionDesc || `A warm glow shifts across ${roomName} as the mechanism responds`,
    );
  }

  return { narrationEntries, impulseText, impulseKind, subtitle };
}

export interface StageSubtitleState {
  speaker: string;
  text: string;
  burstProgress: number;
  burstTotal: number;
  expiresAt: number;
  source?: 'rpg_speech' | 'impulse';
}

/**
 * Reconciles an incoming `stage.impulse_ack` against the active lower-third HUD subtitle.
 * Preserves an active spoken RPG NPC subtitle (`source: 'rpg_speech'`) when an `npc_speech`
 * DiT gesture prompt ack arrives so video-only gesture prompts never clobber spoken dialogue.
 */
export function reconcileImpulseAckSubtitle(
  prev: StageSubtitleState | null,
  ack: {
    kind: 'environment' | 'interaction' | 'npc_speech';
    text: string;
    speaker?: string;
    burstTotal: number;
  },
  nowMs: number = Date.now(),
): StageSubtitleState {
  if (
    prev &&
    prev.source === 'rpg_speech' &&
    prev.expiresAt > nowMs &&
    ack.kind === 'npc_speech'
  ) {
    return {
      ...prev,
      burstProgress: ack.burstTotal,
      burstTotal: ack.burstTotal,
    };
  }
  return {
    speaker: ack.speaker ?? 'World Event',
    text: ack.text,
    burstProgress: ack.burstTotal,
    burstTotal: ack.burstTotal,
    expiresAt: nowMs + 5200,
    source: 'impulse',
  };
}

/**
 * Single-slot latest-wins trailing cooldown gate (2.0 s default) so rapid RPG turn clicks
 * never stack conflicting stage.impulse packets onto Zing-0.5 or Genie 4.
 */
export class ImpulseCooldownGate {
  private lastSentAtMs = 0;
  private pending: { kind: 'environment' | 'interaction' | 'npc_speech'; text: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly cooldownMs: number,
    private readonly dispatch: (kind: 'environment' | 'interaction' | 'npc_speech', text: string) => void,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  enqueue(kind: 'environment' | 'interaction' | 'npc_speech', text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const now = this.nowFn();
    const elapsed = now - this.lastSentAtMs;
    if (elapsed >= this.cooldownMs && !this.timer) {
      this.lastSentAtMs = now;
      this.dispatch(kind, trimmed);
      return true;
    }
    this.pending = { kind, text: trimmed };
    if (!this.timer) {
      const waitMs = Math.max(50, this.cooldownMs - elapsed);
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.pending) {
          const item = this.pending;
          this.pending = null;
          this.lastSentAtMs = this.nowFn();
          this.dispatch(item.kind, item.text);
        }
      }, waitMs);
    }
    return false;
  }

  clear(): void {
    this.pending = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
