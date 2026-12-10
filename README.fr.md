<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Importez n’importe quel scan 3D Gaussian Splatting du monde réel (`.spz` / `.ply`), ajustez et améliorez-le de manière non destructive à 60 images par seconde dans un studio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), extrayez une géométrie de collision de 10 cm, praticable et insensible aux plafonds (`WalkGrid` + binaire glTF 2.0 `room.collision.glb`), reliez les pièces avec des portails de porte 3D et des points d’intérêt inspectables vérifiés par un **Town Audit**, publiez un lecteur Web autonome sans React (`26.0 kB`), ou exportez des packs co-enregistrés en un seul clic pour **Godot 4, Unity 6, Unreal Engine 5 et glTF 2.0 (`KHR_gaussian_splatting`)**. Essayez la **[Démo interactive en direct avec 3 pièces](https://charter-worlds.github.io/charter-worlds/demo/)** directement dans votre navigateur.

---

## Fonctionnalités clés

- **Géométrie praticable (`WalkGrid` + `room.collision.glb`) :** Extrayez des champs de hauteur 2,5D de 10 cm, praticables et insensibles aux plafonds, à partir de nuages 3DGS arbitraires avec des remplacements de bloqueurs/ponts 2D dans Studio, une collision de murs en forme de capsule lisse et une possibilité de franchir des obstacles dans le lecteur Web, et des maillages binaires déterministes glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, faces orientées vers l’intérieur `CW_Wall_Collider`, plus des marqueurs spatiaux intégrés `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*` et `CW_Hotspot_*`).
- **Exportation multi-moteur en un clic (`Web · Godot 4 · Unity 6 · UE5 · glTF`) :** Exécutez `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (ou exportez directement depuis Studio) pour créer des splats normalisés et honnêtes SH0 (`.spz` v3 en mètres RUB, COLMAP canonique `.ply` en mètres RDF, ou Khronos ratifié `KHR_gaussian_splatting` `.splat.glb` avec `COLOR_0` de secours) associés à des données co-enregistrées `room.collision.glb`, `world.cw.json` (`bakedCentroidRub`, acoustique, atmosphère, points d’apparition, portails, points d’intérêt), des scripts de liaison de moteur sécurisés pour la compilation, sans dépendances de plugins tiers, et des guides concis `IMPORT.md`.
- **Brouillard de profondeur du shader, réglage, recadrage AABB et normalisation du scan :** Préréglages non destructifs `opengl-y-up`, `opencv-y-down` et `z-up` des coordonnées, compensation alpha Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting, exposition sécurisée avec alpha pré-multiplié, teinte RVB, brouillard de profondeur exponentiel, boîtes de recadrage AABB dans l’espace mondial, co-transformations rigides des portails/points d’intérêt et `[Auto-Center & Floor]`.
- **Lecteur Web autonome immersif `26.0 kB` sans React (`init --demo`, `play`, `export player`) :** Exportez n’importe quelle ville vers GitHub Pages ou un itch.io `.zip` (écriture uniquement PKZIP) avec WalkGrid de confinement des murs, un léger brouillard de profondeur de pièce, des cartes d’histoire sécurisées contre les attaques XSS, un compteur `Clues X/Y`, une carte de la ville SVG avec brouillard de guerre (`M`), un pointeur de verrouillage FPS facultatif (`L`) + réticule `[E]`, des préréglages de qualité `64k`/`262k`/`524k`, des liens profonds autorisés `#room=<id>`, une ambiance sonore de pièce, aucun stockage Web et une solution de repli 2D.
- **Portes 3D, points d’intérêt, Town Audit et paquets portables :** Indicateurs de découverte des fils (`setsFlag` / `requiresFlag` / `lockedMessage`), détection statique des pièces inaccessibles ou des blocages via **Town Audit** et `bundle inspect`, application des seuils de licence SPDX `--commercial-only` / `--strip-nc` sur les paquets, les lecteurs Web et les paquets de moteur, ou diffusion de modèles de monde open source (`Zing-0.5` / `Iris-5B`) et `@ai-rpg-engine/sidecar` Mode de jeu.

---

## Démarrage rapide (`$0.00` Studio local, lecteur et exportation multi-moteur)

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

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

### Interface CLI complète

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

