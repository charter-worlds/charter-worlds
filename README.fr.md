<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Importez n’importe quel modèle 3D réel obtenu par la technique de « Gaussian Splatting » (`.spz` / `.ply`), ajustez et redimensionnez-le de manière non destructive à 60 images par seconde dans un environnement `$0.00` local, conçu selon les principes du WCAG 2.1 AA (`127.0.0.1:4310`), placez des portails 3D traversables entre les pièces, publiez un lecteur Web autonome sans utiliser React (`19 KB`), accessible localement via `charter-worlds play`, sous forme de sous-répertoires de pages statiques GitHub, ou en un seul clic sur itch.io `.zip`, créez des paquets contenant SHA-256 des archives de villes vérifiées `.cwbundle.tgz`, ou utilisez des modèles de monde ouverts et dynamiques avec des poids variables et le mode de jeu `@ai-rpg-engine/sidecar`.

---

## Principales compétences

- **Normalisation Universelle des Scans 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`) :** Préréglages de coordonnées non destructifs `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) et `z-up` (Blender / Nerfstudio) avec curseurs tangage/lacet/roulis/échelle/décalage à 60 FPS en direct, compensation alpha Mip-Splatting `FLAG_ANTIALIASED` de Niantic SPZ, co-transformation rigide `ΔM` gardant les portails verrouillés sur la géométrie et `[Auto-Center & Floor]` résistant aux flottants.
- **Portails de Porte 3D Intégrés et WebGL2 Multi-Salles à 60–120 FPS :** Web Worker modulaire hors thread principal (`splat-decode.worker.ts`) avec décimation d'opacité unifiée `O(N)` à `256` classes (`4.05M` gaussiennes → `262,144` splats), cache LRU CPU de 3 salles / `<= 36 MiB`, préchargement d'un voisin, `entryPoses[fromRoomId]` directionnels et `portalAnchors[exitId]` par salle projetés via `PortalOverlayController` sans React avec hystérésis spatiale `PortalTriggerGuard` et transitions fluides.
- **Lecteur Web Autonome sans React (`play`, `export player`, itch.io `.zip`) :** Exportez toute ville vers un dossier web statique compressé de `19 KB` (`base: './'`) ou une archive `.zip` itch.io avec `index.html` à la racine (PKZIP en écriture seule sans dépendance) dotée d'une plaque d'entrée `[ Enter ]` qui active le focus iframe, du contrôle tactile regard/déplacement, du bruitage WebAudio et d'une vignette d'ancre 2D pour les salles non précalculées — ou lancez immédiatement un `.cwbundle.tgz` ou une ville locale via `charter-worlds play`.
- **Archives Portables `.cwbundle.tgz` et Provenance de Licence SPDX :** Archives POSIX `ustar` déterministes inspectables via `tar -tzf` ou `charter-worlds bundle inspect`, vérification SHA-256 par fichier, tiroir **Town Audit** dans Studio, badges transparents `NC — Non-Commercial` / `Commercial OK` et contrôle `--commercial-only` / `--strip-nc` pour les bundles comme pour les exports du Lecteur Web.
- **Modèles de Monde Open-Source, Ancres Hybrides à 4 Niveaux et Mode Jeu `@ai-rpg-engine/sidecar` :** Diffusez `Zing-0.5` ou `Iris-5B` (Apache-2.0) en boucle locale `ws://127.0.0.1:8090` (ou répétez avec le Stub hors ligne à `$0/s` et `genie-4` optionnel plafonné par `SpendGuard`), épinglez des ancres JPEG 16:9 de `<= 44 KB`, importez `.wfproject.json` sans écrasement et jouez des sessions RPG déterministes `@ai-rpg-engine/sidecar` avec des packs canoniques `sha256:`.

---

## Démarrage rapide (Studio et lecteur locaux `$0.00`)

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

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

### Interface en ligne de commande complète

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

