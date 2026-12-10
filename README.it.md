<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, align and connect rooms with walkable 3D doorway portals, publish a <code>19 KB</code> standalone Web Player for GitHub Pages or itch.io, and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
</p>

<p align="center">
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds"><img src="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17933"><img src="https://www.bestpractices.dev/projects/17933/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://www.npmjs.com/package/charter-worlds"><img src="https://img.shields.io/npm/v/charter-worlds" alt="npm version"></a>
  <a href="https://charter-worlds.github.io/charter-worlds/handbook/"><img src="https://img.shields.io/badge/docs-handbook-amber.svg" alt="Handbook"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

Importa qualsiasi scansione 3D Gaussian Splatting del mondo reale (`.spz` / `.ply`), regola e ridimensiona in modo non distruttivo a 60 FPS in un ambiente `$0.00` locale-first WCAG 2.1 AA (`127.0.0.1:4310`), posiziona portali 3D percorribili tra le stanze, pubblica un lettore Web autonomo senza React `19 KB` (localmente tramite `charter-worlds play`, sottodomini statici GitHub Pages, o con un clic su itch.io `.zip`), crea pacchetti di archivi di città SHA-256 verificati `.cwbundle.tgz`, oppure gestisci modelli di mondo aperti e dinamici e la modalità `@ai-rpg-engine/sidecar` Play.

---

## Funzionalità principali

- **Normalizzazione Universale di Scansioni 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`):** Preset di coordinate non distruttivi `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) e `z-up` (Blender / Nerfstudio) con cursori pitch/yaw/roll/scala/offset a 60 FPS in tempo reale, compensazione alfa Mip-Splatting `FLAG_ANTIALIASED` di Niantic SPZ, co-trasformazione rigida `ΔM` che mantiene le porte ancorate alla geometria e `[Auto-Center & Floor]` resistente ai floater.
- **Portali 3D Integrati e WebGL2 Multistanza a 60–120 FPS:** Web Worker modulare fuori dal thread principale (`splat-decode.worker.ts`) con decimazione dell'opacità unificata `O(N)` a `256` classi (`4.05M` gaussiane → `262,144` splat), cache LRU CPU da 3 stanze / `<= 36 MiB`, prefetch di 1 stanza adiacente, `entryPoses[fromRoomId]` direzionali e `portalAnchors[exitId]` per stanza proiettati tramite `PortalOverlayController` senza React con isteresi spaziale `PortalTriggerGuard` e transizioni fluide.
- **Web Player Autonomo senza React (`play`, `export player`, itch.io `.zip`):** Esporta qualsiasi città in una cartella web statica compressa da `19 KB` (`base: './'`) o in un archivio `.zip` per itch.io con `index.html` nella radice (PKZIP in sola scrittura senza dipendenze) con pannello di ingresso `[ Enter ]` che attiva il focus dell'iframe, controlli touch per vista/movimento, effetti sonori WebAudio e fallback con vignetta di ancora 2D per le stanze non renderizzate — oppure avvia subito qualsiasi `.cwbundle.tgz` o città locale con `charter-worlds play`.
- **Pacchetti Portatili `.cwbundle.tgz` e Provenienza Licenze SPDX:** Archivi POSIX `ustar` deterministici ispezionabili con `tar -tzf` o `charter-worlds bundle inspect`, verifica SHA-256 per singolo file, pannello **Town Audit** in Studio, badge trasparenti `NC — Non-Commercial` / `Commercial OK` e controllo `--commercial-only` / `--strip-nc` sia sui bundle sia sulle esportazioni del Web Player.
- **Modelli di Mondo Open-Source, Ancore Ibride a 4 Livelli e Modalità Gioco `@ai-rpg-engine/sidecar`:** Trasmetti in streaming `Zing-0.5` o `Iris-5B` (Apache-2.0) su loopback `ws://127.0.0.1:8090` (oppure prova con lo Stub Offline a `$0/s` e `genie-4` opzionale protetto da `SpendGuard`), fissa ancore JPEG 16:9 da `<= 44 KB`, importa `.wfproject.json` in modo non distruttivo e gioca sessioni RPG deterministiche `@ai-rpg-engine/sidecar` con pacchetti canonici `sha256:`.

