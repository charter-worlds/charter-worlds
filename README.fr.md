<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake Apache-2.0 rooms locally in under 60 s, stream-compact <code>.ply</code> scans up to 256 MiB (14x smaller <code>.spz</code> v3), extract capture-aware 10 cm collision, publish a <code>27 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

Créez localement des scènes 3D Gaussian Splatting compatibles avec un usage commercial (Apache 2.0) à partir de vidéos ou de photos prises avec un appareil mobile (`facebook/map-anything-apache` + `Brush v0.3.0`), ou importez n’importe quel scan du monde réel `.spz` / `.ply` jusqu’à `256 MiB` avec une compression de streaming automatique `14x` SH0 `.spz` v3. Ajustez et classez les scènes à 60 images par seconde dans un studio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), importez les poses COLMAP pour une détection d’obstacles de 10 cm avec prise en compte de la géométrie (`WalkGrid` + binaire glTF 2.0 `room.collision.glb`), connectez les scènes avec des portails de porte 3D et des points d’intérêt inspectables vérifiés par un audit **Town Audit**, publiez un lecteur Web autonome sans dépendance React `27.0 kB` avec prise en charge tactile mobile, ou exportez des packs jouables avec des déclencheurs pour **Godot 4, Unity 6, Unreal Engine 5 et glTF 2.0 (`KHR_gaussian_splatting`)**. Essayez la **[Démo interactive de 3 scènes](https://charter-worlds.github.io/charter-worlds/demo/)** directement dans votre navigateur.

---

## Fonctionnalités clés

- **Cuisson locale Apache-2.0 et contrôle de santé des poses COLMAP :** Exécutez uniquement en CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` et `charter-worlds bake <framesDir|clip.mp4> --room <id>` pour reconstruire des scènes SH0 commercialement propres en moins de 60 secondes avec `facebook/map-anything-apache` + `Brush v0.3.0`, filtrage automatique `OPPOSITE_VIEW_COLLAPSE` et zéro surface de sous-processus HTTP dans Studio.
- **Compactage en streaming `.ply` 256 MiB et `WalkGrid` sensible à la capture :** L’ingestion par tranches progressives retire `f_rest_*` à la volée vers un `.spz` v3 RUB canonique (`~14x` plus léger). Importez des poses COLMAP `images.{bin,txt}` ou `capture.json` pour dériver `captureEnvelope`, des collisions `WalkGrid` en éventail de frustum orienté hémisphère avant avec disque libre d’apparition de `0.55 m`, un verrouillage souple du cône de lacet dans Studio et un `room.collision.glb` glTF 2.0 binaire déterministe (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Scripts d’exécution multi-moteurs jouables (`Web · Godot 4 · Unity 6 · UE5 · glTF`) :** Lancez `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (ou exportez depuis Studio) pour émettre des splats normalisés SH0 honnêtes (`.spz` v3, `.ply` COLMAP ou `.splat.glb` ratifié `KHR_gaussian_splatting`), `room.collision.glb` co-enregistré, `world.cw.json` et des scripts de déclencheurs compilables sans aucun import de plugin tiers (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` et `import_charter_world.py` UE5 générant `PlayerStart` + acteurs `TriggerBox` balisés).
- **Brouillard de profondeur shader, étalonnage, recadrage AABB et normalisation de scan :** Préréglages de coordonnées non destructifs `opengl-y-up`, `opencv-y-down` et `z-up`, compensation alpha Mip-Splatting `FLAG_ANTIALIASED` Niantic SPZ, exposition compatible alpha prémultiplié, teinte RVB, brouillard de profondeur exponentiel, boîtes de recadrage AABB en espace monde, co-transformations rigides des portails/points d’intérêt/`captureEnvelope` et `[Auto-Center & Floor]`.
- **Lecteur Web autonome immersif de `27.0 kB` sans React (`init --demo`, `play`, `export player`) :** Exportez n’importe quelle ville vers GitHub Pages ou un `.zip` itch.io (PKZIP écriture seule) avec confinement mural `WalkGrid`, pavé tactile mobile `44x44` px, brouillard de profondeur par salle, fiches de lore protégées XSS, compteur `Clues X/Y`, carte SVG avec brouillard de guerre (`M`), verrouillage de pointeur FPS optionnel (`L`) + réticule `[E]`, préréglages `64k`/`262k`/`524k`, liens profonds filtrés `#room=<id>`, bruitages acoustiques par salle, zéro stockage web et repli d’ancrage 2D.
- **Portails 3D, points d’intérêt, Town Audit à point fixe et paquets portables :** Reliez des indicateurs de découverte (`setsFlag` / `requiresFlag` / `lockedMessage`), détectez statiquement les salles inaccessibles ou blocages doux via **Town Audit** et `bundle inspect`, appliquez les contrôles de licence SPDX `--commercial-only` / `--strip-nc` sur les paquets, lecteurs Web et packs moteurs, ou diffusez des modèles de monde open source (`Zing-0.5` / `Iris-5B`) et le mode jeu `@ai-rpg-engine/sidecar`.

---

## Démarrage rapide (`$0.00` Studio local, création, lecteur et exportation vers un moteur)

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a room from video or photos
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset fast-5k

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Surface CLI complète

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--dry-run] [--force-collapse] [--json]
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

## Worker GPU open source optionnel (`ws://127.0.0.1:8090`)

Pour les GPU locaux RTX 5090 / CUDA ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **sonde Worker** dans la barre supérieure (`GET /api/worker/probe`) dans le studio pour inspecter les capacités `worker.hello` sans perturber l’état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données traitées vs. non traitées :** Stocke le JSON du monde créé par l’utilisateur, les ancres JPEG, les éléments téléchargés `.spz` (limite `96 MiB`) et les splats de scène diffusés `.ply` (limite `256 MiB` progressive-slab binaire-LE, limite `32 MiB` ASCII, limite `16 KiB` d’analyse de l’en-tête, mutex à exécution unique, limite de temps d’attente du flux `30 s`), les fichiers de pose COLMAP (limite `16 MiB`), les archives `.cwbundle.tgz` (limite `256 MiB` de la bombe gzip, protection par fichier régulier uniquement, vérification SHA-256), le lecteur Web statique et les exportations multi-moteurs (écriture uniquement PKZIP, aucune surface d’analyse ZIP) et les registres de dépenses/sessions locaux strictement dans `--data-dir` ou les chemins d’exportation explicites. Collecte **zéro télémétrie**.
- **Confinement du sandbox d’exécution et isolation du créateur CLI :** Se lie strictement à `127.0.0.1` sauf si `--allow-non-loopback` est fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`). `src/server/bake-runner.ts` est importé exclusivement par `src/server/cli.ts` (zéro importation transitive depuis `studio-server.ts`), rejette les indicateurs principaux `-` et les liens symboliques, applique les listes d’autorisation `realpathSync` + des noms de fichiers exécutables, s’exécute avec `shell: false`, définit `PYTHONNOUSERSITE=1` et supprime tous les jetons ambiants des environnements enfants. Le studio applique `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), le streaming en RAM en lecture seule énuméré et autorisé sur `/export/engine.zip`, l’environnement secondaire autorisé + le blocage `__proto__` + les limites de trame LSP, le CSRF sécurisé dans le temps SHA-256 et le CSP strict (`z.config({ jitless: true })`) et les charges utiles RLE limitées par Zod `WalkGrid`. Le serveur `play` sert `dist/player/` à partir d’une liste d’autorisation préchargée au démarrage et des ancres de projet déclarées uniquement (alertes `0` CodeQL, `405` en cas de modifications).
- **Sortie réseau et limites de dépenses :** Les appels sortants sont désactivés par défaut ; les activations `genie-4` cloud nécessitent des limites `GEMINI_API_KEY` et persistantes `SpendGuard`.

