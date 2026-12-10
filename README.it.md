<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — normalize any <code>.spz</code>/<code>.ply</code> scan, extract walkable geometry &amp; shader mood, publish a <code>26.0 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export co-registered 1-click packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

Importa qualsiasi scansione 3D Gaussian Splatting del mondo reale (`.spz` / `.ply`), esegui il livellamento e la classificazione in modo non distruttivo a 60 FPS in un ambiente `$0.00` locale, con priorità all'utente, conforme alle linee guida WCAG 2.1 AA (`127.0.0.1:4310`), estrai una geometria di collisione percorribile di 10 cm, immune agli ostacoli del soffitto (`WalkGrid` + binario glTF 2.0 `room.collision.glb`), collega le stanze con portali di porte 3D e hotspot ispezionabili, verificati tramite un **Town Audit**, pubblica un Web Player autonomo senza dipendenze da React (`26.0 kB`) o esporta pacchetti co-registrati con un solo clic per **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`)**. Prova la **[Demo interattiva di 3 stanze](https://charter-worlds.github.io/charter-worlds/demo/)** direttamente nel tuo browser.

---

## Funzionalità principali

- **Geometria percorribile (`WalkGrid` + `room.collision.glb`):** Estrae altezze percorribili 2.5D di 10 cm, indipendenti dal soffitto, da nuvole 3DGS arbitrarie, utilizzando le funzionalità di Studio 2D per blocchi/ponti, una gestione fluida delle collisioni con pareti a forma di capsula e la possibilità di superare ostacoli in Web Player, e genera mesh binarie deterministiche glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, con orientamento verso l'interno `CW_Wall_Collider`, più marcatori spaziali incorporati `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*` e `CW_Hotspot_*`).
- **Esportazione multi-engine con un solo clic (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Esegue `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (o esporta direttamente da Studio) per generare splat normalizzati SH0, con le seguenti caratteristiche: `.spz` v3 in metri RUB, COLMAP canonico `.ply` in metri RDF, o Khronos `KHR_gaussian_splatting` `.splat.glb` approvato, con fallback `COLOR_0`, abbinati a `room.collision.glb` e `world.cw.json` co-registrati (`bakedCentroidRub`, acustica, atmosfera, punti di generazione, portali, punti di interesse), script di collegamento per il motore sicuri per la compilazione, senza dipendenze da plugin di terze parti, e guide concise `IMPORT.md`.
- **Nebbia di profondità dello shader, correzione del colore, ritaglio AABB e normalizzazione della scansione:** Preset non distruttivi per `opengl-y-up`, `opencv-y-down` e `z-up`, compensazione alfa Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting, esposizione sicura per alfa premoltiplicata, tinta RGB, nebbia di profondità esponenziale, riquadri di ritaglio AABB nello spazio del mondo, trasformazioni rigide per portali/punti di interesse, e `[Auto-Center & Floor]`.
- **Web Player autonomo immersivo `26.0 kB` senza interazioni (`init --demo`, `play`, `export player`):** Esporta qualsiasi città in GitHub Pagine o su itch.io `.zip` (scrittura in formato PKZIP) con WalkGrid per il contenimento delle pareti, nebbia sottile per la profondità delle stanze, Lore Cards sicure contro attacchi XSS, contatore `Clues X/Y`, mappa SVG della città con effetto "nebbia di guerra" (`M`), attivazione opzionale del puntatore bloccato FPS (`L`) + mirino `[E]`, preset di qualità `64k`/`262k`/`524k`, link approfonditi consentiti `#room=<id>`, effetti sonori ambientali, assenza di archiviazione web e fallback ad ancoraggi 2D.
- **Porte 3D, punti di interesse, controllo della città e pacchetti portatili:** Flag di rilevamento dei collegamenti (`setsFlag` / `requiresFlag` / `lockedMessage`), rilevamento statico di stanze inaccessibili o blocchi parziali tramite **Controllo della città** e `bundle inspect`, applicazione di `--commercial-only` / `--strip-nc` licenze SPDX per i pacchetti, i Web Player e i pacchetti del motore, oppure streaming di modelli di mondo open source (`Zing-0.5` / `Iris-5B`) e `@ai-rpg-engine/sidecar` Modalità di gioco.

---

## Avvio rapido (`$0.00` Studio locale, Player ed esportazione multi-engine)

Richiede **Node.js `>= 22.0.0`** (testato su Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export 1-click co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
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

Per GPU RTX 5090 / CUDA locali o tunnel SSH di Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilizza la **Sonda Worker** nella barra superiore (`GET /api/worker/probe`) all'interno dello Studio per ispezionare le `worker.hello` funzionalità senza interrompere lo stato corrente della GPU.

---

## Sicurezza, modello di minaccia e matrice di fiducia

- **Dati toccati rispetto a dati non toccati:** Memorizza il JSON del mondo creato dall'utente, gli ancoraggi JPEG, gli splat delle stanze caricati `.spz`/`.ply` (`96 MiB` / `10M` cappuccio gaussiano), gli archivi `.cwbundle.tgz` (limite `256 MiB` gzip-bomb, protezione solo per file regolari tar, SHA-256 verifica), il Web Player statico e le esportazioni multi-engine (scrittura solo PKZIP, zero superficie di analisi ZIP) e i registri di spesa/sessione locali, strettamente all'interno di `--data-dir` o percorsi di esportazione espliciti. Raccoglie **zero dati di telemetria**.
- **Contenimento sandbox in fase di esecuzione:** Si limita strettamente a `127.0.0.1` a meno che non venga fornito `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, uscita `1`). Lo Studio applica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), streaming RAM in sola lettura con enumerazione consentita su `/export/engine.zip`, ambiente di sottoprocesso consentito + `__proto__` blocco + limiti del frame LSP, CSRF sicuro in termini di tempo SHA-256 + CSP rigoroso (`z.config({ jitless: true })`) e payload RLE con limiti Zod `WalkGrid`. Il server `play` serve `dist/player/` da una lista di elementi consentiti precaricata all'avvio e solo dagli ancoraggi del progetto dichiarati (`0` CodeQL avvisi, `405` in caso di modifiche).
- **Uscita di rete e limiti di spesa:** Le chiamate in uscita sono disabilitate per impostazione predefinita; i burst cloud facoltativi `genie-4` richiedono `GEMINI_API_KEY` e limiti persistenti `SpendGuard`.

| Controllo di fiducia e verifica | v0.6.0 Stato | Verifica |
|---|---|---|
| OpenSSF Punteggio e migliori pratiche | 8.2 / 10 · 191% | Punteggio B (Rilasci firmati 9, Fuzzing, Dipendenze bloccate, Vulnerabilità, SAST, Test CI, Packaging 10/10); Migliori pratiche #17933 con il 100% di superamento e il 91% di risultati positivi. |
| Analisi statica (CodeQL) | 0 avvisi aperti | Zero avvisi aperti per server, client, player, baker ed esportatori per il motore. |
| Test automatizzati di unità, matematica e integrazione | Superati (169/169) | 33 suite Vitest che coprono WalkGrid estrazione, glTF scrittori 2.0, invarianza della covarianza, 4 target del motore e controlli sandbox. |
| Fuzzing basato su proprietà | Superato (8 suite) | Suite di test diretto che coprono WalkGrid RLE, codec, trasformazioni, raggiungibilità, tar, zip, percorsi e RPC sidecar. |
| V8 gate di copertura del codice | >= 90% / 80% | Gate CI rigido (94,4% istruzioni, 83,7% rami) sul codice condiviso, server e adattatore. |
| CSP e WCAG 2.1 AA reali nel browser | 0 violazioni (21 audit) | Chromium headless e axe-core su Studio, WalkGrid, Atmosphere, modalità di esportazione del motore, Player del sottopercorso e demo di 3 stanze. |
| Parità di build riproducibile | REPRODUCIBLE_BUILD_OK | Verifica della build su diverse piattaforme per client, player, server e output npm pack. |
| Dipendenze, SAST e attestazioni | 0 CVE + Immutabile | Audit npm di root e sito pulito, ESLint + intestazioni SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore e GitHub Rilasci immutabili. |
| Oggetti d’oro appartenenti a più organizzazioni OpenSSF | Obiettivo aperto | Organizzazione con un unico responsabile della manutenzione (fattore di rischio 1); il percorso con più responsabili della manutenzione è documentato in GOVERNANCE.md |

Verificare ogni versione in modo indipendente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Segnalare le vulnerabilità in privato tramite [Avvisi di sicurezza GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) oppure consultare [SECURITY.md](SECURITY.md).

---

## Documentazione

- **[Demo 3DGS interattiva](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Pagina di destinazione](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuale Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Guida introduttiva, modalità Studio e modalità di riproduzione, guida all’esportazione multi-engine (Godot 4 · Unity 6 · UE5 · glTF), riferimento CLI/protocollo, architettura e matrice di sicurezza e affidabilità
- **[Governance](GOVERNANCE.md)** · **[Roadmap](ROADMAP.md)** · **[Guida per i contributi](CONTRIBUTING.md)** · **[Codice di condotta](CODE_OF_CONDUCT.md)** · **[Registro delle modifiche](CHANGELOG.md)**

---

## Licenza

MIT — consultare [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
