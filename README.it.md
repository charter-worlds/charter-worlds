<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, place walkable 3D doorways &amp; inspectable hotspots with soft-lock auditing, publish a <code>23.8 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

Importa qualsiasi scansione 3D Gaussian Splatting del mondo reale (`.spz` / `.ply`), regola e ridimensiona in modo non distruttivo a 60 FPS in un ambiente `$0.00` locale, basato su WCAG 2.1 AA (`127.0.0.1:4310`), collega le stanze con portali 3D percorribili e ispeziona i punti di interesse/segnalini 3D verificati da un controllo monotono **Town Audit**, pubblica un lettore Web autonomo senza React `23.8 kB` compresso con gzip (con mappa della città SVG, attivazione opzionale del blocco del puntatore a 60 FPS, impostazioni di qualità, `#room=` collegamenti diretti e effetti sonori ambientali), oppure prova la **[Demo interattiva dal vivo con 3 stanze](https://charter-worlds.github.io/charter-worlds/demo/)** direttamente nel tuo browser.

---

## Funzionalità principali

- **Normalizzazione universale della scansione 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`):** Impostazioni predefinite non distruttive per `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) e `z-up` (Blender / Nerfstudio), con controlli in tempo reale a 60 FPS per inclinazione/rotazione/inclinazione/scala/offset, compensazione alfa Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting, trasformazione rigida `ΔM` che mantiene le porte posizionate ancorate alla geometria e resistenza agli elementi fluttuanti `[Auto-Center & Floor]`.
- **Portali 3D, punti interattivi e controllo statico dell’ambiente:** posiziona per ogni stanza i codici `portalAnchors[exitId]` e `hotspotAnchors[interactableId]` su 60–120 fotogrammi al secondo WebGL2 (`PortalOverlayController` + `PortalTriggerGuard` isteresi con zona di inattività `1.20 m` per le porte chiuse e risoluzione dei conflitti del mirino), collega indicatori booleani leggeri per la rilevazione (`setsFlag` / `requiresFlag` / `lockedMessage`) e individua staticamente le stanze inaccessibili, i produttori di indicatori mancanti o i cicli di blocco tramite un controllo congiunto e monotono (`src/shared/town-audit.ts`, Studio **Town Audit** e `bundle inspect`).
- **Player web autonomo `23.8 kB` Zero-React coinvolgente (`init --demo`, `play`, `export player`):** Esporta qualsiasi città in una cartella statica compressa `23.8 kB` (`base: './'`) o nella directory principale di `index.html` itch.io `.zip` (scrittura consentita in formato PKZIP) con schede informative `textContent` sicure contro gli attacchi XSS, contatore di elementi scoperti `Clues X/Y`, mappa SVG della città con effetto nebbia (`M`), opzione `[FPS Look (L)]` per attivare il blocco del puntatore e il mirino centrale `[E]`, preimpostazioni di qualità `64k`/`262k`/`524k`, link approfonditi consentiti `#room=<id>`, profili acustici ambientali per le stanze, dati memorizzati in RAM `[Reset]` (nessun utilizzo dello spazio di archiviazione web) e fallback di ancoraggio 2D, oppure crea immediatamente lo scheletro della demo MIT con 3 stanze utilizzando `charter-worlds init ./my-world --demo`.
- **Pacchetti `.cwbundle.tgz` Town portatili e tracciabilità della licenza SPDX:** archivi POSIX `ustar` deterministici, ispezionabili con `tar -tzf` o `charter-worlds bundle inspect`, verifica file per file SHA-256, strumento Studio **Town Audit**, badge onesti `NC — Non-Commercial` / `Commercial OK` e applicazione `--commercial-only` / `--strip-nc` sia per i pacchetti che per le esportazioni di Web Player.
- **Modelli open source, ancoraggi ibridi a 4 livelli e modalità di riproduzione `@ai-rpg-engine/sidecar`:** trasmetti in streaming Apache-2.0 `Zing-0.5` o `Iris-5B` tramite loopback `ws://127.0.0.1:8090` (oppure prova con `$0/s` Offline Stub e attiva `SpendGuard` con un limite di `genie-4`), fissa `<= 44 KB` gli ancoraggi JPEG in formato 16:9, importa `.wfproject.json` in modo non distruttivo e riproduci sessioni di gioco di ruolo (RPG) deterministiche `@ai-rpg-engine/sidecar` con pacchetti di contenuti standard `sha256:`.

