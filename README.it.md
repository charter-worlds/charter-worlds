<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake commercial-safe Apache-2.0 rooms locally with <code>--max-splats</code> &amp; optional <code>pycolmap</code> global BA, stream-compact <code>.ply</code> scans up to 256 MiB (14× smaller <code>.spz</code> v3), publish a HiDPI <code>26.85 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Dual-360° Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
</p>

<p align="center">
  <a href="https://charter-worlds.github.io/charter-worlds/demo/"><img src="https://img.shields.io/badge/demo-Try%20Live%203DGS%20Demo-f59e0b.svg" alt="Try Live Demo"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds"><img src="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17933"><img src="https://www.bestpractices.dev/projects/17933/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://www.npmjs.com/package/charter-worlds"><img src="https://img.shields.io/npm/v/charter-worlds" alt="npm version"></a>
  <a href="https://charter-worlds.github.io/charter-worlds/handbook/"><img src="https://img.shields.io/badge/docs-handbook-amber.svg" alt="Handbook"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

È possibile creare localmente ambienti 3D Gaussian Splatting compatibili con Apache-2.0, adatti all'uso commerciale, a partire da video o foto acquisite con dispositivi mobili (`facebook/map-anything-apache` + opzionale BSD-3 `pycolmap` ottimizzazione globale del bundle + `Brush v0.3.0`), oppure importare qualsiasi scansione `.spz` / `.ply` del mondo reale fino a `256 MiB` con compressione automatica `14x` SH0 `.spz` v3 in streaming. È possibile livellare e classificare gli ambienti a 60 FPS in uno studio `$0.00` locale che implementa in primo luogo lo standard WCAG 2.1 AA (`127.0.0.1:4310`), estrarre dati per creare collisioni percorribili di 10 cm, tenendo conto della posizione di acquisizione (`WalkGrid` + binario glTF 2.0 `room.collision.glb`), pubblicare un Web Player autonomo, leggero e senza React HiDPI `26.85 KiB`, oppure esportare pacchetti giocabili con trigger per **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`, verificato in Blender 5.3.0 nativo)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Esplora la versione interattiva a 360° dell’Apache-2.0/MIT **[Cloister Chapel Demo](https://charter-worlds.github.io/charter-worlds/demo/)** in WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA immutabile `f2b1fdbc`), oppure crea offline delle versioni migliorate `20.4k–21.8k` di ambienti `.spz` v3 con una rappresentazione a superfici sottili, utilizzando `npx charter-worlds init ./my-world --demo`.*

---

## Funzionalità principali