### Construction, vérification et audit à partir du code source

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Processus de travail GPU open source facultatif (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090 / CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **sonde de processus de travail** (`GET /api/worker/probe`) dans la barre supérieure de Studio pour inspecter les capacités `worker.hello` sans perturber l’état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données touchées par rapport aux données non touchées :** Stocke le JSON du monde créé par l’utilisateur, les ancres JPEG, les splats de pièce `.spz`/`.ply` téléchargés (`96 MiB` / `10M` capuchon gaussien), les archives `.cwbundle.tgz` (capuchon `256 MiB` anti-bombe gzip, protection par fichier uniquement tar, SHA-256 vérification), le lecteur Web statique et les exportations multi-moteur (écriture uniquement PKZIP, aucune surface d’analyseur ZIP), et les registres de dépenses/sessions locaux strictement à l’intérieur de `--data-dir` ou des chemins d’exportation explicites. Collecte **zéro télémétrie**.
- **Confinement du bac à sable d’exécution :** Se lie strictement à `127.0.0.1`, sauf si `--allow-non-loopback` est fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`). Studio applique `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), le streaming RAM en lecture seule énuméré et autorisé sur `/export/engine.zip`, l’environnement de sous-processus autorisé + `__proto__` de blocage + les limites de trame LSP, le SHA-256 CSRF sécurisé dans le temps + le CSP strict (`z.config({ jitless: true })`) et les charges utiles RLE limitées par Zod `WalkGrid`. Le serveur `play` sert `dist/player/` à partir d’une liste de contrôle préchargée au démarrage et des ancres de projet déclarées uniquement (`0` CodeQL alertes, `405` en cas de modifications).
- **Sortie réseau et limites de dépenses :** Les appels sortants sont désactivés par défaut ; les pics de cloud facultatifs `genie-4` nécessitent `GEMINI_API_KEY` et des limites persistantes `SpendGuard`.

| Contrôle de la confiance et de la vérification | Statut v0.6.0 | Vérification |
|---|---|---|
| Scorecard OpenSSF et bonnes pratiques | 8.2 / 10 · 191% | Scorecard de niveau B (versions signées 9, fuzzing, dépendances épinglées, vulnérabilités, SAST, tests CI, empaquetage 10/10) ; bonnes pratiques #17933 avec 100 % de réussite et 91 % d’argent. |
| Analyse statique (CodeQL) | 0 alerte(s) ouverte(s) | Zéro alerte ouverte pour le serveur, le client, le lecteur, le créateur et les exportations de moteur. |
| Tests unitaires, mathématiques et d’intégration automatisés | Réussite (169/169) | 33 suites Vitest couvrant l’extraction WalkGrid, les créateurs 2.0 glTF, l’invariance de la covariance, 4 cibles de moteur et les contrôles du bac à sable. |
| Fuzzing basé sur les propriétés | Réussite (8 suites) | Suites de test directes rapides couvrant le RLE WalkGrid, les codecs, les transformations, l’accessibilité, tar, zip, les chemins et les RPC secondaires. |
| Seuil de couverture de code V8 | >= 90% / 80% | Seuil CI strict (94,4 % d’instructions, 83,7 % de branches) sur le code partagé, le serveur et les adaptateurs. |
| CSP et WCAG 2.1 AA réels du navigateur | 0 violation(s) (21 audits) | Chromium sans tête et axe-core pour Studio, WalkGrid, Atmosphere, le modal d’exportation du moteur, le lecteur de sous-chemin, et la démo en direct avec 3 pièces. |
| Parité de construction reproductible | REPRODUCIBLE_BUILD_OK | Vérification de la construction multiplateforme pour le client, le lecteur, le serveur et les sorties npm. |
| Dépendances, SAST et attestations | 0 CVE + Immuable | Audit npm racine et du site propre, ESLint + en-têtes SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore et GitHub versions immuables. |
| Éléments Gold multi-organisation OpenSSF | Jalon ouvert | Organisation avec un seul responsable (facteur de risque de 1) ; la procédure pour une gestion par plusieurs responsables est documentée dans GOVERNANCE.md |

Vérifiez chaque version de manière indépendante :

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signalez les vulnérabilités en privé via [GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Démo interactive 3DGS](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, mode Studio et mode Lecture, guide d’exportation multi-moteurs (Godot 4 · Unity 6 · UE5 · glTF), référence CLI/Protocole, architecture, et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
