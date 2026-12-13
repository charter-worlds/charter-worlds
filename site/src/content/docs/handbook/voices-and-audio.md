---
title: Offline -18 LUFS Voices, Foley & Adaptive WebAudio
description: Bake deterministic -18.0 LUFS Kokoro voice stems via CLI-only bake-voices and optional peer @mcptoolshop/voice-soundboard-core, author {emotion} and [pause] markup with clean WCAG 2.1 AA captions, configure room LocalFoleySynth acoustics, and mix ambient ducking with staggered AudioDirector stingers.
---

Charter Worlds ships a zero-telemetry, zero-external-API audio architecture combining **offline-baked `-18.0 LUFS` dialogue voice stems**, **procedural broadband room Foley**, and **adaptive RPG stingers** — all routed through a single WebAudio bus with automatic ambient ducking, pop-free cancellation, and single-announce WCAG 2.1 AA captions.

---

## Optional Peer & CLI-Only `bake-voices` Isolation

Voice synthesis runs strictly offline at author time through `charter-worlds bake-voices` (`src/server/voice-baker.ts`):

- **Optional Peer Dependency:** Install `@mcptoolshop/voice-soundboard-core@^1.2.0` alongside Charter Worlds only when you want to synthesize voices (`npm install @mcptoolshop/voice-soundboard-core`). It is never bundled into `dist/player/`, never referenced in public `.d.ts` files, and never added to the production SBOM unless you install it.
- **Zero Studio HTTP Execution Surface:** Just like `bake-runner.ts`, `voice-baker.ts` is imported exclusively by `src/server/cli.ts` (enforced by a recursive module-import graph test). Studio can upload and preview pre-baked `.wav`/`.mp3` files, while synthesis subprocesses run strictly from the CLI with `shell: false`, `PYTHONNOUSERSITE=1`, stripped environment variables, and strict executable allowlists.

### Installing & Running `charter-worlds bake-voices`

```bash
# 1. Preview every dialogue node that will be synthesized ($0, zero subprocesses)
charter-worlds bake-voices ./my-world --dry-run --json

# 2. Bake with local Python Kokoro TTS (auto-selects 80 kbps .mp3 if ffmpeg is available, else 16 kHz .wav)
charter-worlds bake-voices ./my-world --backend python --format auto

# 3. Bake via a local loopback TTS HTTP endpoint (127.0.0.1 / [::1] / localhost only; redirects blocked)
charter-worlds bake-voices ./my-world --backend http --url http://127.0.0.1:8080/tts --format auto

# 4. Deterministic zero-model synthetic WAV stems for offline CI or pacing previews
charter-worlds bake-voices ./my-world --backend synthetic --format wav
```

### `bake-voices` Flag Reference

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--data-dir <dir>` | `./data` | Workspace root (omit when passing an `init` directory directly) |
| `--backend <kind>` | `python` | Synthesis engine: `python` (local Kokoro stdin driver), `http` (loopback-only JSON POST, `redirect: 'error'`), or `synthetic` (deterministic local test speech WAV) |
| `--url <http://...>` | none | Loopback URL required when `--backend http` (rejects non-loopback hosts with `INVALID_VOICE_URL`) |
| `--voice <id>` | `bm_george` | Default Kokoro `voiceId` for dialogue nodes without a per-node `voiceId` |
| `--speed <0.5..2.0>` | `1.0` | Synthesis speech rate multiplier |
| `--voice-license <SPDX>` | `Apache-2.0` | SPDX license provenance stamped on baked stems (Kokoro weights are Apache-2.0) |
| `--format <mode>` | `auto` | `auto` (`80 kbps` `24 kHz` `.mp3` via `ffmpeg`, falling back cleanly to `16 kHz` mono `.wav`), `mp3`, or `wav` |
| `--force` | off | Re-bake all stems even when the content-addressed cache key matches |
| `--dry-run` | off | Plan work and report cache hits/misses without invoking TTS |
| `--json` | off | Emit structured JSON baking receipt |

---

