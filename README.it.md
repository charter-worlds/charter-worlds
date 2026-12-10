<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake Apache-2.0 rooms locally in under 60 s, stream-compact <code>.ply</code> scans up to 256 MiB (14x smaller <code>.spz</code> v3), extract capture-aware 10 cm collision, publish a <code>27 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

Crea localmente ambienti 3D Gaussian Splatting compatibili con gli standard commerciali Apache-2.0 a partire da video o foto acquisite con dispositivi mobili (`facebook/map-anything-apache` + `Brush v0.3.0`), oppure importa qualsiasi scansione `.spz` / `.ply` del mondo reale fino a `256 MiB` con compressione automatica `14x` SH0 `.spz` v3 in streaming. Modella e classifica gli ambienti a 60 FPS in uno studio `$0.00` locale che implementa in primo luogo lo standard WCAG 2.1 AA (`127.0.0.1:4310`), importa le pose COLMAP per una collisione percorribile di 10 cm consapevole della posizione (`WalkGrid` + binario glTF 2.0 `room.collision.glb`), collega gli ambienti con portali di porte 3D e hotspot ispezionabili verificati tramite un controllo fisso di **Town Audit**, pubblica un lettore Web autonomo senza React `27.0 kB` con supporto per il tocco mobile, oppure esporta pacchetti giocabili con trigger cablati per **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`)**. Prova la **[Demo interattiva di 3 ambienti](https://charter-worlds.github.io/charter-worlds/demo/)** direttamente nel tuo browser.

---

## Funzionalità principali

- **Baking locale Apache-2.0 e gate di integrità delle pose COLMAP:** Esegui solo da CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` e `charter-worlds bake <framesDir|clip.mp4> --room <id>` per ricostruire ambienti SH0 sicuri per uso commerciale in meno di 60 secondi con `facebook/map-anything-apache` + `Brush v0.3.0`, blocco automatico `OPPOSITE_VIEW_COLLAPSE` e zero superficie di sottoprocessi HTTP in Studio.
- **Compattazione in streaming `.ply` fino a 256 MiB e `WalkGrid` consapevole della cattura:** L’acquisizione progressiva a blocchi rimuove `f_rest_*` al volo verso `.spz` v3 RUB canonico (`~14x` più piccolo). Importa pose COLMAP `images.{bin,txt}` o `capture.json` per ricavare i limiti `captureEnvelope`, collisioni `WalkGrid` a ventaglio orientato dell’emisfero frontale con disco libero di spawn da `0.55 m`, blocco morbido del cono di imbardata in Studio e `room.collision.glb` glTF 2.0 binario deterministico (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Collante runtime multi-motore giocabile (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Esegui `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (o esporta direttamente da Studio) per produrre splat normalizzati SH0 onesti (`.spz` v3, `.ply` COLMAP o `.splat.glb` ratificato `KHR_gaussian_splatting`), `room.collision.glb` co-registrato, `world.cw.json` e script trigger compilabili senza dipendenze da plugin di terze parti (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e `import_charter_world.py` per UE5 che genera `PlayerStart` + attori `TriggerBox` etichettati).
- **Nebbia di profondità shader, grading, ritaglio AABB e normalizzazione scansioni:** Preset di coordinate non distruttivi `opengl-y-up`, `opencv-y-down` e `z-up`, compensazione alfa Mip-Splatting `FLAG_ANTIALIASED` di Niantic SPZ, esposizione sicura con alfa premoltiplicato, tinta RGB, nebbia di profondità esponenziale, box di ritaglio AABB in spazio mondo, co-trasformazioni rigide di portali/hotspot/`captureEnvelope` e `[Auto-Center & Floor]`.
- **Web Player autonomo immersivo da `27.0 kB` senza React (`init --demo`, `play`, `export player`):** Esporta qualsiasi città su GitHub Pages o in uno `.zip` per itch.io (PKZIP in sola scrittura) con contenimento pareti `WalkGrid`, pad tattile mobile `44x44` px, nebbia di profondità per stanza, schede lore protette da XSS, contatore `Clues X/Y`, mappa SVG con nebbia di guerra (`M`), blocco puntatore FPS opzionale (`L`) + mirino `[E]`, preset di qualità `64k`/`262k`/`524k`, deep-link consentiti `#room=<id>`, Foley acustico per ambiente, zero web storage e fallback su ancore 2D.
- **Porte 3D, hotspot, Town Audit a punto fisso e bundle portatili:** Collega flag di scoperta (`setsFlag` / `requiresFlag` / `lockedMessage`), rileva staticamente stanze irraggiungibili o soft-lock tramite **Town Audit** e `bundle inspect`, applica i controlli di licenza SPDX `--commercial-only` / `--strip-nc` su bundle, Web Player e pacchetti motore, oppure trasmetti modelli di mondo open source (`Zing-0.5` / `Iris-5B`) e la modalità Play di `@ai-rpg-engine/sidecar`.

---

## Avvio rapido (`$0.00` Studio locale, creazione, lettore ed esportazione per i motori)

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a room from video or photos
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset fast-5k

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Superficie completa della CLI

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--dry-run] [--force-collapse] [--json]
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

### Crea, verifica e controlla dal codice sorgente

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Worker GPU open source opzionale (`ws://127.0.0.1:8090`)

Per GPU RTX 5090 / CUDA locali o tunnel SSH Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la **Sonda Worker** nella barra superiore (`GET /api/worker/probe`) all'interno di Studio per ispezionare le `worker.hello` funzionalità senza interrompere lo stato corrente della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati modificati rispetto a quelli non modificati:** memorizza i file JSON del mondo creati dall’utente, gli ancoraggi JPEG, i file `.spz` caricati (limite `96 MiB`) e i dati `.ply` trasmessi in streaming (limite `256 MiB` per il formato binario progressivo, limite `32 MiB` per il formato ASCII, limite `16 KiB` per la scansione dell’intestazione, mutex a esecuzione singola, limite `30 s` per il timeout dello stream), i file delle pose COLMAP (limite `16 MiB`), gli archivi `.cwbundle.tgz` (limite `256 MiB` per l’attacco gzip-bomb, protezione tar che consente solo file regolari, limite SHA-256 per la verifica), il Web Player statico e le esportazioni multi-motore (scrittura esclusiva in formato PKZIP, superficie zero per l’analisi ZIP), e i registri locali delle transazioni/sessioni, che devono essere memorizzati esclusivamente all’interno di `--data-dir` o in percorsi di esportazione espliciti. Raccoglie **zero dati di telemetria**.
- **Contenimento in sandbox in fase di esecuzione e isolamento del baker tramite CLI:** si limita strettamente a `127.0.0.1` a meno che non venga fornito `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`). `src/server/bake-runner.ts` viene importato esclusivamente da `src/server/cli.ts` (nessuna importazione transitiva da `studio-server.ts`), rifiuta i flag e i collegamenti simbolici iniziali `-`, applica le liste di controllo `realpathSync` + dei nomi dei file eseguibili consentiti, viene eseguito con `shell: false`, imposta `PYTHONNOUSERSITE=1` e rimuove tutti i token ambientali dagli ambienti figlio. Studio applica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), lo streaming di sola lettura in RAM con una lista di controllo enumerata su `/export/engine.zip`, la lista di controllo per i file ausiliari + il blocco `__proto__` + i limiti per i frame LSP, la protezione SHA-256 CSRF sicura in termini di tempo + CSP rigorosa (`z.config({ jitless: true })`) e i payload RLE limitati da Zod `WalkGrid`. Il server `play` serve `dist/player/` da una lista di controllo precaricata all’avvio e solo dagli ancoraggi del progetto dichiarati (`0`, avvisi CodeQL, `405` in caso di modifiche).
- **Traffico di rete in uscita e limiti di spesa:** le chiamate in uscita sono disabilitate per impostazione predefinita; l’attivazione opzionale `genie-4` per l’utilizzo di risorse cloud richiede `GEMINI_API_KEY` e limiti persistenti `SpendGuard`.