- **Baking locale Apache-2.0 (`--max-splats` e bundle adjustment globale `pycolmap` opzionale):** Esegui solo da CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` e `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>` per ricostruire stanze SH0 pronte per uso commerciale con `facebook/map-anything-apache`, bundle adjustment globale BSD-3 `pycolmap` opzionale automatico (`1.74–2.56 cm` ATE a 360°), controllo `OPPOSITE_VIEW_COLLAPSE` e tetto splat in 3 passaggi (`0.60x` sottocampionamento di `points3D.bin` + `Brush v0.3.0 --max-splats` nativo + limite post-Brush).
- **Compattazione `.ply` in streaming fino a 256 MiB e `WalkGrid` basata sulle pose:** L'acquisizione progressiva a blocchi rimuove `f_rest_*` al volo nel formato canonico RUB `.spz` v3 (`~14x` più leggero). Importa pose COLMAP `images.{bin,txt}` o `capture.json` per derivare `captureEnvelope`, collisioni `WalkGrid` a ventaglio di frustum frontale con disco di sicurezza di `0.55 m`, blocco morbido del cono di imbardata in Studio e glTF 2.0 binario deterministico `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Web Player standalone HiDPI `26.85 KiB` e vetrina live a doppio 360°:** Il Web Player WebGL2 HiDPI basato su `ResizeObserver` (`preserveDrawingBuffer: false`, clamp EWA HiDPI scalato, allineamento pin 3D in pixel CSS su Retina `dpr=2` e mobile) esporta verso GitHub Pages o pacchetti `.zip` itch.io (PKZIP write-only) con contenimento pareti `WalkGrid`, pad touch mobile `44x44` px, nebbia di profondità, schede narrative protette da XSS, contatore `Clues X/Y`, mappa SVG con fog-of-war (`M`), Pointer-Lock FPS opzionale (`L`), preset di qualità, deep-link `#room=<id>` consentiti, audio Foley ambientale, zero web storage e fallback su ancora 2D.
- **Integrazione multi-motore pronta al gioco (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Esegui `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` per esportare splat normalizzati SH0 (`.spz` v3, `.ply` COLMAP o `.splat.glb` ratificato `KHR_gaussian_splatting` verificato nativamente in **Blender 5.3.0**), `room.collision.glb` co-registrato, `world.cw.json` e script trigger runtime privi di dipendenze da plugin esterni (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e UE5 `import_charter_world.py` che genera `PlayerStart` + attori `TriggerBox` etichettati).
- **Runtime snello a 3 dipendenze e supply chain verificabile:** Distribuisce rigorosamente **3 dipendenze runtime** (`sharp`, `ws`, `zod`) — React è solo di build (`devDependencies`) e `@google/genai` è una peer dependency opzionale caricata pigramente con `GENIE_SDK_NOT_INSTALLED` e zero perdite di tipi `.d.ts` — supportato da uno SBOM CycloneDX offline a 34 componenti bloccato sul lockfile (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) e `dependency-review.yml` con SHA fisso.
- **Portali 3D, hotspot, Town Audit a punto fisso e bundle portatili:** Collega flag di scoperta (`setsFlag` / `requiresFlag` / `lockedMessage`), individua staticamente stanze irraggiungibili o soft-lock tramite **Town Audit** e `bundle inspect`, applica i controlli di licenza SPDX `--commercial-only` / `--strip-nc` su bundle, Web Player e pacchetti motore, oppure collega modelli del mondo open source (`Zing-0.5` / `Iris-5B`) e la modalità Play di `@ai-rpg-engine/sidecar`.

---

## Avvio rapido (studio locale `$0.00`, creazione, player ed esportazione per i motori)

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, 20.4k-21.8k thin-surfel .spz v3)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a splat-capped room
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Interfaccia CLI completa

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
  charter-worlds export engine <project-id | init-dir> --target <godot|unity|ue5|gltf> [--out <dir>] [--zip <pack.zip>] [--commercial-only] [--strip-nc]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]
  charter-worlds bundle inspect <file.cwbundle.tgz> [--json]

