<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — multi-room 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>), portable license-verified <code>.cwbundle.tgz</code> town bundles, open-source world models first, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

Progetta ambienti, strade, distretti, personaggi e regole causali interconnessi in uno studio `$0.00` locale-first WCAG 2.1 AA (`127.0.0.1:4310`), assegna `<= 44 KB` ancoraggi visivi JPEG 16:9 per la permanenza della visualizzazione, crea spazi 3D Gaussian Splat multi-ambiente con rendering `.spz`/`.ply` a `60–120 FPS` fuori dal thread principale, impacchetta archivi della città con licenza verificata `.cwbundle.tgz`, trasmetti modelli di mondo a peso aperto tramite uno stage binario unificato WebSocket ed esporta pacchetti di contenuti canonici `sha256:` per `@ai-rpg-engine/sidecar`.

---

## Funzionalità principali

- **Visualizzatore 3DGS multi-ambiente (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Browser e codec Node senza dipendenze (`charter-worlds/splat-codec`) per la decodifica di `.ply` (`binary_little_endian` / `ascii`) e Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) con un istogramma di opacità `O(N)` `256`-bin unificato (`4.05M` Gaussiane → `262,144` splat). Esegue la decodifica all'interno di un modulo Web Worker (`splat-decode.worker.ts`) con array tipizzati trasferibili, una cache LRU a 3 ambienti / `<= 36 MiB` CPU, `requestIdleCallback` precaricamento di 1 vicino, ripristino esplicito WebGL2 `disposeGpuResources()` + in caso di perdita di contesto e continuità direzionale `entryPoses[fromRoomId]` + `[Capture Entry Pose]` della soglia.
- **Pacchetti città portatili `.cwbundle.tgz` e provenienza della licenza SPDX:** Archivi POSIX deterministici `ustar` + `node:zlib` (`src/server/tar-bundle.ts`) ispezionabili con strumenti standard `tar -tzf`, contenenti digest per file SHA-256 e provenienza degli asset SPDX (`CC-BY-NC-SA-4.0` rispetto a `Apache-2.0`/`MIT`) con badge UI onesti (`NC — Non-Commercial` / `Commercial OK`) e applicazione `--commercial-only` / `--strip-nc`.
- **Modelli di mondo open-source (`$0/s`):** Trasmetti modelli open-weight Apache-2.0 (`seedleap/zing-0.5` a `832×480` con controllo del testo a metà flusso, o `acvlab/ABot-World-0-5-5B-Iris` a `1280×704`) tramite loopback WebSocket (`ws://127.0.0.1:8090`), oppure esegui una simulazione offline con il **Stub offline** integrato (`$0.00/s`).
- **Ancore visive ibride a 4 livelli (`<= 44 KB`):** Risolvi le immagini di ingresso dell'ambiente in modo deterministico (`variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical`) utilizzando la compressione lato server `sharp` all'interno dell'inviluppo di `44,000` byte.
- **Stage binario WS unificato (`/api/stage`) e modalità di riproduzione `@ai-rpg-engine/sidecar`:** Un unico protocollo (`0x01` frame JPEG, `0x02` audio PCM opzionale a 48 kHz Int16, piano di controllo JSON) condiviso tra **Stub offline**, **Worker open-source** e **Genie 4 Cloud** (`opt-in`, `SpendGuard` protetto), abbinato a pacchetti canonici `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` e transizioni LSP stdio byte-per-byte JSON-RPC.
- **Valutazione e importazione Track B RTX 5090 / Colab (`bench/colab/`) e `world-forge`:** Valutatore CV a 5 livelli (`metrics_cv.py`), SM120 FP8 quantizzazione FFN + decodifica VAE a riquadri/chunk `Wan2.2` (`zing_optim.py`), caricatore a basso consumo di RAM `Iris-5B`, benchmark locale FlashWorld `.spz` (`gpu_flashworld.py`), protezione soft-abort di 2 secondi `vitals_monitor.py` e importazione non distruttiva `.wfproject.json`.

---

## Avvio rapido (studio `$0.00` locale)

### Esegui tramite `npx` o CLI globale

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

Oppure installa globalmente:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Apri **`http://127.0.0.1:4310`** per creare `Chapel Threshold` (`chiaroscuro-oil-impasto`) e `Harbor Crossing` (`storybook-gouache`), esplora spazi 3DGS multi-ambiente con rendering, esporta `.cwbundle.tgz` archivi ed entra in modalità di riproduzione.

### Comandi CLI e pacchetti

```text
Usage:
  charter-worlds [options]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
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

Per GPU RTX 5090 / CUDA locali o tunnel SSH Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la funzione **Worker Probe** (`GET /api/worker/probe`) nella barra superiore di Studio per esaminare le capacità di `worker.hello` senza interrompere lo stato attuale della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati toccati rispetto a dati non toccati:** Memorizza il JSON del mondo creato dall'utente, gli ancoraggi JPEG, gli splat dell'ambiente caricati `.spz`/`.ply` (`96 MiB` / `10M` cap Gaussiano), `.cwbundle.tgz` pacchetti (`256 MiB` cap gzip-bomb, guardia sul tipo di file tar solo-file, verifica SHA-256) e registri di spesa/sessione locali strettamente all'interno di `--data-dir`. Raccoglie **zero dati di telemetria**.
- **Contenimento sandbox in fase di esecuzione:** Si lega strettamente a `127.0.0.1:4310` a meno che non venga passato `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`), indirizza l'accesso al disco tramite `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), isola `@ai-rpg-engine/sidecar` tramite `buildSafeSubprocessEnv()` allowlist + `__proto__` blocco delle patch + `8 KiB`/`16 MiB` cap LSP e applica CSRF, loopback `Origin` e CSP rigorosi (`z.config({ jitless: true })`, `0` violazioni CSP di Chromium) in modo sicuro dal punto di vista dei tempi SHA-256 `X-Charter-Token`.
- **Limiti di uscita di rete e di spesa:** Le chiamate in uscita sono disabilitate per impostazione predefinita; le burst cloud facoltative richiedono `genie-4` e limiti persistenti `GEMINI_API_KEY` `SpendGuard`.

| Controllo di fiducia e verifica | Stato `v0.3.0` | Verifica |
|---|---|---|
| **Test sandbox in fase di esecuzione e di perdita di dati** | Superato | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | Superato | Suite `fast-check` dirette (`test/fuzz/*.fuzz.test.ts` + settimanali `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Cap rigido `vitest.config.ts` su `src/{shared,server,adapters}/**/*.ts` |
| **CSP reale del browser e WCAG 2.1 AA** | Violazioni `0` | Chromium headless + `@axe-core/playwright` (`e2e-browser-smoke` in `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (2 directory temporanee da `git archive HEAD`) |
| **Dependencies, SAST & SBOM** | CVE `0` + Sigstore | `npm audit` (root + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| Elementi Gold multi-organizzazione OpenSSF | Pietra miliare aperta | Organizzazione di manutenzione singola (`bus factor = 1`); percorso multi-manutentore divulgato apertamente in [GOVERNANCE.md](GOVERNANCE.md) |

Verifica in modo indipendente qualsiasi versione:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnala le vulnerabilità in privato tramite [Avvisi di sicurezza GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulta [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, studio e modalità di riproduzione, riferimento CLI/protocollo, architettura e matrice di sicurezza e fiducia
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Guida al contributo](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Changelog](CHANGELOG.md)**

---

## Licenza

MIT — consulta [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
