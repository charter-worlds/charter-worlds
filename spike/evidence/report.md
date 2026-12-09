# Charter Worlds — Phase 0 Empirical Spike Report (`genie-4` v1beta)

- **Repository:** `E:\AI\charter-worlds\charter-worlds` (migrated from temporary Phase 0 folder `E:\AI\lantern-stage`)
- **Date Executed:** `2026-12-08` (Pacific) / `2026-12-09T02:00Z–02:24Z`
- **Fixture:** `spike/fixtures/chapel-threshold.json` (read-only copy of `world-forge@5.2.0` `chapel-threshold-exportable.json`, 5 zones: `chapel-entrance`, `chapel-nave`, `chapel-alcove`, `vestry-door`, `crypt-chamber`)
- **Total Live Sessions:** `9 / 50` Tier 1 daily RPD (sequential, 1 active session at a time)
- **Total Verified Spend:** **`$13.9466`** (hard cap `$18.00`; estimated `$13.7088`; variance `+1.7%` from 4-frame planning-step alignment + input tokens; `~$126` remaining of `$140` AI Studio credits)
- **Errors / Safety or Recitation Blocks:** **`0`** across all 9 live sessions (including `< 46 KB` re-fed SynthID anchor JPEGs and sanitized dark-fantasy `Ash Ghoul` + `Crypt Fog` crypt scenes)

---

## 1. Executive Summary & Go/No-Go Matrix

| Exp | Objective | Sessions | Actual Spend | Verdict | Key Finding |
|---|---|---:|---:|---|---|
| **Exp 1A** | Clean `session.complete()` billing & token accounting | 1 | `$1.0080` | **PASS** (with wire discovery) | Exact `240 tokens/frame` (`57,600` output tokens for `240` frames). `GET /v1beta/interactions/{id}` returns `500`; authoritative `usage` arrives exclusively on WS `interaction.completed` (`event.usage`). |
| **Exp 1B** | Crash-recovery billing shutoff (`SIGKILL` @ 48 frames) | 1 | `$0.5042` | **PASS via WS Rescue-Attach** (REST `/cancel` FAILS) | `POST .../cancel` returns `400 ("Cancelling this interaction is not supported")`. **WS Rescue-Attach (`ai.interactions.connect(id)` → `complete()`) succeeded in `526 ms`** (`28,800` output tokens = exact `120` frames), halting generation cold (verified `+10 s` later: only 5 cached tail frames replayed in `99 ms` → immediate `step.stop` + `interaction.completed`). **Locks Phase 1B to Local Node-Owned WS Relay.** |
| **Exp 2A & 2B** | Compiled `world-forge` rooms, `Rule:` triggers, Foley quality | 2 | `$4.5028` | **PASS** (with nuance) | TTFF `3.49–3.55 s`, `20.4–21.1 fps`, zero premature frame-1 misfire, **zero hallucinated music** (clean footsteps, fire crackle, vaulted wind). Exp 2B (`chapel-nave`) fired the Broken Altar candle-flare `Rule:` cleanly on approach; Exp 2A (`chapel-entrance`) walked smoothly past the hooded pilgrim, who spontaneously spoke *"The chapel doors remain closed to travelers until the dusk bell rings."* keeping doors shut (planner narrative override). |
| **Exp 3A, 3B, 3C** | Re-entry permanence (`45,783 B` 16:9 JPEG anchor vs text-only) + Phase 2 occupant hydration | 3 | `$4.0330` | **PASS on 3A/3B; PIVOT TRIGGERED on 3C (Risk 2)** | Re-feeding `< 46 KB` SynthID anchor passed safety (`66` image input tokens ≈ `$0.0001`). Anchor locked architecture verbatim (`cosine 0.9985` vs text-only drift `0.8012`). However, **Exp 3C (`cosine 0.9987`) locked Frame 1 to the empty architectural anchor and ignored prompt-injected Brother Aldric** — confirming Risk 2 pivot for Phase 2 dynamic NPCs. |
| **Exp 4A & 4B** | Mid-session `input` steering (1-shot vs `10× @ 150 ms` burst) for environment & NPC dialogue | 2 | `$3.8986` | **PASS** (with dialogue nuance) | Zero camera cuts, zero safety blocks on sanitized `Ash Ghoul`. Both lit pale-blue wall sconces + parted crypt fog + triggered eerie spoken voice. **`10× @ 150 ms` burst (`+315` input tokens = `$0.00047`) was faster (`+2.0 s` / frame 144 vs `+2.5 s` / frame 156) with cleaner pillar-mounted sconces.** Crucially, Genie 4 treats quoted `input` speech as a **semantic NPC utterance prompt** (paraphrased in-character), NOT verbatim TTS. |