Options:
  --port <n>               TCP port (default: 4310 Studio / 4315 play, or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Compilazione, verifica e audit dal codice sorgente

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/generate-prod-sbom.mjs > /dev/null
node scripts/verify-reproducible-build.mjs
```

---

## Worker GPU open source opzionale (`ws://127.0.0.1:8090`)

Per GPU RTX 5090 / CUDA locali o tunnel SSH di Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la **Sonda Worker** nella barra superiore all'interno dello studio (`GET /api/worker/probe`) per ispezionare le `worker.hello` funzionalità senza interrompere lo stato corrente della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati modificati rispetto a quelli non modificati:** memorizza i file JSON del mondo creati dall'utente, gli ancoraggi JPEG, i file `.spz` caricati (limite `96 MiB`) e i dati `.ply` trasmessi in streaming (limite `256 MiB` per il formato binario progressivo, limite `32 MiB` per il formato ASCII, limite `16 KiB` per la scansione dell'intestazione, mutex a esecuzione singola, limite `30 s` per il timeout dello stream), i file delle pose COLMAP (limite `16 MiB`), gli archivi `.cwbundle.tgz` (limite `256 MiB` per la compressione gzip, protezione per l'archiviazione di soli file regolari, limite SHA-256 per la verifica), il lettore Web statico e le esportazioni multi-motore (scrittura esclusiva in formato PKZIP, superficie zero per l'analisi ZIP), e i registri locali delle transazioni/sessioni, che devono essere strettamente contenuti all'interno di `--data-dir` o in percorsi di esportazione espliciti. Raccoglie **zero dati di telemetria**.
- **Contenimento in sandbox in fase di esecuzione e isolamento del baker tramite CLI:** si limita strettamente a `127.0.0.1` a meno che non venga fornito `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`). `src/server/bake-runner.ts` viene importato esclusivamente da `src/server/cli.ts` (nessuna importazione transitiva da `studio-server.ts`), rifiuta i flag e i collegamenti simbolici iniziali `-`, applica le liste di controllo `realpathSync` + per i nomi dei file eseguibili, viene eseguito con `shell: false`, imposta `PYTHONNOUSERSITE=1` e rimuove tutti i token ambientali dagli ambienti figlio. Studio applica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), lo streaming di RAM in sola lettura con una lista di controllo enumerata su `/export/engine.zip`, la lista di controllo per i file ausiliari + `__proto__` per il blocco + limiti per il frame LSP, la protezione temporale SHA-256 per CSRF + CSP rigoroso (`z.config({ jitless: true })`) e i payload RLE con limiti Zod `WalkGrid`. Il server `play` serve `dist/player/` da una lista di controllo precaricata all'avvio e solo dagli ancoraggi del progetto dichiarati (`0` CodeQL avvisi, `405` in caso di modifiche).
- **Traffico di rete in uscita, igiene della catena di fornitura e limiti di spesa:** le chiamate in uscita sono disabilitate per impostazione predefinita; l'attivazione opzionale `genie-4` per i burst nel cloud richiede `GEMINI_API_KEY`, il peer opzionale `@google/genai` e i limiti persistenti `SpendGuard`. La rotazione delle credenziali (`OSPS-BR-07.02`) e la governance SCA/delle licenze (`OSPS-VM-05`) sono documentate in [SECURITY.md](SECURITY.md) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Controllo di fiducia e verifica | Stato v0.8.0 | Verifica |
|---|---|---|
| OpenSSF Migliori pratiche e baseline OSPS | #17933: Superato al 100% · Argento 98% | Baseline OSPS L1 100% e L2 100%; Punteggio bloccato per dipendenze, fuzzing, vulnerabilità, SAST, test CI, pacchettizzazione e 5a versione consecutiva Immutable Release |
| Analisi statica (CodeQL) | 0 avvisi aperti | Zero avvisi aperti per server, client, player, ingestore di streaming, gate COLMAP, baker CLI, script di sovrapposizione ed esportatori per i motori |
| Test automatizzati di unità, matematica e runtime | Superato (221/221) | 39 suite di test Vitest (senza jsdom), tra cui 4 macchine a stati per l'ambiente di runtime del browser/player, con l'opzione --max-splats, overlay HF che fallisce in caso di errore e controlli sandbox. |
| Fuzzing basato sulle proprietà. | Superato (9 suite). | Suite di test fast-check dirette che coprono WalkGrid RLE, codec, trasformazioni, raggiungibilità, tar, zip, percorsi e RPC sidecar. |
| Controllo unificato della copertura del codice V8. | >= 90% / 80% | Controllo CI rigoroso (92,9% delle istruzioni, 82,6% dei rami) sui moduli condivisi, server, adattatori e runtime del browser/player. |
| Test su 3 browser WebGL2 e conformità WCAG 2.1 AA in CI. | 0 violazioni (23 audit). | Playwright WebGL2 + axe-core su Chromium e Firefox (ubuntu-24.04) e WebKit (macos-15); importazione verificata dei file .splat.glb/.collision.glb nativi di Blender 5.3.0. |
| Runtime ottimizzato e SBOM offline CycloneDX. | 3 dipendenze di runtime · 34 nodi SBOM. | Solo sharp, ws e zod in runtime (0 React, 0 @google/genai); script bloccati nel lockfile: scripts/generate-prod-sbom.mjs, THIRD_PARTY_NOTICES.md, SHA-pinned dependency-review.yml. |
| Build riproducibile e attestazioni. | REPRODUCIBLE_BUILD_OK | Parità di build multipiattaforma su client, player, server e pacchetto npm; Node 24 OIDC, provenienza Sigstore, SHA256SUMS e GitHub, rilasci immutabili. |
| Elementi Gold OpenSSF multi-organizzazione. | Pietra miliare aperta. | Organizzazione con un singolo manutentore (fattore di rischio 1); percorso multi-manutentore documentato in GOVERNANCE.md. |

Verificare qualsiasi versione in modo indipendente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnalare le vulnerabilità in privato tramite [GitHub Avvisi di sicurezza](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consultare [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Demo live 3DGS a 360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuale Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Introduzione, modalità Studio e Play, creazione locale di ambienti Apache-2.0, guida all'esportazione multi-engine (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), riferimento CLI/protocollo, architettura e matrice di sicurezza e affidabilità.
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Avvisi di terze parti](THIRD_PARTY_NOTICES.md)** · **[Guida al contributo](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Registro modifiche](CHANGELOG.md)**

---

## Licenza

MIT — vedere [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