## Per-Node `voiceId`, `{emotion}` / `[pause]` Markup & Caption Stripping

Each dialogue node (`RpgDialogueNode`) supports an optional per-node **`voiceId`** (e.g. `bm_george`, `af_bella`, `bf_emma`) and expressive speech markup inside `text`:

- **Emotion Spans:** `{whisper}Do not wake what sleeps beneath the nave.{/whisper}` or `{stern}Hold there, traveler.{/stern}`
- **Pause Directives:** `The seal is broken... [pause:450ms] step lightly.`

During `bake-voices`, `@mcptoolshop/voice-soundboard-core` parses `{emotion}` spans and `[pause:...]` segments into chunked synthesis calls stitched with `150 ms` silence gaps. At runtime in both Studio and the Web Player, `stripVoiceMarkupForCaption()` (`src/shared/voice-text.ts`) strips every `{emotion}` tag and `[pause:...]` token cleanly so players **never** see raw markup inside the Dialogue Drawer or bottom Voice Caption Pill.

---

## Loudness Mastering (`-18.0 LUFS`), Caps & Incremental Cache

Every baked or uploaded `.wav` stem passes through ITU-R BS.1770-4 loudness mastering (`src/server/voice-audio.ts`):

| Parameter | Enforced Value | Rationale |
| :--- | :--- | :--- |
| **Integrated Loudness** | **`-18.0 LUFS`** (`VOICE_TARGET_LUFS`) | Consistent speech level across every speaker and room without sudden blasts |
| **True Peak Ceiling** | **`-1.0 dBTP`** (`VOICE_TRUE_PEAK_DBFS`) | Eliminates inter-sample clipping during browser `decodeAudioData` and MP3 transcoding |
| **MP3 Output Target** | `80 kbps` · `24 kHz` mono (`<= 512 KiB`) | Compact web delivery (`~10 KB/s`) with crisp vocal intelligibility |
| **WAV Fallback Target** | `16 kHz` 16-bit PCM mono (`<= 512 KiB`) | Zero-`ffmpeg` lossless fallback with bounded download footprint |
| **Max Stem Size** | **`512 KiB`** (`VOICE_STEM_MAX_BYTES`) | Rejects oversized stems cleanly (`VOICE_STEM_TOO_LARGE`) |

- **Content-Addressed Incremental Cache (`computeVoiceStemContentKey`):** Hashes `(normalizedText, voiceId, speed, format, backend)`. Re-running `bake-voices` after editing one dialogue line re-synthesizes **only** that changed node and reuses all untouched stems in milliseconds.
- **Studio Upload & Preview:** Under **Cast & Rules → DialogueAuthoringPanel**, upload pre-baked `.wav` (auto-normalized to `-18.0 LUFS` / `<= 512 KiB`) or `.mp3` (`<= 512 KiB`) directly to any node (`POST /api/projects/:id/dialogues/:dialogueId/nodes/:nodeId/voice`) and click **Play Preview** to audition it in-browser.

---

## Room Acoustic `LocalFoleySynth` Profiles

Every room generates `$0` procedural broadband physical Foley in `src/client/foley-synth.ts` (`BiquadFilterNode` + subtle filtered noise bed + footsteps, doorway latch, and inspect cues), crossfading smoothly over `0.35 s` on room transitions:

| Acoustic Profile | Sonic Character | Typical Rooms |
| :--- | :--- | :--- |
| `open-air` | Brighter exterior breeze and open-sky dispersion | Courtyards, streets, rooftops, cliffs |
| `stone-hall` | Mid-warm architectural room resonance | Chapel naves, cloisters, stone halls |
| `hearth` | Warm low-pass interior ambiance | Taverns, libraries, workshops, studies |
| `crypt` | Deep low-frequency cavern dampness | Crypts, cellars, catacombs, tunnels |

---

## Adaptive WebAudio Mixing: Ducking, Stingers & Global Mute

The lazy RPG audio layer (`src/player/rpg-audio.ts` + `voice-stem-player.ts`) coordinates three concurrent audio tiers over one shared `AudioContext`:

