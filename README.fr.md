<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Concevez des pièces, des rues, des quartiers, des personnages et des règles de causalité interconnectés dans un studio `$0.00` axé sur le local (`127.0.0.1:4310`), épinglez `<= 44 KB` 16 : 9 des images JPEG servant de points de repère visuels pour une permanence lors des visites, parcourez localement des pièces 3D Gaussian Splat précalculées `.spz`/`.ply` à `60–120 FPS` ou diffusez en direct des modèles de monde sur une scène binaire unifiée WebSocket, et exportez des ensembles de contenu canoniques `sha256:` pour `@ai-rpg-engine/sidecar`.

---

## Fonctionnalités clés

- **Visualiseur de pièce 3DGS précalculée (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`) :** Navigateur sans dépendances et codec Node (`charter-worlds/splat-codec`) décodant le 3DGS standard `.ply` (`binary_little_endian` / `ascii`) et Niantic/Scaniverse `NGSP` `.spz` compressés en gzip (`v1`/`v2`/`v3`, y compris le déballage des trois plus petits quaternions v3). Utilise `O(N)` `256`-bin pour la décimation de l’histogramme d’opacité afin de charger `4.05M` nuages de FlashWorld `.spz` gaussiennes (`63–64 MiB`) dans `262,144` des points triés dans `~1.3 s` pour `#version 300 es` des visites virtuelles EWA (`WASD`, verrouillage du pointeur/rotation par glissement, `KeyR` réinitialisation de l’apparition, `moveRadiusMeters` de serrage modifiable, `1`-clic sur un élément de chapelle gothique synthétique `.ply`, WebGL2 `Pin Frame (<= 44 KB)`, `sourceAnchorSha256` détection de l’obsolescence et `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`).
- **Modèles de monde open source en premier (`$0/s`) :** Diffusez des modèles open source Apache-2.0 (`seedleap/zing-0.5` à `832×480` avec une orientation textuelle en cours de diffusion, ou `acvlab/ABot-World-0-5-5B-Iris` à `1280×704`) sur une boucle WebSocket (`ws://127.0.0.1:8090`), ou répétez hors ligne avec le **Stub hors ligne** intégré (`$0.00/s`).
- **Points de repère visuels hybrides à 4 niveaux (`<= 44 KB`) :** Résolvez de manière déterministe les images d’entrée de pièce (`variant-directional` > `variant-state` > `entry-directional` > `$0` sans effet de fantôme `architectural` > `canonical`) en utilisant une compression côté serveur `sharp` sous l’enveloppe de `44,000` octets.
- **Scène binaire WS unifiée (`/api/stage`) :** Un seul protocole de communication (`0x01` images JPEG, `0x02` audio PCM 48 kHz Int16 facultatif, plan de contrôle JSON) partagé entre le **Stub hors ligne**, le **Worker open source** et **Genie 4 Cloud** (`opt-in`, `SpendGuard` protégé).
- **Phase 2, mode de jeu en direct `@ai-rpg-engine/sidecar` :** Exporte `@ai-rpg-engine/content-schema` `4.5.0` avec des manifestes canoniques `sha256:`, exécute un LSP exact en octets `Content-Length` stdio JSON-RPC (`submitAction` schéma strict à 5 clés), filtre les verbes internes `*-tick` et traduit les tours de RPG en impulsions de scène à délai (`2.0 s`) en plus des scènes 3DGS précalculées ou des scènes diffusées en direct.
- **Évaluation de la piste B RTX 5090 / Colab (`bench/colab/`) :** Évaluateur CV à 5 portes (`metrics_cv.py`), SM120 FP8 quantification FFN + décodage VAE en mosaïque/en blocs `Wan2.2` (`zing_optim.py`, VRAM maximale `21.2–23.3 GiB`), chargeur à plusieurs étapes à faible consommation de RAM `Iris-5B`, rendu 3DGS local FlashWorld à 24 vues (`.spz`) (`gpu_flashworld.py`, `21.6–29.4 s` par pièce sur RTX 5090 à `25.6 GiB` VRAM maximale) et protection d’arrêt en douceur de 2 secondes `vitals_monitor.py`.
- **Importation non destructive `world-forge` :** Importation idempotente `.wfproject.json` préservant les points de repère épinglés et les invites de pièce personnalisées via `sourceHash` + `lockOverride`.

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

Ouvrez **`http://127.0.0.1:4310`** pour créer `Chapel Threshold` (`chiaroscuro-oil-impasto`) et `Harbor Crossing` (`storybook-gouache`), inspecter les pièces et entrer en mode de jeu.

### Options de la CLI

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

### Construction et vérification à partir du code source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
```

---

## Worker GPU open source facultatif (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090 / CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **Sonde du worker** dans la barre supérieure (`GET /api/worker/probe`) dans Studio pour inspecter les `worker.hello` capacités sans perturber l’état actuel du GPU.

---

## Sécurité et modèle de menace

- **Données consultées par rapport aux données non consultées :** Stocke le JSON du monde créé par l’utilisateur, les points de repère JPEG, les points `.spz`/`.ply` de pièce téléchargés (`96 MiB` / `10M` capuchon gaussien avec validation de l’en-tête magique et décompression `3x` gzip), et les registres de dépenses/sessions locaux strictement à l’intérieur de `--data-dir` (`./data` par défaut). Ne collecte pas d’analyses, de mesures d’utilisation ou de télémétrie (`zero telemetry`).
- **Isolation de la boucle par défaut :** Le serveur se lie à `127.0.0.1:4310` et refuse les valeurs non en boucle `--host`, sauf si `--allow-non-loopback` est explicitement fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`).
- **Isolation CSRF, d’origine et de paquet :** Toutes les routes HTTP modifiant l’état nécessitent l’en-tête CSPRNG `X-Charter-Token` par démarrage ; `/api/stage` WebSocket les mises à niveau vérifient à la fois le jeton et la boucle `Origin`. `tsconfig.client.json` applique la séparation au moment de la construction (`types: []`, `src/server/**` exclu), vérifié dans CI par rapport à `dist/client`.
- **Sortie réseau et limites de dépenses :** Les appels réseau sortants sont désactivés par défaut (`Stub` et workers de boucle `:8090`). Les activations facultatives `genie-4` de pics de cloud ne se produisent que lorsque `GEMINI_API_KEY` est configuré et sont limitées par des limites persistantes `SpendGuard` (`src/server/spend-guard.ts`).
- **Signalement privé des vulnérabilités :** Signalez les problèmes via [GitHub Avis de sécurité](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, Studio et mode de jeu, référence de la CLI/du protocole, architecture et sécurité
- **[Guide de contribution](CONTRIBUTING.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
