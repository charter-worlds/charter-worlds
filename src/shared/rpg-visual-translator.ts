// src/shared/rpg-visual-translator.ts
// Deterministic Visual Beat Translator: converts @ai-rpg-engine/sidecar events & verbs
// into crisp HUD narration lines and concrete dark-fantasy DiT stage.impulse cues
// (never leaks raw stat strings like "6 damage (HP 14/20)" into video world models).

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
  const cleaned = text
    .replace(STAT_NOISE_RE, '')
    .replace(/\bblood(?:y|ied|shed)?\b/gi, 'crimson sparks')
    .replace(/\bcorpse|gore|viscera\b/gi, 'fallen armor')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 220);
}

function extractEventText(ev: SidecarWireEventLike): string | null {
  const pres = ev.presentation;
  if (pres) {
    for (const key of ['text', 'narrative', 'description', 'message', 'line']) {
      if (typeof pres[key] === 'string' && pres[key].trim().length > 0) {
        return pres[key].trim();
      }
    }
  }
  const p = ev.payload ?? {};
  for (const key of ['text', 'message', 'description', 'dialogue', 'line', 'reason']) {
    if (typeof p[key] === 'string' && p[key].trim().length > 0) {
      return p[key].trim();
    }
  }
  return null;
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
  let subtitle: { speaker: string; text: string } | null = null;
  let impulseText: string | null = null;
  let impulseKind: 'environment' | 'interaction' | 'npc_speech' = 'environment';

  if (felt?.speaker?.text) {
    const speakerName = entityNamesById[felt.speaker.entityId] ?? felt.speaker.entityId;
    subtitle = { speaker: speakerName, text: felt.speaker.text };
    narrationEntries.push({
      id: `felt-${tick}-${felt.speaker.entityId}`,
      tick,
      kind: 'dialogue',
      speaker: speakerName,
      text: felt.speaker.text,
    });
  }

  let combatHit = false;
  let combatMiss = false;
  let combatDefeat = false;
  let targetDisplay = '';
  let physicalInteractionDesc = '';

  for (const ev of events) {
    const evType = ev.type.toLowerCase();
    const firstTarget = ev.targetIds?.[0];
    if (firstTarget && !targetDisplay) {
      targetDisplay = entityNamesById[firstTarget] ?? firstTarget;
    }

    const explicitText = extractEventText(ev);
    if (evType.includes('dialogue') || evType.includes('speak')) {
      const speakerId = String(ev.payload?.speakerId ?? ev.actorId ?? firstTarget ?? 'Speaker');
      const speakerName = entityNamesById[speakerId] ?? speakerId;
      const line = explicitText ?? String(ev.payload?.text ?? '');
      if (line) {
        if (!subtitle) subtitle = { speaker: speakerName, text: line };
        narrationEntries.push({
          id: ev.id,
          tick: ev.tick,
          kind: 'dialogue',
          speaker: speakerName,
          text: line,
        });
      }
      continue;
    }

    if (evType.includes('combat') || evType.includes('attack') || evType.includes('damage') || evType.includes('defeat')) {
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
      narrationEntries.push({
        id: ev.id,
        tick: ev.tick,
        kind: 'narrative',
        text: explicitText ?? `You step into ${roomName}.`,
      });
      continue;
    }

    if (explicitText) {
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