---

## Avvio rapido (Studio e lettore `$0.00` locali)

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-worlds

# Play a town or .cwbundle.tgz in zero-chrome read-only Player Mode
charter-worlds play chapel-threshold --data-dir ./my-worlds
charter-worlds play ./chapel-threshold.cwbundle.tgz

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, SHA-256 digests, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### Interfaccia CLI completa

```text
Usage:
  charter-worlds [options]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

## Worker GPU open-source opzionale (`ws://127.0.0.1:8090`)

Per GPU RTX 5090 / CUDA locali o tunnel SSH di Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la **Worker Probe** nella barra superiore (`GET /api/worker/probe`) all'interno dello Studio per ispezionare le funzionalità `worker.hello` senza interrompere lo stato attivo della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati toccati vs. non toccati:** Memorizza il JSON del mondo creato dall'utente, gli ancoraggi JPEG, gli splat delle stanze caricati `.spz`/`.ply` (`96 MiB` / `10M` limite Gaussiano), gli archivi `.cwbundle.tgz` (`256 MiB` limite gzip-bomb, protezione tar solo per file regolari, verifica SHA-256), le esportazioni del lettore Web statico (PKZIP solo in scrittura, nessuna superficie di analisi ZIP) e i registri di spesa/sessione locali strettamente all'interno di `--data-dir` / destinazioni di esportazione esplicite. Raccoglie **zero dati di telemetria**.
- **Contenimento tramite sandbox di runtime:** Si lega strettamente a `127.0.0.1` a meno che non venga fornito `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`). Lo Studio utilizza `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), `buildSafeSubprocessEnv()` + `__proto__` bloccanti consentiti e limiti LSP `8 KiB`/`16 MiB`, e CSRF sicuro nel tempo SHA-256 + CSP rigoroso (`z.config({ jitless: true })`). Il server `play` serve `dist/player/` da una lista di elementi precaricati all'avvio `Map` e solo gli ancoraggi del progetto dichiarati (avvisi `0` CodeQL, `405` in caso di modifiche).
- **Uscita di rete e limiti di spesa:** Le chiamate in uscita sono disabilitate per impostazione predefinita; i burst cloud con consenso richiedono `genie-4` e limiti persistenti `GEMINI_API_KEY` `SpendGuard`.

| Controllo di fiducia e verifica | Stato `v0.4.0` | Verifica |
|---|---|---|
| **Punteggio e migliori pratiche OpenSSF** | **`8.1 / 10`** · **`189%`** | Punteggio di grado B (`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Superato / `89%` Argento / `74%` Oro |
| **Test di sandbox di runtime e perdite** | Superato (`118/118`) | Suite dirette `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (reali `tar` + Python `zipfile`) |
| **Property-based fuzzing** | Superato (`6` suite) | Suite dirette `fast-check` (`test/fuzz/*.fuzz.test.ts` + settimanali `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Gate CI rigoroso (`93.5%` istruzioni / `82.3%` rami) su `src/{shared,server,adapters}/**/*.ts` |
| **CSP e WCAG 2.1 AA reali** | `0` violazioni (`14` audit) | Chromium headless + `@axe-core/playwright` in Studio, portali 3D E lettore statico non in root `/demo-town/index.html` |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` su `dist/client`, `dist/player`, `dist/server` e `npm pack` |
| **Dipendenze, SAST e attestazioni** | `0` CVE + Sigstore | `npm audit` (root + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + flusso di rilascio immutabile atomico |
| **Elementi Gold multi-organizzazione OpenSSF** | Pietra miliare aperta | Organizzazione a manutentore singolo (`bus factor = 1`); percorso multi-manutentore divulgato apertamente in [GOVERNANCE.md](GOVERNANCE.md) |

Verifica qualsiasi versione in modo indipendente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnala le vulnerabilità in privato tramite [Avvisi di sicurezza GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulta [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, Studio e modalità di riproduzione, riferimento CLI/protocollo, architettura e matrice di sicurezza e fiducia
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Guida al contributo](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## Licenza

MIT — consulta [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
