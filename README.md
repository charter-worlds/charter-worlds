# Charter Worlds

**Walkable neural room & town authoring studio — built open-source world-model first, with a swappable premium cloud option (`genie-4`) and a strict Phase 2 seam for `@ai-rpg-engine/sidecar`.**

Design rooms, streets, buildings, districts, cast members, and causal rules in a fast local-first studio (`$0.00` offline default), pin `<= 44 KB` 16:9 visual anchors for revisit permanence, walk spaces through a unified binary WebSocket stage, and export clean deterministic packs for real-time AI RPGs.

## Architecture Highlights

- **Open-Source World Models First (Charm Over Photorealism):**
  - Curated "Constraint-Charm" stylized art presets (*Chiaroscuro Oil Impasto*, *Tinted Ink & Woodcut*, *Storybook Gouache*, *Weathered Fresco*, *Noir Charcoal & Rain*) with optional canvas/paper grain overlays and 16:9 center-cover viewport blitting (`832×480`, `1280×704`, `1280×720`).
  - Native support for Apache-2.0 open-weight workers (`seedleap/zing-0.5`, `acvlab/ABot-World-0-5-5B-Iris`) over loopback WebSocket (`ws://127.0.0.1:8090` via Colab SSH tunnel or local WSL2 GPU) + `bakedSplat` (`.spz` / `.ply`) metadata slots for 60–120 FPS 3D Gaussian Splat rooms.
  - Automated `colab-runner` open-source evaluation lane in [`bench/colab/`](bench/colab/README.md) with 5-Gate rubric scoring (Return-Gaze Permanence, Action Fidelity, Style Durability, Mid-Stream Steering, and 5090 Portability).
- **Unified Binary WS Stage (`ws://127.0.0.1:4310/api/stage`):**
  - Single wire contract (`0x01` JPEG frames, `0x02` optional 48 kHz Int16 stereo PCM w/ `250 ms` jitter buffer, JSON controls) shared across **Offline Stub (`$0/s`)**, **Open-Source Worker (`$0/s`)**, and **Genie 4 Premium Cloud (`~$0.10/s`, strict opt-in)**.
  - Implements `Live Burst + Still-Frame Freeze ($0/s)`, Always-Active HUD Exit Plaque (`1`–`9`), `[E]/[Q]/[R]` & Cast impulses with Dual-Track RPG Subtitles, local WebAudio physical Foley fallback, 4-frame VAE chunk pacing, and lossless server-side `sharp` `[Pin Frame (<=44 KB)]`.
- **Hard Spend & Security Boundaries:**
  - Server binds strictly to `127.0.0.1:4310` with per-boot `X-Charter-Token` CSRF + loopback `Origin` guards.
  - Separate `tsconfig.server.json` and `tsconfig.client.json` (`types: []`, `src/server/**` excluded) enforce zero API keys in browser bundles at build time.
  - Optional `genie-4` bursts are protected by persistent `SpendGuard` (`+8` frame flush-tail reserve, Tier 1 RPD cap, hard cumulative dollar cap) and empirically verified `526 ms` WS Rescue-Attach crash recovery ([`spike/evidence/report.md`](spike/evidence/report.md)).
- **`world-forge` & `@ai-rpg-engine/sidecar` Seams:**
  - Pure one-way & non-destructive `.wfproject.json` re-import (`sourceHash` + `lockOverride` preserving pinned anchors and custom prompts).
  - Phase 2 two-file export (`content-pack.json` + `stage.neural.json`) preserving 1:1 `RoomNode.id === Zone.id` and strict-in `@ai-rpg-engine/sidecar@3.12.0` `submitAction` validation.

## Quick Start (`$0.00` Offline Studio)

```bash
npm install
npm run typecheck
npm test
npm run build
npm start
# Open http://127.0.0.1:4310
```

For hot-reloading UI development alongside the loopback server:

```bash
# Terminal 1
npm run dev:server

# Terminal 2
npm run dev:client
# Open http://127.0.0.1:5173
```

## License

MIT — see [LICENSE](LICENSE).
