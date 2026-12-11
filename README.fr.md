<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake commercial-safe Apache-2.0 rooms locally with <code>--max-splats</code> &amp; optional <code>pycolmap</code> global BA, stream-compact <code>.ply</code> scans up to 256 MiB (14× smaller <code>.spz</code> v3), publish a HiDPI <code>26.85 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Dual-360° Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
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

Créez localement des scènes 3D Gaussian Splatting compatibles avec les environnements commerciaux à partir de vidéos ou de photos prises avec un appareil mobile (`facebook/map-anything-apache` + ajustement global optionnel du bundle BSD-3 `pycolmap` + `Brush v0.3.0`), ou importez n’importe quel scan du monde réel `.spz` / `.ply` jusqu’à `256 MiB` avec une compression de streaming automatique `14x` SH0 `.spz` v3. Nivelez et graduez les scènes à 60 images par seconde dans un studio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), extrayez une collision piétonne de 10 cm tenant compte de la capture (`WalkGrid` + binaire glTF 2.0 `room.collision.glb`), publiez un lecteur Web autonome léger sans React HiDPI `26.85 KiB`, ou exportez des packs jouables avec des déclencheurs pour **Godot 4, Unity 6, Unreal Engine 5 et glTF 2.0 (`KHR_gaussian_splatting`, vérifié dans Blender 5.3.0 natif)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Explorez la démo interactive dual-360° Apache-2.0/MIT **[Cloister Chapel Demo](https://charter-worlds.github.io/charter-worlds/demo/)** dans WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA immuable `f2b1fdbc`), ou créez des scènes `20.4k–21.8k` améliorées avec des surfelets fins `.spz` v3 hors ligne avec `npx charter-worlds init ./my-world --demo`.*

---

## Fonctionnalités clés

- **Baking local Apache-2.0 (`--max-splats` & ajustement de faisceaux global `pycolmap` optionnel) :** Exécutez exclusivement en CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` et `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>` pour reconstruire des salles SH0 utilisables commercialement avec `facebook/map-anything-apache`, l'ajustement de faisceaux global BSD-3 `pycolmap` automatique optionnel (`1.74–2.56 cm` ATE 360°), la porte `OPPOSITE_VIEW_COLLAPSE` et le plafonnement en 3 étapes (`0.60x` sous-échantillonnage de `points3D.bin` + `Brush v0.3.0 --max-splats` natif + limite post-Brush).
- **Compactage `.ply` en flux jusqu'à 256 MiB & `WalkGrid` sensible à la capture :** L'ingestion progressive par tranches supprime `f_rest_*` à la volée vers le format canonique RUB `.spz` v3 (`~14x` plus léger). Importez des poses COLMAP `images.{bin,txt}` ou `capture.json` pour dériver `captureEnvelope`, des collisions `WalkGrid` en éventail de frustum orienté avec un disque de dégagement de `0.55 m`, le verrouillage souple du cône de lacet dans Studio et un fichier binaire glTF 2.0 déterministe `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Lecteur Web autonome HiDPI `26.85 KiB` & vitrine interactive double 360° :** Le lecteur WebGL2 HiDPI piloté par `ResizeObserver` (`preserveDrawingBuffer: false`, limite EWA HiDPI proportionnelle, alignement des repères 3D en pixels CSS pour Retina `dpr=2` et mobile) s'exporte vers GitHub Pages ou une archive `.zip` itch.io (PKZIP écriture seule) avec murs `WalkGrid`, pavé tactile mobile `44x44` px, brouillard de profondeur, fiches narratives protégées contre XSS, compteur `Clues X/Y`, carte SVG avec brouillard de guerre (`M`), verrouillage du pointeur FPS optionnel (`L`), préréglages de qualité, liens profonds `#room=<id>` autorisés, bruitages acoustiques par salle, zéro stockage web et repli sur ancre 2D.
- **Liaison multi-moteurs prête à jouer (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`) :** Exécutez `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` pour générer des splats normalisés SH0 (`.spz` v3, `.ply` COLMAP ou `.splat.glb` conforme `KHR_gaussian_splatting` vérifié nativement dans **Blender 5.3.0**), `room.collision.glb` co-enregistré, `world.cw.json` et des scripts de déclencheurs sans dépendance de plugin tiers (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` et UE5 `import_charter_world.py` créant `PlayerStart` + acteurs `TriggerBox` étiquetés).
- **Runtime léger à 3 dépendances & chaîne logistique vérifiable :** Embarque strictement **3 dépendances d'exécution** (`sharp`, `ws`, `zod`) — React reste réservé au build (`devDependencies`) et `@google/genai` est une peer dependency optionnelle chargée paresseusement avec `GENIE_SDK_NOT_INSTALLED` et zéro fuite de types `.d.ts` — adossé à un SBOM CycloneDX hors ligne de 34 composants épinglé au lockfile (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) et `dependency-review.yml` épinglé par SHA.
- **Portails 3D, points d'intérêt, audit de ville par point fixe & bundles portables :** Reliez les indicateurs de progression (`setsFlag` / `requiresFlag` / `lockedMessage`), détectez statiquement les salles inaccessibles ou blocages via **Town Audit** et `bundle inspect`, appliquez les filtres SPDX `--commercial-only` / `--strip-nc` sur les bundles, lecteurs Web et packs moteurs, ou diffusez des modèles de monde open source (`Zing-0.5` / `Iris-5B`) et le mode Jeu `@ai-rpg-engine/sidecar`.

---

## Démarrage rapide (`$0.00` Studio local, création, lecteur et exportation vers un moteur)

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, 20.4k-21.8k thin-surfel .spz v3)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a splat-capped room
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Interface CLI complète

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--dry-run] [--force-collapse] [--json]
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