```text
  LocalFoleySynth bed ──► duckGain (min-aggregator) ──► masterGain (<= 0.14) ──┐
  VoiceStemPlayer (-18 LUFS) ──► voiceGain (18 ms pop-free stop) ──────────────┼──► outputMuteGain ──► speakers
  AudioDirector stingers ──► stingerRoundGain (15 ms fade) ──► sfxGain (0.20) ─┘
```

### `AmbientDuckCoordinator` Min-Ducking

Instead of letting a short stinger restore full ambient volume mid-sentence, `AmbientDuckCoordinator` tracks independent duck requests (`'voice'` and `'director'`) and applies `Math.min(...activeDucks)` over a `180 ms` linear ramp (avoiding Firefox-incompatible `cancelAndHoldAtTime`):

- **`voice` channel:** Ducks room Foley to **`0.28`** while an NPC speaks.
- **`director` channel:** Ducks room Foley to **`0.55`** during combat/quest stingers.
- When both are active, effective duck stays at **`0.28`** until the voice line finishes.

### 8 Staggered `AudioDirector` Procedural Stingers

`RpgAudioController` maps deterministic RPG events via `@ai-rpg-engine/audio-director` & `@ai-rpg-engine/presentation` into **8 procedural WebAudio stingers** (using `Math.floor(performance.now())` strictly outside `stateHash` so audio never affects save determinism):

| Cue ID (`ProceduralCueKind`) | Triggered Events | Cooldown |
| :--- | :--- | :---: |
| `combat.hit` | `combat.damage.applied`, `combat.contact.hit`, `combat.entity.defeated` | `80 ms` |
| `combat.miss` | `combat.contact.miss`, `combat.reposition.fail`, `combat.disengage.fail` | `80 ms` |
| `combat.guard` | `combat.guard.start`, `combat.guard.absorbed`, `combat.brace.start`, `combat.reposition.*` | `100 ms` |
| `combat.victory` | `combat.victory`, `encounter.victory` | `400 ms` |
| `combat.defeat` | `combat.defeat`, `encounter.defeat` | `400 ms` |
| `combat.retreat` | `combat.retreat`, `combat.disengage.success`, `encounter.retreat` | `300 ms` |
| `item.equipped` | `item.equipped`, `item.unequipped` | `120 ms` |
| `quest.advanced` | `quest.advanced`, `quest.completed`, `charter.hostile.pacified` | `250 ms` |

- **`+180 ms` Multi-Actor Stagger:** When multiple actors resolve in one combat round, cues play at `0 ms`, `+180 ms`, `+360 ms` so hits, guards, and defeats read cleanly instead of clashing.
- **Pop-Free Cancellation:** Clicking **Replay Voice** or closing a dialogue applies an **`18 ms` micro-ramp stop** on the active voice stem; advancing rounds early applies a **`15 ms` linear fade** on the previous stinger round bus.
- **Global Mute (`outputMuteGain`):** Toggling the HUD `Audio: On / Off` button ramps `outputMuteGain` (`25 ms`) to silence Foley, voices, and stingers simultaneously.

---

## Single-Announce WCAG 2.1 AA Captions & SPDX Gating

- **Single-Announce Rule (Zero Double Screen-Reader Chatter):** When the Dialogue Drawer is open, the dialogue body displays stripped text + a `[Replay Voice]` button while the bottom `#rpg-voice-caption` pill stays strictly `hidden`. When a closed-drawer bark fires (such as a prop trigger voice line), `#rpg-voice-caption` mounts cleanly at `>= 4.5:1` contrast with `aria-live="polite"`.
- **SPDX Commercial Gate:** Voice stems store `provenance.license` and `provenance.commercialUseAllowed`. Exporting with `--commercial-only` blocks any `CC-BY-NC-SA-4.0` voice stem (or strips it cleanly into `omittedAssets[]` with `--strip-nc`) across Web Player, `.cwbundle.tgz`, and multi-engine packs.