| Contrôle de la confiance et de la vérification | Statut v0.7.0 | Vérification |
|---|---|---|
| Scorecard OpenSSF et meilleures pratiques | 8.2 / 10 · 191% | Scorecard de niveau B (Versions signées 9, Fuzzing, Dépendances fixées, Vulnérabilités, SAST, Tests CI, Packaging 10/10) ; Meilleures pratiques #17933 avec 100 % de réussite et 91 % d’argent |
| Analyse statique (CodeQL) | 0 alertes ouvertes | Zéro alerte ouverte pour le serveur, le client, le lecteur, l’ingestion de streaming, la porte COLMAP, le créateur CLI et les exportations de moteur |
| Tests unitaires, mathématiques et d’intégration automatisés | Réussite (195/195) | 37 suites Vitest couvrant l’ingestion de .ply en streaming, captureEnvelope, la validation COLMAP, l’isolation du créateur CLI, WalkGrid, glTF 2.0, 4 cibles de moteur + le glue d’exécution et les contrôles du sandbox |
| Fuzzing basé sur les propriétés | Réussite (9 suites) | Suites de vérification directe couvrant le RLE WalkGrid, les codecs, les transformations, l’accessibilité, tar, zip, les chemins et les RPC secondaires |
| V8 : seuil de couverture du code | >= 90% / 80% | Seuil strict pour l’intégration continue (92,6 % des instructions, 81,5 % des branches) pour le code partagé, le code du serveur et le code de l’adaptateur |
| CSP et WCAG 2.1 AA réels pour les navigateurs | 0 violations (23 audits) | Chromium en mode sans interface graphique et axe-core pour Studio, l’importation de pose COLMAP, WalkGrid, Atmosphere, la fenêtre modale d’exportation du moteur, le sous-chemin Player et la démonstration en direct avec 3 pièces |
| Reproductibilité des builds | REPRODUCIBLE_BUILD_OK | Vérification des builds multiplateformes pour le client, le lecteur, le serveur et les sorties npm |
| Dépendances, SAST et attestations | 0 CVE + immuabilité | Audit npm propre pour la racine et le site, ESLint + en-têtes SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore et GitHub versions immuables |
| Éléments OpenSSF Gold pour plusieurs organisations | Jalon ouvert | Organisation avec un seul responsable (facteur de risque de 1) ; processus avec plusieurs responsables documenté dans GOVERNANCE.md |

Vérifier indépendamment chaque version :

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signaler les vulnérabilités en privé via [GitHub Avis de sécurité](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulter [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Démo 3DGS interactive en direct](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, Studio et mode de lecture, création locale de pièces Apache-2.0, guide d’exportation multi-moteur (Godot 4 · Unity 6 · UE5 · glTF), référence CLI/protocole, architecture et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