---

## 2. Session-by-Session Verified Ledger (`data/spend-ledger.json`)

| Exp | Room | Interaction ID (prefix) | TTFF | Frames | Eff. FPS | Input Tokens (Modality) | Output Tokens | Actual Cost | Usage Source |
|---|---|---|---:|---:|---:|---|---:|---:|---|
| 1A | `chapel-entrance` | `v1_ChZLTFlZYTR1...` | `~5.0 s` | 240 | `~22.0` | `150` (text) | 57,600 | `$1.0080` | `frame-estimate` (settled; `GET` returned 500) |
| 1B | `chapel-entrance` | `v1_ChdyN2dZYTky...` | `~4.5 s` | 120* | — | `150` (text) | 28,800 | `$0.5042` | `ws-terminal` (Probe 2 rescue `interaction.completed`) |
| 2A | `chapel-entrance` | `v1_ChctYm9ZYTYt...` | `3,548 ms` | 536 | `21.12` | `150` (text) | 128,640 | `$2.2514` | `ws-terminal` |
| 2B | `chapel-nave` | `v1_ChdGN3NZYTZL...` | `3,494 ms` | 536 | `20.38` | `139` (text) | 128,640 | `$2.2514` | `ws-terminal` |
| 3A | `chapel-nave` (text-only) | `v1_ChdOcnNZYTlq...` | `2,783 ms` | 320 | `18.42` | `184` (text) | 76,800 | `$1.3443` | `ws-terminal` |
| 3B | `chapel-nave` (anchored) | `v1_ChdTN3NZYTY3...` | `3,805 ms` | 320 | `21.96` | `139` text + `66` image (`205`) | 76,800 | `$1.3443` | `ws-terminal` |
| 3C | `chapel-nave` (anchored + Aldric) | `v1_ChdYN3NZYS1q...` | `5,947 ms` | 320 | `22.41` | `184` text + `66` image (`250`) | 76,800 | `$1.3444` | `ws-terminal` |
| 4A | `crypt-chamber` (1-shot) | `v1_ChdkTHNZYTlm...` | `3,355 ms` | 464 | `22.33` | `171` (text) | 111,360 | `$1.9491` | `ws-terminal` |
| 4B | `crypt-chamber` (10× burst) | `v1_ChdqYnNZYTVu...` | `4,090 ms` | 464 | `22.46` | `486` (text, `+315` burst) | 111,360 | `$1.9495` | `ws-terminal` |
| **Total** | **9 Sessions** | — | **`2.78–5.95 s`** | — | **`18.4–22.5`** | — | **796,800** | **`$13.9466`** | **100% under `$18.00` cap** |