---

## Avvio rapido (Studio e lettore `$0.00` locali)

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, zero external downloads)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, reachability audit, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### Interfaccia CLI completa

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

Per GPU RTX 5090 / CUDA locali o tunnel SSH di Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la **sonda Worker** nella barra superiore (`GET /api/worker/probe`) all'interno dello Studio per ispezionare le `worker.hello` funzionalità senza interrompere lo stato attuale della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati toccati rispetto a dati non toccati:** Memorizza il JSON del mondo creato dall'utente, gli ancoraggi JPEG, gli splat delle stanze caricati `.spz`/`.ply` (`96 MiB` / `10M` cap Gaussiano), gli archivi `.cwbundle.tgz` (limite `256 MiB` per gzip-bomb, protezione per file regolari, verifica SHA-256), le esportazioni statiche del lettore Web (scrittura solo PKZIP, nessuna superficie di analisi ZIP) e i registri di spesa/sessione locali strettamente all'interno di `--data-dir` / destinazioni di esportazione esplicite. Raccoglie **zero dati di telemetria**.
- **Contenimento tramite sandbox di runtime:** Si limita strettamente a `127.0.0.1` a meno che non venga fornito `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`). Studio utilizza `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), `buildSafeSubprocessEnv()` + `__proto__` bloccati e `8 KiB`/`16 MiB` limiti LSP e CSRF sicuro nel tempo SHA-256 e CSP rigoroso (`z.config({ jitless: true })`). Il server `play` serve `dist/player/` da un elenco di elementi consentiti caricato all'avvio `Map` e solo gli ancoraggi del progetto dichiarati (`0` CodeQL avvisi, `405` in caso di modifiche).
- **Uscita di rete e limiti di spesa:** Le chiamate in uscita sono disabilitate per impostazione predefinita; le attivazioni opzionali `genie-4` per il cloud richiedono `GEMINI_API_KEY` e limiti persistenti `SpendGuard`.

| Controllo di fiducia e verifica | `v0.5.0` Stato | Verifica |
|---|---|---|
| **OpenSSF Punteggio e migliori pratiche** | **`8.2 / 10`** · **`191%`** | Punteggio di grado B (`Signed-Releases: 9`, `Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Superato / **`91%` Argento** |
| **Static analysis (CodeQL)** | **`0` avvisi aperti** | `js/polynomial-redos` (`slugifyId`) e `js/stack-trace-exposure` (`studio-server.ts`) risolti; `init` strettamente solo CLI |
| **Test di sandbox di runtime e raggiungibilità** | Superato (`143/143`) | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | Superato (`7` suite) | Suite dirette `fast-check` (`test/fuzz/*.fuzz.test.ts`, `parseSafeRoomHash` fuzzing + `fuzz.yml` settimanali) |
| **V8 code coverage gate** | `>= 90% / 80%` | Gate CI rigoroso (`94.3%` istruzioni / `83.7%` rami) su `src/{shared,server,adapters}/**/*.ts` |
| **CSP e WCAG 2.1 AA reali** | `0` violazioni (`18` audit) | Chromium in modalità headless + `@axe-core/playwright`, utilizzabile in Studio, con portali 3D, Player con sottodominio e una completa esplorazione interattiva di 3 stanze `/charter-worlds/demo/`. |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` su `dist/client`, `dist/player`, `dist/server` e `npm pack` |
| **Dipendenze, SAST e attestazioni** | `0` CVE + immutabile | `npm audit` (root + `site/`), ESLint + SPDX, Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub rilasci immutabili |
| **Elementi Gold multi-organizzazione OpenSSF** | Pietra miliare aperta | Organizzazione con un solo manutentore (`bus factor = 1`); percorso multi-manutentore divulgato apertamente in [GOVERNANCE.md](GOVERNANCE.md) |

Verifica qualsiasi versione in modo indipendente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnala le vulnerabilità in privato tramite [GitHub Avvisi di sicurezza](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulta [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Demo 3DGS interattiva dal vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, modalità Studio e riproduzione, riferimento CLI/protocollo, architettura e matrice di sicurezza e fiducia
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Guida al contributo](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## Licenza

MIT — consulta [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
