<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>) rooms, a swappable cloud option, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

Progetta ambienti, strade, distretti, personaggi e regole causali interconnessi in uno studio `$0.00` che privilegia l'archiviazione locale (`127.0.0.1:4310`), associa `<= 44 KB` 16:9 immagini JPEG come punti di riferimento visivi per garantire la permanenza, carica localmente ambienti 3D Gaussian Splat pre-renderizzati `.spz`/`.ply` a `60–120 FPS` oppure trasmetti in streaming modelli di mondo in tempo reale su un'unica piattaforma binaria WebSocket, ed esporta pacchetti di contenuti standardizzati `sha256:` per `@ai-rpg-engine/sidecar`.

---

## Funzionalità principali

- **Visualizzatore di ambienti 3DGS pre-elaborato (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Browser e codec Node (`charter-worlds/splat-codec`) senza dipendenze, che decodificano lo standard 3DGS `.ply` (`binary_little_endian` / `ascii`) e i file Niantic/Scaniverse `NGSP` `.spz` compressi con gzip (`v1`/`v2`/`v3`, inclusa la decodifica dei tre quaternioni più piccoli v3). Utilizza la decimazione dell'istogramma di opacità `O(N)` `256`-bin per caricare le nuvole `4.05M`-Gaussian FlashWorld `.spz` (`63–64 MiB`) in `262,144` splat ordinati in `~1.3 s` per `#version 300 es` simulazioni EWA istanziate (`WASD`, controllo tramite puntatore/trascinamento, `KeyR` ripristino del punto di partenza, `moveRadiusMeters` limite modificabile, `1`-clic per visualizzare un elemento decorativo di una cappella gotica sintetica `.ply`, WebGL2 `Pin Frame (<= 44 KB)`, `sourceAnchorSha256` rilevamento dell'obsolescenza e `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`).
- **Modelli di mondo open-source (`$0/s`):** Trasmette modelli open-weight Apache-2.0 (`seedleap/zing-0.5` su `832×480` con controllo del testo a metà flusso, oppure `acvlab/ABot-World-0-5-5B-Iris` su `1280×704`) tramite loopback WebSocket (`ws://127.0.0.1:8090`), oppure esegue una simulazione offline con il **Modulo offline** integrato (`$0.00/s`).
- **Ancore visive ibride a 4 livelli (`<= 44 KB`):** Risolve le immagini di ingresso dell'ambiente in modo deterministico (`variant-directional` > `variant-state` > `entry-directional` > `$0`, senza artefatti `architectural` > `canonical`) utilizzando la compressione lato server `sharp` all'interno dell'involucro di `44,000` byte.
- **Fase binaria WS unificata (`/api/stage`):** Un unico protocollo di comunicazione (`0x01`, frame JPEG, `0x02` audio PCM opzionale a 48 kHz Int16, piano di controllo JSON) condiviso tra il **Modulo offline**, il **Worker open-source** e il **Genie 4 Cloud** (`opt-in`, `SpendGuard` protetto).
- **Fase 2, modalità di gioco live `@ai-rpg-engine/sidecar`:** Esporta `@ai-rpg-engine/content-schema` `4.5.0` pacchetti con manifesti canonici `sha256:`, esegue LSP (Language Server Protocol) byte-exact `Content-Length` stdio JSON-RPC (`submitAction`, schema rigoroso a 5 chiavi), filtra i verbi interni `*-tick` e traduce le azioni di gioco di ruolo in impulsi di fase con intervallo di raffreddamento (`2.0 s`) insieme alle fasi 3DGS pre-elaborate o alle fasi di streaming live.
- **Traccia B, RTX 5090 / Valutazione su Colab (`bench/colab/`):** Valutatore CV a 5 porte (`metrics_cv.py`), SM120 FP8 quantizzazione FFN + decodifica VAE a blocchi/chunk `Wan2.2` (`zing_optim.py`, VRAM di picco `21.2–23.3 GiB`), caricatore a fasi a basso consumo di RAM `Iris-5B`, rendering locale FlashWorld 3DGS con 24 viste (`.spz`) (`gpu_flashworld.py`, `21.6–29.4 s` per ambiente su RTX 5090 a `25.6 GiB` VRAM di picco) e una protezione di interruzione graduale di 2 secondi `vitals_monitor.py`.
- **Importazione non distruttiva `world-forge`:** Importazione idempotente `.wfproject.json` che preserva le ancore fissate e i prompt personalizzati dell'ambiente tramite `sourceHash` + `lockOverride`.

---

## Avvio rapido (studio locale `$0.00`)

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

Apri **`http://127.0.0.1:4310`** per creare `Chapel Threshold` (`chiaroscuro-oil-impasto`) e `Harbor Crossing` (`storybook-gouache`), ispeziona gli ambienti ed entra in modalità di gioco.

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

Per GPU RTX 5090 / CUDA locali o tunnel SSH Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la funzione **Worker Probe** (`GET /api/worker/probe`) nella barra superiore di Studio per esaminare le capacità di `worker.hello` senza interrompere lo stato attuale della GPU.

---

## Sicurezza e modello di minaccia

- **Dati modificati rispetto a quelli non modificati:** memorizza i file JSON del mondo creati dall'utente, gli ancoraggi JPEG, i file `.spz`/`.ply` relativi alle aree di gioco caricati (`96 MiB` / `10M`, con validazione dell'intestazione magica e decompressione `3x` gzip), e i registri locali delle spese/sessioni, conservandoli strettamente all'interno di `--data-dir` (`./data` per impostazione predefinita). Non raccoglie dati analitici, metriche di utilizzo o dati di telemetria (`zero telemetry`).
- **Isolamento tramite loopback per impostazione predefinita:** il server si associa a `127.0.0.1:4310` e rifiuta i valori `--host` diversi dal loopback, a meno che `--allow-non-loopback` non venga specificato esplicitamente (`PERM_NON_LOOPBACK_HOST`, uscita `1`).
- **Isolamento CSRF, Origin e dei bundle:** tutte le route HTTP che modificano lo stato richiedono l'intestazione CSPRNG `X-Charter-Token` per ogni avvio; `/api/stage` WebSocket verifica sia il token che il loopback `Origin` durante gli aggiornamenti. `tsconfig.client.json` applica la separazione in fase di compilazione (`types: []`, `src/server/**` escluso), verificata in CI rispetto a `dist/client`.
- **Limiti di traffico di rete e di spesa:** le chiamate di rete in uscita sono disattivate per impostazione predefinita (`Stub` e worker loopback `:8090`). L'attivazione facoltativa `genie-4` dei picchi di carico cloud si verifica solo quando `GEMINI_API_KEY` è configurato ed è limitata da limiti persistenti `SpendGuard` (`src/server/spend-guard.ts`).
- **Segnalazione privata delle vulnerabilità:** segnalare i problemi tramite [Avvisi di sicurezza GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consultare [SECURITY.md](SECURITY.md).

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
