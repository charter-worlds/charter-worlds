<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Concevez des pièces, des rues, des quartiers et des personnages interconnectés, ainsi que des règles de causalité dans un studio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`). Définissez `<= 44 KB` des points de repère visuels JPEG 16:9 pour assurer la permanence lors des visites, explorez des espaces 3D Gaussian Splat multi-pièces précalculés `.spz`/`.ply` à `60–120 FPS` en dehors du thread principal, regroupez des archives de la ville dont la licence est vérifiée `.cwbundle.tgz`, diffusez des modèles de monde à poids ouvert via une scène binaire unifiée WebSocket, et exportez des ensembles de contenu canoniques `sha256:` pour `@ai-rpg-engine/sidecar`.

---

## Fonctionnalités clés

- **Visualiseur 3DGS multi-pièces précalculé (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`) :** Décodeur de navigateur et de codec Node (`charter-worlds/splat-codec`) sans dépendances, décodant `.ply` (`binary_little_endian` / `ascii`) et Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) avec un histogramme d’opacité unifié `O(N)` `256`-bin (`4.05M` Gaussiennes → `262,144` splats). L’exécution du décodage se fait dans un module Web Worker (`splat-decode.worker.ts`) avec des tableaux typés transférables, une mémoire cache LRU de 3 pièces / `<= 36 MiB`, une prélecture de `requestIdleCallback` 1 voisin, une récupération explicite WebGL2 `disposeGpuResources()` + en cas de perte de contexte, et une continuité directionnelle `entryPoses[fromRoomId]` + `[Capture Entry Pose]` des portes.
- **Ensembles de la ville portables `.cwbundle.tgz` et preuve de licence SPDX :** Archives POSIX déterministes `ustar` + `node:zlib` (`src/server/tar-bundle.ts`) inspectables avec des outils standard `tar -tzf`, contenant des hachages par fichier SHA-256 et une preuve de provenance des actifs SPDX (`CC-BY-NC-SA-4.0` par rapport à `Apache-2.0`/`MIT`) avec des badges d’interface utilisateur honnêtes (`NC — Non-Commercial` / `Commercial OK`) et une application `--commercial-only` / `--strip-nc`.
- **Modèles de monde open source en premier (`$0/s`) :** Diffusez des modèles open source Apache-2.0 à poids ouvert (`seedleap/zing-0.5` à `832×480` avec une orientation textuelle en cours de diffusion, ou `acvlab/ABot-World-0-5-5B-Iris` à `1280×704`) via une boucle WebSocket (`ws://127.0.0.1:8090`), ou effectuez des tests hors ligne avec le **Stub hors ligne** intégré (`$0.00/s`).
- **Points de repère visuels hybrides à 4 niveaux (`<= 44 KB`) :** Résolvez de manière déterministe les images d’entrée des pièces (`variant-directional` > `variant-state` > `entry-directional` > `$0` zéro-fantôme `architectural` > `canonical`) en utilisant une compression côté serveur `sharp` sous l’enveloppe de `44,000` octets.
- **Scène WS binaire unifiée (`/api/stage`) et mode de lecture `@ai-rpg-engine/sidecar` :** Un seul protocole de communication (`0x01` images JPEG, `0x02` audio PCM 48 kHz optionnel kHz Int16, plan de contrôle JSON) partagé entre le **Stub hors ligne**, le **Worker open source** et **Genie 4 Cloud** (`opt-in`, `SpendGuard` protégé), associé à des ensembles canoniques `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` et à des échanges LSP stdio exacts en octets JSON-RPC.
- **Évaluation de la piste B RTX 5090 / Colab (`bench/colab/`) et importation `world-forge` :** Évaluateur CV à 5 étapes (`metrics_cv.py`), SM120 FP8 quantification FFN + décodage VAE en mosaïque/blocs `Wan2.2` (`zing_optim.py`), chargeur à faible consommation de RAM `Iris-5B`, référence locale FlashWorld `.spz` (`gpu_flashworld.py`), protection d’arrêt en douceur de 2 secondes `vitals_monitor.py` et importation non destructive `.wfproject.json`.

---

## Démarrage rapide (studio `$0.00` local)

### Exécution via `npx` ou CLI global

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

Ou installez-le globalement :

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Ouvrez **`http://127.0.0.1:4310`** pour créer `Chapel Threshold` (`chiaroscuro-oil-impasto`) et `Harbor Crossing` (`storybook-gouache`), explorer des espaces 3DGS multi-pièces précalculés, exporter `.cwbundle.tgz` des archives et entrer en mode de lecture.

### Commandes CLI et d’ensemble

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

### Création, vérification et audit à partir du code source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Worker GPU open source optionnel (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090 / CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **Sonde du Worker** dans la barre supérieure (`GET /api/worker/probe`) dans le studio pour inspecter `worker.hello` les capacités sans perturber l’état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données traitées par rapport aux données non traitées :** Stocke le JSON du monde créé par l’utilisateur, les points de repère JPEG, les splats de pièce `.spz`/`.ply` téléchargés (`96 MiB` / `10M` capuchon gaussien), `.cwbundle.tgz` les ensembles (`256 MiB` capuchon de bombe gzip, protection de type de fichier tar uniquement, SHA-256 vérification) et les registres de dépenses/sessions locaux strictement dans `--data-dir`. Collecte **zéro télémétrie**.
- **Confinement du sandbox d’exécution :** Se lie strictement à `127.0.0.1:4310`, sauf si `--allow-non-loopback` est transmis (`PERM_NON_LOOPBACK_HOST`, sortie `1`), achemine l’accès au disque via `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), isole `@ai-rpg-engine/sidecar` via une liste d’autorisation `buildSafeSubprocessEnv()` + un blocage de correctifs `__proto__` + des capuchons LSP `8 KiB`/`16 MiB`, et applique une CSRF, une boucle `Origin` et une CSP stricte (`z.config({ jitless: true })`, `0` violations CSP Chromium) sans risque de délai SHA-256 `X-Charter-Token`.
- **Sortie réseau et capuchons de dépenses :** Les appels sortants sont désactivés par défaut ; les activations `genie-4` de pics de cloud nécessitent `GEMINI_API_KEY` et des limites persistantes `SpendGuard`.

| Contrôle de la confiance et de la vérification | Statut `v0.3.0` | Vérification |
|---|---|---|
| **Tests de sandbox d’exécution et de fuite** | Réussi | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | Réussi | Suites `fast-check` directes (`test/fuzz/*.fuzz.test.ts` + hebdomadaires `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Barrière dure `vitest.config.ts` sur `src/{shared,server,adapters}/**/*.ts` |
| **CSP et WCAG 2.1 AA réels** | Violations `0` | Chromium sans tête + `@axe-core/playwright` (`e2e-browser-smoke` dans `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (2 répertoires temporaires à partir de `git archive HEAD`) |
| **Dependencies, SAST & SBOM** | CVE `0` + Sigstore | `npm audit` (racine + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| **Éléments Gold multi-organisation OpenSSF** | Jalon ouvert | Organisation de maintenance unique (`bus factor = 1`) ; chemin multi-maintenance divulgué ouvertement dans [GOVERNANCE.md](GOVERNANCE.md) |

Vérifiez indépendamment n’importe quelle version :

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signalez les vulnérabilités en privé via [GitHub Avis de sécurité](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, studio et mode de lecture, référence CLI/protocole, architecture et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