| Controllo della fiducia e della verifica | Stato v0.7.0 | Verifica |
|---|---|---|
| Punteggio OpenSSF e migliori pratiche | 8.2 / 10 · 191% | Punteggio B (Rilasci firmati 9, Fuzzing, Dipendenze bloccate, Vulnerabilità, SAST, Test CI, Packaging 10/10); Migliori pratiche #17933 con il 100% di superamento e il 91% di risultati positivi. |
| Analisi statica (CodeQL) | 0 avvisi aperti | Zero avvisi aperti per il server, il client, il lettore, l'ingestore di streaming, il gateway COLMAP, il baker CLI e gli esportatori per i motori. |
| Test automatizzati di unità, matematica e integrazione | Superati (195/195) | 37 suite Vitest che coprono l'ingestione .ply in streaming, captureEnvelope, integrità COLMAP, isolamento del baker CLI, WalkGrid, scrittori glTF 2.0, 4 motori di destinazione + glue runtime e controlli sandbox. |
| Fuzzing basato su proprietà | Superato (9 suite) | Suite di controllo diretto che coprono RLE WalkGrid, codec, trasformazioni, raggiungibilità, tar, zip, percorsi e RPC secondari. |
| V8, soglia di copertura del codice | >= 90% / 80% | Controllo rigoroso del processo di integrazione continua (CI) (92,6% delle istruzioni, 81,5% dei rami) sul codice condiviso, del server e dell'adattatore |
| Implementazione di CSP e WCAG 2.1 AA in browser reali | 0 violazioni (23 audit) | Test con Chromium in modalità headless e axe-core su Studio, importazione della posa COLMAP, WalkGrid, Atmosphere, finestra modale di esportazione del motore, sottodominio Player e demo live con 3 stanze |
| Riproducibilità delle build | REPRODUCIBLE_BUILD_OK | Verifica delle build multipiattaforma per client, player, server e output dei pacchetti npm |
| Dipendenze, analisi statica del codice (SAST) e attestazioni | 0 CVE + immutabilità | Audit npm della radice e del sito, ESLint + intestazioni SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore e GitHub versioni immutabili |
| Elementi OpenSSF Gold di più organizzazioni | Obiettivo aperto | Organizzazione con un singolo manutentore (fattore di rischio 1); percorso con più manutentori documentato in GOVERNANCE.md |

Verificare in modo indipendente ogni versione:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnalare le vulnerabilità in privato tramite [GitHub Avvisi di sicurezza](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consultare [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Demo 3DGS interattiva](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuale Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, Studio e modalità di riproduzione, rendering locale di una stanza Apache-2.0, guida all'esportazione multi-motore (Godot 4 · Unity 6 · UE5 · glTF), riferimento CLI/protocollo, architettura e matrice di sicurezza e affidabilità
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Guida al contributo](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Registro delle modifiche](CHANGELOG.md)**

---

## Licenza

MIT — vedere [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