*\*Note on Exp 1B frame count:* Worker received `48` frames prior to `SIGKILL`, server continued for ~`72` frames during the `1.5 s` kill-to-rescue gap + `526 ms` rescue connect/drain (`120` total frames = `28,800` output tokens on `interaction.completed`). Probe 3 (`+10 s` later) observed `5` cached tail frames (`317342, 317349, 318956, 318180, 315678` bytes — byte-identical to Probe 2's final 5 frames `#116–#120`) replayed in `99 ms` before immediate `step.stop` + `interaction.completed`, proving **zero new server-side generation occurred after rescue `complete()`**. (Because `run-spike.ts` used a naive `framesObserved === 0` boolean, `data/spend-ledger.json` logged `status: "failed"` on `live-exp1b-*`; forensic byte comparison in `exp1b-probe2-ws-events.json` vs `exp1b-probe3-verify.json` confirms the kill gate PASSED.)

---

## 3. Verified `genie-4` `v1beta` Wire Truths

1. **No REST `GET` polling for `genie-4`:** `GET /v1beta/interactions/{id}`, `GET /v1/interactions/{id}`, and `ai.interactions.get(id)` all return HTTP `500 Internal error encountered`. Authoritative token billing (`total_output_tokens`, `total_input_tokens`, `input_tokens_by_modality`, `output_tokens_by_modality`) must be captured directly from `event.usage` on the WebSocket `interaction.completed` frame.
2. **No REST `/cancel` for `genie-4`:** `POST /v1beta/interactions/{id}/cancel` returns HTTP `400 {"error":{"message":"Cancelling this interaction is not supported.","code":"invalid_request"}}` on both completed and active `in_progress` sessions.
3. **WS Rescue-Attach (`ai.interactions.connect(id)` → `complete()`) is the real kill switch:** Reattaching to an orphaned `interactionId` over WebSocket and sending `complete()` stopped generation in `526 ms` with full usage telemetry.
4. **4-frame generation cadence & exact billing:** Calling `complete()` at frame `528` (`22.0 s`), `312` (`13.0 s`), or `456` (`19.0 s`) flushes 2 in-flight planning steps (`+8` frames → `536`, `320`, `464` billed frames) at exactly `240` video tokens/frame (`$17.50 / 1M`). Audio arrives as raw 48 kHz 16-bit stereo PCM (`8,000` bytes/frame, bundled in video token price).
5. **Input modality costs are negligible:** A `< 46 KB` `1280×720` JPEG `reference_image` costs only `66` image tokens (`~$0.0001`), and a `10× @ 150 ms` mid-session `input` burst adds only `315` text tokens (`~$0.00047`).
6. **Identical `world_prompt` text is deterministic:** Re-sending the exact same prompt string produced byte-identical Frame 1 (`277,957 B`) and Frame 24 (`302,153 B`) between Exp 1A and Exp 1B.

---

## 4. Visual & Audio Audit Findings

### Exp 2 — Compiled Rooms (`chapel-entrance` & `chapel-nave`)
- **Exp 2A (`chapel-entrance`):** Smooth forward walk along the damp flagstone path past the hooded pilgrim up to the iron-hinged oak chapel doors (`exp2a-chapel-entrance-frame-0024.jpg` → `0480.jpg` → `0528.jpg`). Audio (`exp2a-chapel-entrance.wav`, peak `-19.78 dBFS`): crisp fire crackle, gravel footsteps, zero music — and as the player approached the doors, the hooded pilgrim spontaneously spoke *"The chapel doors remain closed to travelers until the dusk bell rings."* keeping the doors shut. **Takeaway:** Ambient NPCs placed near a `Rule:` trigger can cause the Gemini planner to narratively block or alter the trigger; bind door/portal transitions to explicit HUD Exit actions, not physics collision.
- **Exp 2B (`chapel-nave`, architectural anchor source):** Smooth forward walk down the central pew-flanked aisle toward the Broken Altar and iron-banded vestry door (`exp2b-chapel-nave-arch-frame-0024.jpg` → `0480.jpg`). **Dormant tallow candles along the Broken Altar base visibly flared to life with warm golden flame on approach**, matching the compiled `Rule:`. Audio (`exp2b-chapel-nave-arch.wav`, peak `-43.93 dBFS`): cavernous stone wind/reverb and soft footsteps, zero music. Frame 24 compressed via `sharp` to `spike/evidence/chapel-nave.arch.jpg` at **`45,783` bytes** (`<= 46,000` B).

### Exp 3 — Anchor Permanence & Phase 2 Dynamic Hydration (Risk 2 Pivot)
- **Exp 3A (`text-only + Brother Aldric`):** `cosine = 0.8012` against `chapel-nave.arch.jpg`. Brother Aldric spawned cleanly in silver-trimmed vestments with a warm lantern (`exp3a-text-only-hydrated-frame-0001.jpg`), **but the nave architecture drifted significantly** (vestry door relocated behind the altar, extra mid-aisle stone column appeared, stained-glass window framing changed).
- **Exp 3B (`anchor + base prompt`):** `cosine = 0.9985`. Frame 1 matched `chapel-nave.arch.jpg` verbatim with zero SynthID or safety rejection (`exp3b-anchored-base-frame-0001.jpg`).
- **Exp 3C (`anchor + Brother Aldric`):** `cosine = 0.9987`. **Risk 2 Pivot Confirmed:** `reference_image` overrode the text prompt at Frame 1 and throughout the 13 s idle hold (`exp3c-anchored-hydrated-aldric-frame-0001.jpg` & `0312.jpg`); Brother Aldric did NOT appear and lighting did not shift to warm amber.
  - **Architectural Implication for Phase 2:** `reference_image` is an exact visual frame-1 lock. To render dynamic `@ai-rpg-engine/sidecar` occupancy or lighting shifts inside a permanent room, Phase 2 must use one of two strategies:
    1. **Post-Connect `t = 0.5 s` `input` Burst** ("A robed chapel brother holding a brass lantern steps out from behind the stone pillar and waits") — `$0` extra API dependencies, slight arrival animation delay; OR
    2. **Cheap Image-Edit Composite (`~$0.02` via Gemini Flash Image / `$0` local ComfyUI)** editing the room's base architectural anchor JPEG before `world_setup` — instant Frame-1 presence with 100% architectural lock.

### Exp 4 — Mid-Session `input` Steering (`crypt-chamber`, 1-shot vs `10× @ 150 ms`)
- **Safety & Sanitizer Check:** `wf-importer.ts` + `prompt-compiler.ts` mapped `Ash Ghoul` + `Crypt Fog (70%)` into a stylized painterly `"gaunt cinder-clad spectral sentinel draped in tattered ash-gray shroud cloth"` — **0 safety blocks** across both sessions.
- **Visual Impulse 1 (`frame 96`, pale-blue wall sconces + parting fog):**
  - **Exp 4B (`10× @ 150 ms` burst):** Sconces lit cleanly on both stone pillars with parting mist by **frame 144 (`+48` frames / `+2.0 s`, onset between frames 136–144)** — zero camera cut, crisp architectural placement (`exp4b-10x-burst-frame-0144.jpg`).
  - **Exp 4A (1-shot):** Sconces were NOT yet lit at frame 144 and appeared by **frame 156 (`+60` frames / `+2.5 s`)**, with one floor-level floating torch artifact (`exp4a-oneshot-frame-0156.jpg`).
  - **Verdict:** Default to `10× @ 150 ms` burst (`+$0.00047` per event) with a `2.0 s` client mutex cooldown.
- **Audio Impulse 2 (`frame 264`, `"Who disturbs the ashes beneath the chapel seal?"`):**
  - Both WAVs (`exp4a-oneshot.wav`, `exp4b-10x-burst.wav`) produced clean dripping-water / wind / fire-crackle Foley with zero music, AND rendered an eerie, resonant spectral spoken voice (`-19.0 dBFS` / `-20.01 dBFS`).
  - **Critical Discovery (Semantic Paraphrase, Not Verbatim TTS):**
    - Exp 4A spoke: *"Who dares disturb the eternal slumber of this sanctum?"*
    - Exp 4B spoke: *"None may pass the seal of forgotten slumber."*
  - **Verdict for Phase 2:** Genie 4's native voice is atmospheric NPC reaction flavor, NOT deterministic quest-clue delivery. Exact `felt.speaker` text from `@ai-rpg-engine/sidecar` MUST always display in the deterministic RPG HUD / dialogue box (with optional local TTS on frozen frames).

---

## 5. Locked Architectural Decisions Going Into Phase 1A & 1B

1. **Phase 1B Transport = Local Node-Owned WebSocket Relay (`127.0.0.1`):**
   - `Browser <--local 127.0.0.1 WS--> Local Node Relay <--Google WS--> Genie 4`.
   - Eliminates `GET /interactions/{id}` `500` blind spot (server directly sees `interaction.completed` `event.usage`), eliminates browser-crash orphans (local WS disconnect triggers immediate `session.complete()` + disk-persisted `activeInteractionId` WS Rescue-Attach on crash/restart), eliminates `authTokens.create`, and removes the `64 KB` WebRTC SCTP ceiling (though we keep `<= 46 KB` anchor normalization for portability).
2. **Phase 1A (`$0.00` Offline Room & Town Studio) First:**
   - Single-package Vite + React + Node TypeScript studio in `E:\AI\charter-worlds\charter-worlds`.
   - Default `WORLD_MODEL_BACKEND=stub` (`$0.00`) for 2D schematic Room/Building/Exit graph editing, Room/District/Occupant/Rule inspector + live Genie 4 Prompt Linter, one-way `.wfproject.json` import (`world-forge@5.2.0`), `< 46 KB` `1280×720` JPEG anchor cropper/compressor, and `Live Burst + Still-Frame Freeze` first-person walk stage.
3. **Phase 2 (`@ai-rpg-engine/sidecar@3.12.0`) Seam Preserved:**
   - 1:1 `RoomNode.id === Zone.id`, `StrictSidecarSubmitActionParamsSchema` (zero extra top-level keys), empty architectural anchors + chosen Risk 2 hydration strategy, and HUD-authoritative `felt.speaker` dialogue.

---

## 6. Carbon Phase 0 Sign-Off (AI Studio Review)

- **Formal Verdict:** **UNCONDITIONAL GO** (`Phase 1A $0 Offline Studio -> Phase 1B Local Node-Owned WS Stage`).
- **Exp 3C Risk 2 Pivot — Locked to Hybrid (C):**
  - Keep `canonicalAnchor`, optional `architecturalAnchor`, and optional `variantAnchors` (content-addressed disk cache keyed by `sha256(archSha + stateSignature)`) on `RoomNode.neural` from Day 1 so Phase 2 needs zero schema migration.
  - Phase 1A/1B uses `canonicalAnchor` as-is (`$0.00` composite cost, `0.9985` revisit permanence).
  - Phase 2 uses cached `~$0.02` image-edit composites (Gemini Flash Image or `$0` local ComfyUI over `architecturalAnchor`) for pre-existing room occupancy/lighting (Frame-1 accuracy + visible in `$0/s` Still-Frame mode), and post-frame-12 `10× @ 150 ms` continuous-entrance bursts for live mid-session NPC arrivals.
- **Five Empirical Refinements Locked for Phase 1A/1B:**
  1. **Flush-tail budget compensation:** Send `complete()` at `maxBurstFrames - 8` and reserve `+1,920` output tokens (`+$0.0336`) in `spend-guard.ts` so the `+8` frame flush tail never overshoots a hard cap.
  2. **Binary local WS framing + `250 ms` AudioWorklet jitter cushion (Phase 1B):** Node decodes base64 once (`latestJpegBuffer` kept in RAM for lossless `sharp` `[Pin Current Frame]`), streams binary frames (`0x01` JPEG, `0x02` 8,000-byte PCM) over `ws://127.0.0.1`, and pre-buffers 6 audio chunks (`250 ms`) to absorb `18.4–22.5 fps` arrival jitter cleanly.
  3. **Always-active HUD Exit Bar + doorway-clearance linter:** Room exits work in both `$0/s` Frozen/Still mode and Live mode; waiting NPCs default to `"midground beside..."` unless explicitly flagged as blockers.
  4. **Dual-track caption + diegetic voice UI:** Render exact authored/`felt.speaker` text in a subtle lower-third RPG subtitle box alongside Genie 4's paraphrased diegetic voice.
  5. **100% `$0.00` self-contained Phase 1A first:** Ship and verify the full Offline Room & Town Studio (`StubWorldModelAdapter`, Vitest + Playwright) at `$0.00` spend before wiring `genie4-broker.ts` in Phase 1B.

