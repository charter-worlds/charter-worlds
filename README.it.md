<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, with a swappable cloud option and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português</a>
</p>

Progetta ambienti, strade, distretti, personaggi e regole causali interconnessi in uno studio `$0.00` che privilegia l'esecuzione in locale (`127.0.0.1:4310`), associa `<= 44 KB` ancoraggi visivi JPEG 16:9 per garantire la persistenza durante le sessioni di gioco, gestisci gli spazi di gioco in tempo reale su un palco binario unificato WebSocket ed esporta pacchetti di contenuti canonici `sha256:` per `@ai-rpg-engine/sidecar`.

---

## Funzionalità principali

- **Modelli di mondo open-source in primo piano (`$0/s`):** Trasmetti modelli open-weight Apache-2.0 (`seedleap/zing-0.5` a `832×480` con controllo del testo a metà flusso, oppure `acvlab/ABot-World-0-5-5B-Iris` a `1280×704`) tramite loopback WebSocket (`ws://127.0.0.1:8090`), oppure esegui prove offline con il **Modulo di simulazione offline** integrato (`$0.00/s`).
- **Ancoraggi visivi ibridi a 4 livelli (`<= 44 KB`):** Risolvi le immagini di ingresso delle stanze in modo deterministico (`variant-directional` > `variant-state` > `entry-directional` > `$0` senza "ghosting" `architectural` > `canonical`) utilizzando la compressione lato server `sharp` all'interno dell'involucro di `44,000` byte.
- **Palco binario unificato (`/api/stage`):** Un unico protocollo di comunicazione (`0x01` frame JPEG, `0x02` audio PCM opzionale a 48 kHz Int16, piano di controllo JSON) condiviso tra il **Modulo di simulazione offline**, il **Worker open-source** e il **Genie 4 Cloud** (`opt-in`, `SpendGuard` protetti).
- **Fase 2, modalità di gioco in tempo reale (`@ai-rpg-engine/sidecar`):** Esporta `@ai-rpg-engine/content-schema` `4.5.0` pacchetti con manifesti canonici `sha256:`, esegue LSP (linguaggio di scripting) con corrispondenza esatta a livello di byte `Content-Length` stdio JSON-RPC (`submitAction` schema rigoroso a 5 chiavi), filtra i verbi interni `*-tick` e traduce le azioni di gioco in impulsi di scena con tempi di ricarica (`2.0 s`).
- **Valutazione Track B RTX 5090 / Colab (`bench/colab/`):** Valutatore CV a 5 livelli (`metrics_cv.py`), SM120 FP8 quantizzazione FFN + decodifica VAE a riquadri/blocchi `Wan2.2` (`zing_optim.py`, VRAM massima `21.2–23.3 GiB`), caricatore a più fasi a basso consumo di RAM `Iris-5B` e protezione soft-abort di 2 secondi `vitals_monitor.py`.
- **Importazione non distruttiva (`world-forge`):** Importazione idempotente `.wfproject.json` che preserva gli ancoraggi fissati e le istruzioni personalizzate per le stanze tramite `sourceHash` + `lockOverride`.

---

## Guida rapida (studio `$0.00` locale)

### Esegui tramite `npx` o CLI globale

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

Oppure installa a livello globale:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Apri **`http://127.0.0.1:4310`** per creare `Chapel Threshold` (`chiaroscuro-oil-impasto`) e `Harbor Crossing` (`storybook-gouache`), ispeziona le stanze e accedi alla modalità di gioco.

### Opzioni della CLI

```text
charter-worlds [options]

  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Compila e verifica dal codice sorgente

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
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

Utilizza la **Sonda Worker** nella barra superiore (`GET /api/worker/probe`) all'interno dello studio per ispezionare le `worker.hello` funzionalità senza interrompere lo stato attivo della GPU.

---

## Sicurezza e modello di minaccia

- **Dati a cui si accede vs. dati a cui non si accede:** Memorizza il JSON del mondo creato dall'utente, gli ancoraggi JPEG e i registri locali delle spese/sessioni esclusivamente all'interno di `--data-dir` (`./data` per impostazione predefinita). Non raccoglie dati analitici, metriche di utilizzo o dati di telemetria (`zero telemetry`).
- **Isolamento tramite loopback per impostazione predefinita:** Il server si associa a `127.0.0.1:4310` e rifiuta i valori non loopback `--host` a meno che `--allow-non-loopback` non venga esplicitamente fornito (`PERM_NON_LOOPBACK_HOST`, uscita `1`).
- **CSRF, origine e isolamento del bundle:** Tutte le route HTTP che modificano lo stato richiedono l'intestazione CSPRNG `X-Charter-Token` per ogni avvio; `/api/stage` WebSocket gli aggiornamenti verificano sia il token che il loopback `Origin`. `tsconfig.client.json` applica la separazione in fase di compilazione (`types: []`, `src/server/**` esclusi), verificata in CI rispetto a `dist/client`.
- **Uscita di rete e limiti di spesa:** Le chiamate di rete in uscita sono disattivate per impostazione predefinita (`Stub` e worker loopback `:8090`). L'attivazione facoltativa `genie-4` dei burst cloud si verifica solo quando `GEMINI_API_KEY` è configurato ed è vincolata da limiti persistenti `SpendGuard` (`src/server/spend-guard.ts`).
- **Segnalazione privata delle vulnerabilità:** Segnala i problemi tramite [Avvisi di sicurezza GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulta [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuale Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, studio e modalità di gioco, riferimento CLI/protocollo, architettura e sicurezza
- **[Guida al contributo](CONTRIBUTING.md)** · **[Registro delle modifiche](CHANGELOG.md)**

---

## Licenza

MIT — consulta [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
