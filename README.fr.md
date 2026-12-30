<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Studio de mondes vivants et 3DGS explorables — générez des scènes Apache-2.0 sûres pour un usage commercial en local ou sur Colab, peuplez vos environnements avec des figurines 3D ancrées au sol, des accessoires multi-états, des combats tactiques, des dialogues pacifiques, un équipement à 5 emplacements, la mémoire des PNJ, des quêtes, des sauvegardes sécurisées à 4 niveaux et des voix générées hors ligne à <code>-18 LUFS</code>, publiez un lecteur Web autonome HiDPI de <code>26.39 KiB</code> (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Jouer à la démo vivante de The Chapel Threshold →</a>) et exportez des packs figés <code>cw_schema_version: "1.0"</code> pour Godot 4, Unity 6, Unreal Engine 5 et glTF / Blender 5.3.</strong>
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

Créez localement des scènes 3D Gaussian Splatting compatibles avec les environnements commerciaux Apache-2.0 à partir de vidéos ou de photos prises avec un appareil mobile (`facebook/map-anything-apache` + ajustement global optionnel du bundle BSD-3 `pycolmap` + `Brush v0.3.0`, scène unique ou `--batch`) ou sur Google Colab (`bake --colab`), ou importez n’importe quel scan du monde réel `.spz` / `.ply` jusqu’à `256 MiB` avec une compression de streaming automatique `14x` SH0 `.spz` v3. Nivelez et graduez les scènes à 60 images par seconde dans un studio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310` avec `Ctrl+K` saut rapide, annulation/rétablissement en `25` étapes et aperçus en direct de la table tournante à 8 directions), créez ou importez via la ligne de commande (`import-sprite`) des figurines 3D ancrées au sol et des accessoires multi-états `prop-strip` (`<= 128 KiB` bordures RGBA dilatées WebP), créez des rencontres à tour de rôle, des dialogues pacifiques, des configurations d’équipement à 5 emplacements, la disposition/mémoire des PNJ, des objets, des échanges marchands, des quêtes à plusieurs étapes et `-18 LUFS` des voix Kokoro pré-enregistrées hors ligne (`bake-voices`) avec une vérification de l’accessibilité en 5 étapes (`charter-worlds audit`), publiez un lecteur Web autonome léger sans React HiDPI `26.39 KiB` (avec 4 niveaux de sauvegardes sécurisées, une carte de la ville avec déplacement rapide vers les scènes visitées, des commandes de manette de jeu standard, `?` superposition d’aide, WebAudio atténuation ambiante et effets sonores RPG, légendes WCAG 2.1 AA et figurines strictement paresseuses `5.49 KiB` + éléments RPG purement côté navigateur `123.20 KiB`), ou exportez des packs déclencheurs figés additifs `cw_schema_version: "1.0"` pour **Godot 4, Unity 6, Unreal Engine 5 et glTF 2.0 (`KHR_gaussian_splatting`, vérifié dans Blender 5.3.0 natif)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Découvrez la démonstration interactive en direct en 360° Apache-2.0/MIT **[The Chapel Threshold Living Showcase](https://charter-worlds.github.io/charter-worlds/demo/)** dans WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA immuable `f2b1fdbc`), créez une démonstration RPG interactive hors ligne avec `npx charter-worlds init ./my-world --demo --living`, créez une ville de départ multigenre personnalisée avec `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town`, ou créez une simple démonstration sans éléments RPG avec `npx charter-worlds init ./my-world --demo`.*

---

## Fonctionnalités clés

- **Plans de pièces** — Testez les collisions, les points d’inspection et les déclencheurs de portes avant de finaliser le modèle. [Essayez un plan de pièce](site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking) avec `charter-worlds export engine ./my-world --target godot --blockout ./plan.json --out ./pack`.

- **Living Worlds (`v1.2.0`) — Rencontres, combats au tour par tour, cognition des PNJ, équipement à 5 emplacements et présentation de *The Chapel Threshold* :** Créez des rencontres de combat au tour par tour, `pacify-hostile` des échanges pacifiques, une cognition des PNJ respectant les factions et une mémoire limitée des témoins (`attitudeDelta`, `minAttitude`), des configurations d’équipement à 5 emplacements (`effectiveStat()` bonus de vérification des compétences), une récupération par retour en arrière en cas de défaite, des consommables, un marchand `barter-swap`, des quêtes à plusieurs étapes, des figurines tournantes dans 4/8 directions et des éléments 3D à 1 à 8 images (`prop-strip`) (`import-sprite`), et `-18 LUFS` des voix Kokoro préenregistrées pour une utilisation hors ligne (`bake-voices` via un pair optionnel `@mcptoolshop/voice-soundboard-core`). Le navigateur pur `CharterRpgSession` (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`) charge les éléments de manière paresseuse (`123.20 KiB` gz9, `0 B` lors des séquences de jeu) avec l’interface utilisateur WCAG 2.1 AA pour les rencontres et le journal de combat, `Bag (I)` configuration, `Quests (J)`, `Prop Choice`, `Dialogue`, `Saves`, la pilule de disposition, WebAudio les attaques surprises/esquives et 4 niveaux de sauvegardes isolées (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.` codes, aucun accès au stockage lors des séquences de jeu/dans les mondes `ephemeral`).
- **Environnement local et Colab pour la modélisation 3D de pièces et de villes avec licence Apache-2.0 (`--max-splats`, `pycolmap` BA, `--batch` et `--colab`) :** Exécutez en mode ligne de commande uniquement les programmes `charter-worlds doctor --bake [--colab]`, `charter-worlds inspect colmap <dir>` et `charter-worlds bake` (modèle d’une seule pièce ou `--batch <room=dir>`) localement ou via `@mcptoolshop/colab-compute` (partitionnement `T4` / `2x T4`) avec `facebook/map-anything-apache`, un ajustement global optionnel du modèle BSD-3 `pycolmap` (ATE à `1.74–2.56 cm` 360°), un filtrage `OPPOSITE_VIEW_COLLAPSE` et une limitation en trois étapes de la dispersion (`Brush v0.3.0`).
- **256 MiB Streaming `.ply` Compaction et capture consciente `WalkGrid` :** L’ingestion progressive de trames en continu crée des tranches `f_rest_*` à la volée dans le format RUB canonique `.spz` v3 (`~14x` plus petit). Importez les poses COLMAP `images.{bin,txt}` ou `capture.json` pour dériver les `captureEnvelope` limites, créez un frustum-ventilateur d’hémisphère frontal orienté `WalkGrid` qui entre en collision avec un disque de dégagement `0.55 m`, activez le verrouillage souple du cône de lacet du Studio et figez le fichier binaire `cw_schema_version: "1.0"` glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`, `CW_Occupant_*`).
- **Lecteur Web autonome HiDPI `26.39 KiB` et présentation interactive en direct à 360°:** Lecteur `ResizeObserver` basé sur HiDPI WebGL2 (noyau `27,026 B` gz9 `<= 27.5 KiB` ; chargement paresseux des blocs `foley-synth`, `town-map`, `player-help`, `gamepad-input`, `standee-pass` et `rpg-engine` ; `preserveDrawingBuffer: false`) qui peut être exporté vers GitHub Pages ou vers une page itch.io `.zip` (écriture uniquement au format PKZIP) avec `WalkGrid` murs et confinement d’éléments solides (PNJ/objets), compatibilité avec une iframe opaque et sécurisée, pavé tactile mobile `44x44` px, prise en charge de la manette de jeu standard, superposition d’aide pour les commandes `?`, brouillard pour la profondeur de la pièce, éléments de narration et tiroirs RPG sécurisés contre les attaques XSS, `Clues X/Y` compteur, carte SVG de la ville avec brouillard de guerre (`M`) et accès rapide aux pièces visitées, verrouillage du pointeur FPS en option (`L`), préréglages de qualité, liens profonds autorisés `#room=<id>`, effets sonores ambiants dans la pièce avec WebAudio atténuation de la voix et effets sonores RPG, absence de stockage web pour les séquences/mondes `ephemeral`, et repli vers un ancrage 2D.
- **Packs multi-moteurs `cw_schema_version: "1.0"` gelés (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`) :** Exécutez `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` pour générer des points SH0 normalisés (`.spz` v3, COLMAP `.ply` ou `KHR_gaussian_splatting` `.splat.glb` vérifiés et pris en charge nativement dans **Blender 5.3.0**), avec un enregistrement conjoint `room.collision.glb` (`CW_Occupant_*` avec des éléments supplémentaires pour les combats/factions, des états multiples `CW_Hotspot_*` `propMachine` et `prop-strip`, `cw_schema_version: "1.0"`), `world.cw.json` (éléments supplémentaires `propStates[]`, `questsSummary[]`, `equipmentSummary`, `voiceStems[]`), déclarés `sprites/*` et `voices/*`, optionnels `rpg/content-pack.json`, et des déclencheurs d’exécution sans dépendance de plugin (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` et UE5 `import_charter_world.py`).
- **Audit polynomial à 5 étapes (`charter-worlds audit`), licences SPDX et chaîne d’approvisionnement vérifiable :** Vérification statique de l’accessibilité des éléments (pièces, drapeaux, objets, quêtes, propriétés Tarjan-SCC, générateur de nombres aléatoires, combats, WalkGrid-NPC) dans Studio, `charter-worlds audit` et `bundle inspect`. Application des restrictions de licence SPDX `--commercial-only` / `--strip-nc` sur les différents ensembles de données, les joueurs en ligne, les images, les voix et les packs de moteur, le tout soutenu par `13` des dépendances d’exécution strictement permissives (`0` React, et les modules optionnels `@google/genai` et `@mcptoolshop/voice-soundboard-core`), un fichier de verrouillage hors ligne qui fixe les `48` composants de la CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), `@dogfood-lab/atlas@1.29.0` contrôles de limites et `dependency-review.yml` avec hachage SHA.

---

## Démarrage rapide (`$0.00` Studio local, création, lecteur et exportation vers le moteur)

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: import 1/4/8-direction turnaround standees or prop-strip sheets from CLI
charter-worlds import-sprite ./my-world --room chapel-nave --occupant oathbound-sentinel --frames-dir ./sentinel-8dir --license MIT

# Optional: check local Apache-2.0 baking toolchain (or Google Colab T4 / 2x T4 sharded baking)
charter-worlds doctor --bake
charter-worlds doctor --bake --colab --json
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000
charter-worlds bake --batch cloister-courtyard=./courtyard-frames --batch chapel-nave=./nave-frames --data-dir ./my-world --colab --colab-gpu T4 --colab-cap 5.0 --dry-run

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Surface complète de la ligne de commande

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>] [--name <title>] [--force] [--pretty] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>] (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>) | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>] [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake --batch <room=dir> [--batch <room=dir>...] [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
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
  --json                   Emit machine-readable JSON output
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
node scripts/generate-prod-sbom.mjs > /dev/null
node scripts/verify-reproducible-build.mjs
```

---

## Travailleur GPU open source optionnel (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090 / CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **sonde du travailleur** dans la barre supérieure (`GET /api/worker/probe`) dans le studio pour inspecter les `worker.hello` capacités sans perturber l’état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données touchées et non touchées :** Stocke le JSON du monde créé par l’utilisateur, les ancres JPEG, les fichiers `.spz` importés (plafond de `96 MiB`) et les nuages de pièces `.ply` diffusés en flux (plafond binaire LE progressif de `256 MiB`, plafond ASCII de `32 MiB`, limite d’analyse d’en-tête de `16 KiB`, mutex à exécution unique, délai d’expiration de flux de `30 s`), les fichiers de poses COLMAP (plafond de `16 MiB`), les archives `.cwbundle.tgz` (plafond anti-bombe gzip de `256 MiB`, garde tar réservée aux fichiers réguliers, vérification SHA-256), les exports statiques du lecteur Web et multi-moteurs (PKZIP en écriture seule, surface d’analyse ZIP nulle), ainsi que les journaux locaux de dépenses/sessions strictement à l’intérieur de `--data-dir` ou des chemins d’export explicites. Ne collecte **aucune télémétrie**.
- **Confinement du bac à sable d’exécution et isolation des générateurs réservés à la CLI :** Se lie strictement à `127.0.0.1` sauf si `--allow-non-loopback` est fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`). `bake-runner.ts`, `colab-bake.ts`, `sprite-importer.ts` et `voice-baker.ts` sont importés exclusivement par `src/server/cli.ts` (zéro import transitif depuis `studio-server.ts`), rejettent les options commençant par `-` et les liens symboliques, appliquent `realpathSync` + listes blanches de noms d’exécutables, s’exécutent avec `shell: false`, définissent `PYTHONNOUSERSITE=1` et suppriment tous les jetons ambiants des environnements enfants. Studio applique `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), le flux RAM en lecture seule sur liste blanche d’énumération pour `/export/engine.zip`, `GET /api/health` sans secrets, l’environnement sidecar sur liste blanche + blocage de `__proto__` + plafonds de trames LSP, la protection CSRF SHA-256 à temps constant + une CSP stricte (`z.config({ jitless: true })`), ainsi que des charges utiles RLE `WalkGrid` bornées par Zod. Le serveur `play` sert `dist/player/` uniquement depuis une liste blanche préchargée au démarrage et les ancres déclarées du projet (`0` alerte CodeQL, `405` sur les mutations).
- **Sortie réseau, hygiène de la chaîne logistique et plafonds de dépenses :** Les appels sortants sont désactivés par défaut ; les sessions cloud `genie-4` sur activation explicite exigent `GEMINI_API_KEY`, le pair optionnel `@google/genai` et les limites persistantes `SpendGuard`. La rotation des identifiants (`OSPS-BR-07.02`) et la gouvernance SCA/licences (`OSPS-VM-05`) sont documentées dans [SECURITY.md](SECURITY.md) et [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Contrôle de la confiance et de la vérification | v1.2.0 Statut | Vérification |
|---|---|---|
| OpenSSF Meilleures pratiques et base de référence OSPS | #17933 : 100 % de réussite · Argent 98 % | Base de référence OSPS L1 100 % et L2 100 % : Scorecard, dépendances épinglées, fuzzing, vulnérabilités, SAST, tests CI, empaquetage et versions consécutives immuables |
| Analyse statique et carte des limites | 0 CodeQL alertes · 14 parties Atlas | Zéro alerte ouverte CodeQL sur le serveur, le client, le lecteur, les codecs, l’environnement d’exécution RPG, les générateurs et les exportateurs ; vérification @dogfood-lab/atlas 1.29.0 (0 non attribuées) |
| Tests unitaires, mathématiques et d’exécution automatisés | Réussite (590/590 + 30 py) | 86 suites Vitest (zéro jsdom) + 30 tests de référence Python CPU couvrant les itinéraires de Living Showcase, le combat/la cognition/l’équipement/la mémoire, les éléments v0.9.0–v0.12.0 de compatibilité, l’outil CLI d’audit/d’importation de sprites, les exportations de schéma gelé 1.0 et les contrôles de sandbox |
| Fuzzing basé sur les propriétés et tests de charge | Réussite (18 suites + 7 jours de tests de charge) | Suites de vérification directe + daily soak.yml (1 000 charges utiles, analyseur contradictoire DoS et 500 sessions, fuite de mémoire < 32 MiB) sur Living Worlds, codecs, WalkGrid RLE, accessibilité, tar, zip, chemins et RPC secondaire |
| Porte unifiée de couverture du code V8 | >= 90% / 80% | Porte CI stricte (89,61 % d’instructions, 80,65 % de branches, 88,75 % de fonctions, 90,91 % de lignes) sur les modules partagés, serveur, adaptateurs et d’exécution du navigateur/lecteur |
| 3 navigateurs WebGL2 et CI WCAG 2.1 AA | 0 violations (87 audits) | Test avec Playwright WebGL2 et axe-core sur Chromium, Firefox et WebKit (ubuntu-24.04 + soak macos-15) ; 4 exécutions avec stateHash et une iframe sécurisée CW1. Rechargement ; 26,39 KiB, test du composant principal gz9 ; vérification de l’importation native de Blender 5.3.0. |
| Environnement d’exécution permissif et SBOM hors ligne CycloneDX | 13 dépendances permissives · 48 nœuds SBOM | Environnement d’exécution purement MIT/Apache-2.0 (0 React, 0 @google/genai, 0 voice-soundboard-core) ; scripts/generate-prod-sbom.mjs, THIRD_PARTY_NOTICES.md, SHA-pinned dependency-review.yml avec des dépendances épinglées |
| Build reproductible et attestations | REPRODUCIBLE_BUILD_OK | Parité de build multiplateforme sur le client, le lecteur, le serveur et npm pack ; Node 24 OIDC, provenance Sigstore, SHA256SUMS et GitHub, versions immuables |
| Éléments Gold multi-organisation OpenSSF | Jalon ouvert | Organisation à un seul mainteneur (facteur de bus 1) ; chemin multi-mainteneur documenté dans GOVERNANCE.md |

Vérifiez indépendamment toute version :

```bash
npm audit signatures
gh attestation verify charter-worlds-1.2.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signalez les vulnérabilités en privé via [GitHub Avis de sécurité](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Démo 3DGS Live Dual-360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Page d’accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, mode Studio et mode lecture, création locale de salles Apache-2.0, guide d’exportation multi-moteurs (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), référence CLI/protocole, architecture et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Avis tiers](THIRD_PARTY_NOTICES.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
