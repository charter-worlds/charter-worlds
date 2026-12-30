<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Studio per mondi viventi e 3DGS esplorabili — crea ambienti Apache-2.0 sicuri per uso commerciale in locale o su Colab, popola le scene con sagome 3D ancorate al pavimento, oggetti multi-stato, combattimenti tattici, dialoghi pacifici, equipaggiamento a 5 slot, memoria dei PNG, missioni, salvataggi sandbox a 4 livelli e voci pre-elaborate offline a <code>-18 LUFS</code>, pubblica un player Web autonomo HiDPI da <code>26.39 KiB</code> (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Gioca alla demo viva di The Chapel Threshold →</a>) ed esporta pacchetti congelati <code>cw_schema_version: "1.0"</code> per Godot 4, Unity 6, Unreal Engine 5 e glTF / Blender 5.3.</strong>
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

È possibile creare localmente ambienti 3D Gaussian Splatting conformi agli standard commerciali e basati su Apache 2.0 a partire da video o foto acquisite con dispositivi portatili (`facebook/map-anything-apache` + opzionale BSD-3 `pycolmap` ottimizzazione globale del bundle + `Brush v0.3.0`, per una singola stanza o `--batch`) oppure su Google Colab (`bake --colab`), oppure è possibile importare qualsiasi scansione `.spz` / `.ply` del mondo reale fino a `256 MiB` con una compressione automatica `14x` SH0 `.spz` v3 in streaming. È possibile livellare e classificare gli ambienti a 60 FPS in un ambiente `$0.00` locale che implementa in primo luogo gli standard WCAG 2.1 AA (`127.0.0.1:4310` con `Ctrl+K` salto rapido, annullamento/ripetizione in `25` passaggi e anteprime in tempo reale di una piattaforma girevole a 8 direzioni), creare o importare tramite CLI (`import-sprite`) modelli 3D di personaggi e oggetti `prop-strip` con più stati (`<= 128 KiB` con bordi dilatati in formato RGBA WebP), implementare incontri a turni, dialoghi pacifici, configurazioni di equipaggiamento con 5 slot, disposizione/memoria dei PNG, oggetti, scambio con i mercanti, missioni a più fasi e `-18 LUFS` tracce vocali di Kokoro pre-elaborate offline (`bake-voices`) con un controllo di raggiungibilità in 5 passaggi (`charter-worlds audit`), pubblicare un player Web autonomo, leggero e senza React HiDPI `26.39 KiB` (con salvataggi in 4 livelli, mappa della città per il viaggio rapido tra le stanze visitate, controlli standard per gamepad, `?` overlay di aiuto, WebAudio effetti ambientali e suoni RPG, sottotitoli WCAG 2.1 AA e modelli 3D e frammenti RPG `5.49 KiB` caricati in modo differito e `123.20 KiB` puramente per il browser), oppure esportare pacchetti additivi e pre-elaborati `cw_schema_version: "1.0"` con trigger per **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`, verificato in Blender 5.3.0 nativo)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Prova la dimostrazione interattiva duale a 360° Apache-2.0/MIT **[The Chapel Threshold Living Showcase](https://charter-worlds.github.io/charter-worlds/demo/)** in WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA immutabile `f2b1fdbc`), crea una dimostrazione RPG offline con `npx charter-worlds init ./my-world --demo --living`, crea una città iniziale curata con più generi con `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town` oppure crea una semplice dimostrazione senza elementi RPG con `npx charter-worlds init ./my-world --demo`.*

---

## Funzionalità principali

- **Piante delle stanze:** prima di finalizzare il progetto, esegui dei test per verificare la presenza di eventuali collisioni, la corretta posizione dei punti di ispezione e il funzionamento dei meccanismi di apertura delle porte. [Prova una pianta di una stanza](site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking) con `charter-worlds export engine ./my-world --target godot --blockout ./plan.json --out ./pack`.

- **Mondi Vivi (`v1.2.0`) — Incontri, combattimento a turni, cognizione dei PNG, equipaggiamento a 5 slot e vetrina *The Chapel Threshold*:** Crea incontri di combattimento a turni, trattative pacifiche `pacify-hostile`, cognizione dei PNG sicura per fazione e memoria limitata dei testimoni (`attitudeDelta`, `minAttitude`), dotazioni di equipaggiamento a 5 slot (bonus alle prove abilità tramite `effectiveStat()`), recupero con riavvolgimento dopo la sconfitta, consumabili, baratto con mercanti `barter-swap`, missioni multifase, sagome 3D girevoli a 1/4/8 direzioni e oggetti 3D `prop-strip` da 1–8 fotogrammi (`import-sprite`), oltre a voci Kokoro pre-elaborate offline a `-18 LUFS` (`bake-voices` tramite il peer opzionale `@mcptoolshop/voice-soundboard-core`). `CharterRpgSession` puro per browser (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`) viene caricato in modo differito (`123.20 KiB` gz9, `0 B` nelle esplorazioni pure) con HUD degli incontri WCAG 2.1 AA + registro di combattimento, dotazione `Bag (I)`, `Quests (J)`, `Prop Choice`, `Dialogue`, `Saves`, indicatore di disposizione, stinger/attenuazione WebAudio e salvataggi sandbox a 4 livelli (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> codici `CW1.`, zero accessi allo storage nei mondi esplorativi o `ephemeral`).
- **Baking locale e su Colab di stanze e città Apache-2.0 (`--max-splats`, BA `pycolmap`, `--batch` e `--colab`):** Esegui esclusivamente da CLI `charter-worlds doctor --bake [--colab]`, `charter-worlds inspect colmap <dir>` e `charter-worlds bake` (singola stanza o `--batch <room=dir>`) in locale o tramite `@mcptoolshop/colab-compute` (sharding `T4` / `2x T4`) con `facebook/map-anything-apache`, bundle adjustment globale BSD-3 opzionale tramite `pycolmap` (`1.74–2.56 cm` ATE a 360°), filtro `OPPOSITE_VIEW_COLLAPSE` e limitazione degli splat in 3 fasi (`Brush v0.3.0`).
- **Compattazione `.ply` in streaming fino a 256 MiB e `WalkGrid` consapevole dell'acquisizione:** L'acquisizione progressiva a blocchi rimuove al volo `f_rest_*` producendo `.spz` v3 RUB canonico (`~14x` più compatto). Importa pose COLMAP `images.{bin,txt}` o `capture.json` per derivare i limiti `captureEnvelope`, collisione `WalkGrid` a ventaglio del frustum nell'emisfero frontale con disco di sicurezza di `0.55 m` allo spawn, blocco morbido del cono d'imbardata in Studio e `room.collision.glb` glTF 2.0 binario congelato con `cw_schema_version: "1.0"` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`, `CW_Occupant_*`).
- **Web Player autonomo HiDPI da `26.39 KiB` e vetrina viva duale a 360°:** Il player WebGL2 HiDPI basato su `ResizeObserver` (core `27,026 B` gz9 `<= 27.5 KiB`; chunk differiti `foley-synth`, `town-map`, `player-help`, `gamepad-input`, `standee-pass` e `rpg-engine`; `preserveDrawingBuffer: false`) esporta su GitHub Pages o in un `.zip` per itch.io (PKZIP di sola scrittura) con contenimento `WalkGrid` per pareti e PNG/oggetti solidi, compatibilità con iframe sandbox opachi, touch pad mobile `44x44` px, supporto Gamepad standard, overlay di guida ai comandi `?`, nebbia di profondità ambientale, cassetti Lore e RPG protetti da XSS, contatore `Clues X/Y`, mappa cittadina SVG con nebbia di guerra (`M`) e viaggio rapido verso le stanze visitate, blocco opzionale del puntatore FPS (`L`), preset di qualità, deep-link `#room=<id>` consentiti, Foley acustico ambientale con attenuazione vocale WebAudio e stinger RPG, zero storage web nei mondi esplorativi/`ephemeral`, e fallback su ancoraggio 2D.
- **Pacchetti multi-engine congelati `cw_schema_version: "1.0"` (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Esegui `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` per generare splat SH0 normalizzati (`.spz` v3, `.ply` COLMAP o `.splat.glb` `KHR_gaussian_splatting` ratificato e verificato nativamente in **Blender 5.3.0**), `room.collision.glb` co-registrato (`CW_Occupant_*` con extra additivi di combattimento/fazione, `CW_Hotspot_*` multistato con `propMachine` e `prop-strip`, `cw_schema_version: "1.0"`), `world.cw.json` (`propStates[]`, `questsSummary[]`, `equipmentSummary` e `voiceStems[]` additivi), `sprites/*` e `voices/*` dichiarati, `rpg/content-pack.json` opzionale e trigger runtime senza dipendenze da plugin (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e `import_charter_world.py` per UE5).
- **Audit polinomiale a 5 passaggi (`charter-worlds audit`), gate SPDX e supply chain verificabile:** Verifica staticamente la raggiungibilità di stanze, flag, reticoli di oggetti, missioni, pozzi Tarjan-SCC degli oggetti, RNG, combattimento e blocchi WalkGrid-NPC in Studio, `charter-worlds audit` e `bundle inspect`; applica i gate di licenza SPDX `--commercial-only` / `--strip-nc` su bundle, Web Player, sprite, voci e pacchetti motore, supportato da `13` dipendenze runtime rigorosamente permissive (`0` React, peer opzionali `@google/genai` e `@mcptoolshop/voice-soundboard-core`), una SBOM CycloneDX offline da `48` componenti bloccata sul lockfile (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), controlli di confine `@dogfood-lab/atlas@1.29.0` e `dependency-review.yml` bloccato tramite SHA.

---

## Avvio rapido (`$0.00` Studio locale, creazione, player ed esportazione per engine)

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: import 1/4/8-direction turnaround standees or prop-strip sheets from CLI
charter-worlds import-sprite ./my-world --room chapel-nave --occupant oathbound-sentinel --frames-dir ./sentinel-8dir --license MIT

# Optional: check local Apache-2.0 baking toolchain (or Google Colab T4 / 2x T4 sharded baking)
charter-worlds doctor --bake
charter-worlds doctor --bake --colab --json
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000
charter-worlds bake --batch cloister-courtyard=./courtyard-frames --batch chapel-nave=./nave-frames --data-dir ./my-world --colab --colab-gpu T4 --colab-cap 5.0 --dry-run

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
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>] [--name <title>] [--force] [--pretty] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>] (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>) | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>] [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake --batch <room=dir> [--batch <room=dir>...] [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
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
  --json                   Emit machine-readable JSON output
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Crea, verifica e controlla da sorgente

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

Utilizza la funzione **Worker Probe** (`GET /api/worker/probe`) nella barra superiore di Studio per esaminare le funzionalità di `worker.hello` senza interrompere lo stato attuale della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati modificati rispetto a quelli non modificati:** Memorizza il JSON del mondo creato dall'utente, gli ancoraggi JPEG, i file `.spz` caricati (limite di `96 MiB`) e i dati `.ply` trasmessi in streaming (limite binario progressivo-slab di `256 MiB`, limite ASCII di `32 MiB`, limite di scansione dell'intestazione di `16 KiB`, mutex a esecuzione singola, timeout dello stream di `30 s`), i file delle pose COLMAP (limite di `16 MiB`), gli archivi `.cwbundle.tgz` (limite gzip-bomb di `256 MiB`, protezione tar che consente solo file regolari, verifica di SHA-256), il Web Player statico e le esportazioni multi-engine (scrittura di PKZIP, superficie di analisi ZIP pari a zero) e i registri locali delle spese/sessioni, strettamente all'interno di `--data-dir` o in percorsi di esportazione espliciti. Raccoglie **zero dati di telemetria**.
- **Contenimento in sandbox in fase di esecuzione e isolamento del baker tramite CLI:** Si limita strettamente a `127.0.0.1` a meno che non venga fornito `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`). `bake-runner.ts`, `colab-bake.ts`, `sprite-importer.ts` e `voice-baker.ts` vengono importati esclusivamente da `src/server/cli.ts` (nessuna importazione transitiva da `studio-server.ts`), vengono rifiutate le flag iniziali `-` e i collegamenti simbolici, vengono applicate le liste di elementi consentiti per `realpathSync` e i nomi di file eseguibili, l'esecuzione avviene con `shell: false`, viene impostato `PYTHONNOUSERSITE=1` e tutti i token ambientali vengono rimossi dagli ambienti figlio. Studio applica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), lo streaming di RAM in sola lettura con elenco di elementi consentiti per enum su `/export/engine.zip`, `GET /api/health` senza segreti, l'ambiente secondario con elenco di elementi consentiti + `__proto__` di blocco + limiti del frame LSP, CSRF sicuro in termini di tempo SHA-256 + CSP rigoroso (`z.config({ jitless: true })`) e payload RLE con limiti Zod `WalkGrid`. Il server `play` serve `dist/player/` da una lista di elementi consentiti precaricata all'avvio e solo dagli ancoraggi del progetto dichiarati (`0` CodeQL avvisi, `405` in caso di modifiche).
- **Traffico di rete in uscita, igiene della catena di fornitura e limiti di spesa:** Le chiamate in uscita sono disabilitate per impostazione predefinita; l'attivazione di `genie-4` richiede `GEMINI_API_KEY`, l'opzionale `@google/genai` e i limiti persistenti `SpendGuard`. La rotazione delle credenziali (`OSPS-BR-07.02`) e la governance SCA/delle licenze (`OSPS-VM-05`) sono documentate in [SECURITY.md](SECURITY.md) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Controllo di fiducia e verifica | v1.2.0 Stato | Verifica |
|---|---|---|
| OpenSSF Best practice e baseline OSPS | #17933: Superato al 100% · Argento 98% | Baseline OSPS L1 100% e L2 100%; scorecard con dipendenze fisse, fuzzing, vulnerabilità, SAST, test CI, pacchettizzazione e rilasci consecutivi immutabili |
| Analisi statica e mappa dei limiti | 0 CodeQL avvisi · 14 parti di Atlas | Zero avvisi aperti CodeQL su server, client, player, codec, runtime RPG, baker ed esportatori; controllo @dogfood-lab/atlas 1.29.0 (0 non assegnati) |
| Test automatizzati unitari, matematici e in fase di esecuzione | Superato (590/590 + 30 py) | 86 suite Vitest (zero jsdom) + 30 test di benchmark Python CPU che coprono le route di Living Showcase, combattimento/cognizione/equipaggiamento/memoria, elementi di confronto v0.9.0–v0.12.0, CLI/protocollo di audit/importazione sprite, esportazioni dello schema congelato 1.0 e controlli del sandbox |
| Fuzzing basato su proprietà e test di carico | Superato (18 suite + 7 giorni di test di carico) | Suite di fast-check dirette + daily soak.yml (parser avversario con 1.000 payload DoS e test di carico della perdita di memoria con 500 sessioni < 32 MiB) su Living Worlds, codec, WalkGrid RLE, raggiungibilità, tar, zip, percorsi e RPC secondari |
| Gate unificato di copertura del codice V8 | >= 90% / 80% | Gate CI rigido (89,61% istruzioni, 80,65% rami, 88,75% funzioni, 90,91% righe) su moduli condivisi, server, adattatori e runtime del browser/player |
| 3 browser WebGL2 e CI WCAG 2.1 AA | 0 violazioni (87 audit) | Playwright WebGL2 + axe-core su Chromium, Firefox e WebKit (ubuntu-24.04 + soak macos-15); 4 runtime stateHash + iframe sandbox opaco CW1. reload; 26,39 KiB core player gz9; importazione nativa di Blender 5.3.0 verificata |
| Runtime permissivo e SBOM offline CycloneDX | 13 dipendenze permissive · 48 nodi SBOM | Runtime puramente MIT/Apache-2.0 (0 React, 0 @google/genai, 0 voice-soundboard-core); script/generate-prod-sbom.mjs, THIRD_PARTY_NOTICES.md, SHA-pinned dependency-review.yml con dipendenze fissate nel file lock |
| Build riproducibile e attestazioni | REPRODUCIBLE_BUILD_OK | Parità di build multipiattaforma su client, player, server e npm pack; Node 24 OIDC, provenienza Sigstore, SHA256SUMS e GitHub Rilasci immutabili |
| Elementi Gold OpenSSF multi-organizzazione | Obiettivo aperto | Organizzazione con un singolo manutentore (fattore di rischio 1); percorso multi-manutentore documentato in GOVERNANCE.md |

Verifica di qualsiasi versione in modo indipendente:

```bash
npm audit signatures
gh attestation verify charter-worlds-1.2.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnala le vulnerabilità in privato tramite [Avvisi di sicurezza GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulta [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Demo 3DGS Live Dual-360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, modalità Studio e Play, creazione di stanze locali Apache-2.0, guida all'esportazione multi-engine (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), riferimento CLI/protocollo, architettura e matrice di sicurezza e fiducia
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Avvisi di terze parti](THIRD_PARTY_NOTICES.md)** · **[Guida al contributo](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Registro delle modifiche](CHANGELOG.md)**

---

## Licenza

MIT — consulta [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