### Concevez, vérifiez et auditez à partir de la source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Module de traitement GPU open source optionnel (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090/CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la fonction **Worker Probe** (`GET /api/worker/probe`) située dans la barre supérieure de Studio pour examiner les capacités de `worker.hello` sans perturber l’état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données modifiées par rapport aux données non modifiées :** Stocke les données JSON du monde créées par l’utilisateur, les points d’ancrage JPEG, les données `.spz`/`.ply` des plans de pièces téléchargées (`96 MiB` / `10M`, limite gaussienne), les `.cwbundle.tgz` archives (`256 MiB`, limite de type « gzip-bomb », protection tar ne conservant que les fichiers réguliers, SHA-256, vérification), les exportations statiques du lecteur Web (écriture seule, PKZIP, surface nulle pour l’analyseur ZIP) et les registres locaux des dépenses/sessions, strictement à l’intérieur de `--data-dir` / vers des cibles d’exportation explicites. Collecte **zéro donnée de télémétrie**.
- **Confinement dans un environnement d’exécution sécurisé :** Se limite strictement à `127.0.0.1`, sauf si `--allow-non-loopback` est fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`). Studio utilise `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), une liste blanche `buildSafeSubprocessEnv()` + `__proto__`, un blocage + des limites `8 KiB`/`16 MiB` LSP, et une protection SHA-256 CSRF et une CSP stricte (`z.config({ jitless: true })`) qui garantissent la sécurité en termes de temps. Le serveur `play` sert `dist/player/` à partir d’une liste blanche préchargée au démarrage `Map` et uniquement à partir des points d’ancrage du projet déclarés (`0`, CodeQL alertes, `405` lors des modifications).
- **Limites de sortie réseau et de dépenses :** Les appels sortants sont désactivés par défaut ; l’utilisation optionnelle `genie-4` de pics de charge dans le cloud nécessite `GEMINI_API_KEY` et des limites persistantes `SpendGuard`.

| Contrôle de la confiance et de la vérification | `v0.4.0` Statut | Vérification |
|---|---|---|
| **OpenSSF Tableau de bord et meilleures pratiques** | **`8.1 / 10`** · **`189%`** | Barème de notation de niveau B (`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging` : `10/10`) ; `#17933` `100%` Réussi / `89%` Argent / `74%` Or |
| **Tests effectués dans un environnement d’exécution isolé et tests de détection de fuites** | Réussite (`118/118`) | `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (C++ réel `tar` + Python `zipfile`) |
| **Property-based fuzzing** | Réussite (`6` suites) | Offrez un accès direct aux suites `fast-check` (`test/fuzz/*.fuzz.test.ts` + `fuzz.yml` par semaine). |
| **V8 code coverage gate** | `>= 90% / 80%` | Contrôle strict de l’intégration continue (`93.5%` instructions / `82.3%` branches) sur `src/{shared,server,adapters}/**/*.ts`. |
| **CSP et WCAG 2.1 AA réels, tels qu’ils sont implémentés dans les navigateurs** | `0` infractions (issues relevées lors de `14` audits) | Chromium sans interface graphique + `@axe-core/playwright`, utilisé dans Studio, pour les portails 3D, et pour le lecteur statique `/demo-town/index.html` dans un sous-répertoire non racine. |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | de `node scripts/verify-reproducible-build.mjs` à `dist/client`, en passant par `dist/player`, `dist/server` et `npm pack` |
| **Dépendances, analyse statique du code et attestations** | `0` Vulnérabilités CVE + Sigstore | `npm audit` (root + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + processus de publication atomique et immuable |
| **Objets « Or » multi-organisations OpenSSF** | Étape importante en cours. | Organisation avec un seul responsable de la maintenance (`bus factor = 1`) ; la structure de gestion impliquant plusieurs responsables de la maintenance est décrite de manière transparente dans le fichier [GOVERNANCE.md](GOVERNANCE.md). |

Vérifiez de manière indépendante toute version publiée :

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signalez les vulnérabilités en privé via [les avis de sécurité GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez le fichier [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Guide Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, mode Studio et mode Jeu, guide de référence de l’interface en ligne de commande/du protocole, architecture, et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

Licence MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