### Construction, vérification et audit à partir du code source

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

## Worker GPU open source facultatif (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090 / CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **sonde Worker** dans la barre supérieure (`GET /api/worker/probe`) dans Studio pour inspecter les capacités `worker.hello` sans perturber l’état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données consultées par rapport à** non modifié : stocke le fichier JSON du monde créé par l’utilisateur, les points d’ancrage JPEG, les fichiers `.spz` téléchargés (limite de `96 MiB`), et les données de salle `.ply` diffusées en continu (limite de `256 MiB` pour les données binaires progressives, limite de `32 MiB` pour les données ASCII, limite de `16 KiB` pour l’analyse de l’en-tête, mutex à exécution unique, limite de `30 s` pour le délai d’attente du flux), les fichiers de pose COLMAP (limite de `16 MiB`), les `.cwbundle.tgz` archives (limite de `256 MiB` pour la compression gzip, protection pour les archives tar contenant uniquement des fichiers réguliers, SHA-256 vérification), le lecteur Web statique et les exportations multi-moteurs (écriture uniquement en PKZIP, surface d’analyse ZIP nulle), et les registres locaux des dépenses/sessions, strictement situés à l’intérieur de `--data-dir` ou dans des chemins d’exportation explicites. Ne collecte **aucune donnée de télémétrie**.
- **Confinement en environnement d’exécution et isolation du processus de « baking » accessible uniquement via l’interface en ligne de commande :** Se limite strictement à `127.0.0.1`, sauf si `--allow-non-loopback` est fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`). `src/server/bake-runner.ts` est importé exclusivement par `src/server/cli.ts` (aucun import transitif à partir de `studio-server.ts`), il rejette les indicateurs `-` en tête et les liens symboliques, il applique les listes d’autorisation `realpathSync` et les noms de fichiers exécutables, il s’exécute avec `shell: false`, il définit `PYTHONNOUSERSITE=1` et il supprime tous les jetons d’environnement des environnements enfants. Studio applique `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), autorise le streaming en lecture seule de la mémoire vive (RAM) à partir de `/export/engine.zip`, autorise l’utilisation d’un fichier d’environnement secondaire ainsi que `__proto__`, met en place des mécanismes de blocage et des limites de trame LSP, assure une protection contre les attaques CSRF grâce à SHA-256 et impose une politique de sécurité du contenu (CSP) stricte (`z.config({ jitless: true })`), et limite les charges utiles RLE à l’aide de Zod (`WalkGrid`). Le serveur `play` fournit `dist/player/` à partir d’une liste d’autorisation préchargée au démarrage et uniquement à partir des points d’ancrage du projet déclarés (`0` CodeQL alertes, `405` lors des modifications).
- **Sortie réseau, sécurité de la chaîne d’approvisionnement et limites de dépenses :** par défaut, les appels sortants sont désactivés ; pour activer les pics de charge `genie-4` dans le cloud, il faut `GEMINI_API_KEY`, le pair optionnel `@google/genai`, et des limites permanentes `SpendGuard`. La rotation des identifiants (`OSPS-BR-07.02`) et la gestion de la conformité SCA/des licences (`OSPS-VM-05`) sont décrites dans les fichiers [SECURITY.md](SECURITY.md) et [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Contrôle de la confiance et de la vérification | Statut v0.8.0 | Vérification |
|---|---|---|
| OpenSSF Meilleures pratiques et base de référence OSPS | #17933 : 100 % de réussite ; Argent 98 % | Base de référence OSPS L1 100 % et L2 100 % ; Scorecard avec dépendances épinglées, fuzzing, vulnérabilités, SAST, tests CI, empaquetage et 5e version consécutive Immutable. |
| Analyse statique (CodeQL) | 0 alerte ouverte | Zéro alerte ouverte pour le serveur, le client, le lecteur, l’ingestion de streaming, la porte COLMAP, le créateur CLI et les exportations vers les moteurs. |
| Tests automatisés, mathématiques et d’exécution | Réussite (221/221) | 39 suites Vitest (sans jsdom), incluant 4 machines d’état d’exécution pour le navigateur/lecteur, activation de --max-splats, superposition HF en cas d’échec, et contrôles de sandbox |
| Fuzzing basé sur les propriétés | Réussite (9 suites) | Suites de vérification rapide directes couvrant WalkGrid RLE, codecs, transformations, accessibilité, tar, zip, chemins et RPC de module annexe |
| Contrôle unifié de la couverture du code V8 | >= 90% / 80% | Contrôle CI strict (92,9 % des instructions, 82,6 % des branches) pour les modules partagés, serveur, adaptateurs et navigateur/lecteur |
| 3 navigateurs WebGL2 et CI WCAG 2.1 AA | 0 violations (23 audits) | Playwright WebGL2 + axe-core pour Chromium et Firefox (ubuntu-24.04) et WebKit (macos-15) ; importation vérifiée des fichiers .splat.glb/.collision.glb natifs de Blender 5.3.0 |
| Exécution légère et SBOM CycloneDX hors ligne | 3 dépendances d’exécution · 34 nœuds SBOM | Seuls sharp, ws et zod sont utilisés lors de l’exécution (0 React, 0 @google/genai) ; scripts/generate-prod-sbom.mjs et THIRD_PARTY_NOTICES.md, ainsi que dependency-review.yml, sont verrouillés avec un hachage SHA |
| Build reproductible et attestations | REPRODUCIBLE_BUILD_OK | Parité de build multiplateforme pour le client, le lecteur, le serveur et le pack npm ; Node 24 OIDC, provenance Sigstore, SHA256SUMS et GitHub, versions immuables |
| Éléments Gold OpenSSF multi-organisation | Jalon ouvert | Organisation à un seul mainteneur (facteur de risque de 1) ; chemin multi-mainteneur documenté dans GOVERNANCE.md |

Vérifiez toute version de manière indépendante :

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signalez les vulnérabilités en privé via [GitHub Avis de sécurité](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Démo interactive 3DGS à 360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, mode Studio et mode Lecture, création locale de scènes Apache-2.0, guide d’exportation multi-moteur (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), référence CLI/Protocole, architecture et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Avis de tiers](THIRD_PARTY_NOTICES.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
