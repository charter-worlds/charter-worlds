<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, place walkable 3D doorways &amp; inspectable hotspots with soft-lock auditing, publish a <code>23.8 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

Importez n'importe quel scan 3D Gaussian Splatting du monde réel (`.spz` / `.ply`), ajustez et redimensionnez-le de manière non destructive à 60 images par seconde dans un environnement `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), connectez les pièces avec des portails 3D de portes praticables et inspectez les points d'intérêt/indicateurs 3D vérifiables par un audit monotone **Town Audit**, publiez un lecteur Web autonome `23.8 kB` compressé sans dépendances React (avec une carte SVG de la ville, un pointeur-lock FPS facultatif, des préréglages de qualité, des `#room=` liens profonds et des effets sonores d'ambiance), ou essayez la **[Démo interactive en direct avec 3 pièces](https://charter-worlds.github.io/charter-worlds/demo/)** directement dans votre navigateur.

---

## Fonctionnalités clés

- **Normalisation universelle des scans 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`) :** Préréglages de coordonnées non destructifs `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) et `z-up` (Blender / Nerfstudio) avec curseurs en direct à 60 FPS (tangage/lacet/roulis/échelle/décalage), compensation alpha Mip-Splatting `FLAG_ANTIALIASED` de Niantic SPZ, co-transformation rigide `ΔM` gardant les portails alignés sur la géométrie, et `[Auto-Center & Floor]` résistant aux points flottants.
- **Portails 3D, points d'intérêt interactifs et audit Town Audit à point fixe :** Placez `portalAnchors[exitId]` et `hotspotAnchors[interactableId]` par pièce au-dessus des splats WebGL2 à 60–120 FPS (`PortalOverlayController` + hystérésis `PortalTriggerGuard` avec zone morte `1.20 m` sur porte verrouillée et départage du réticule), reliez des indicateurs booléens de découverte (`setsFlag` / `requiresFlag` / `lockedMessage`), et détectez statiquement les pièces inaccessibles, indicateurs manquants ou blocages circulaires grâce à l'audit monotone à point fixe (`src/shared/town-audit.ts`, **Town Audit** dans Studio et `bundle inspect`).
- **Lecteur Web autonome immersif `23.8 kB` sans React (`init --demo`, `play`, `export player`) :** Exportez n'importe quelle ville en dossier statique compressé `23.8 kB` (`base: './'`) ou archive `.zip` itch.io à `index.html` racine (PKZIP en écriture seule) avec cartes de récit sûres contre XSS (`textContent` uniquement), compteur de découverte `Clues X/Y`, carte SVG de la ville avec brouillard de guerre (`M`), mode `[FPS Look (L)]` facultatif avec réticule central `[E]`, préréglages de qualité `64k`/`262k`/`524k`, liens profonds `#room=<id>` sur liste blanche, profils acoustiques de salle, bouton `[Reset]` en mémoire (zéro stockage web) et repli sur image 2D — ou générez immédiatement la démo MIT à 3 pièces avec `charter-worlds init ./my-world --demo`.
- **Bundles `.cwbundle.tgz` portables et provenance de licence SPDX :** Archives POSIX `ustar` déterministes vérifiables via `tar -tzf` ou `charter-worlds bundle inspect`, contrôle SHA-256 par fichier, panneau **Town Audit** de Studio, badges honnêtes `NC — Non-Commercial` / `Commercial OK`, et application de `--commercial-only` / `--strip-nc` sur les bundles et exports Web Player.
- **Modèles de monde open-source, ancres hybrides à 4 niveaux et mode de jeu `@ai-rpg-engine/sidecar` :** Diffusez les modèles Apache-2.0 `Zing-0.5` ou `Iris-5B` via la boucle locale `ws://127.0.0.1:8090` (ou répétez avec le stub hors ligne `$0/s` et l'option `genie-4` plafonnée par `SpendGuard`), épinglez des ancres JPEG 16:9 `<= 44 KB`, importez `.wfproject.json` sans destruction, et jouez des sessions RPG déterministes `@ai-rpg-engine/sidecar` avec des packs de contenu canoniques `sha256:`.

---

## Démarrage rapide (Studio et lecteur `$0.00` locaux)

Nécessite **Node.js `>= 22.0.0`** (testé sur Linux, macOS et Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, zero external downloads)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, reachability audit, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### Interface de ligne de commande complète

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

## Module de travail GPU open source facultatif (`ws://127.0.0.1:8090`)

Pour les GPU RTX 5090 / CUDA locaux ou les tunnels SSH Colab (`Python >= 3.11`) :

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilisez la **sonde du travailleur** dans la barre supérieure (`GET /api/worker/probe`) dans Studio pour inspecter les `worker.hello` capacités sans perturber l'état actuel du GPU.

---

## Sécurité, modèle de menace et matrice de confiance

- **Données touchées par rapport aux données non touchées :** Stocke le JSON du monde créé par l'utilisateur, les ancres JPEG, les splats de pièces téléchargés `.spz`/`.ply` (`96 MiB` / `10M` Gaussian cap), les archives `.cwbundle.tgz` (limite `256 MiB` gzip-bomb, protection tar uniquement pour les fichiers réguliers, vérification SHA-256), les exports du lecteur Web statique (écriture uniquement PKZIP, surface zéro du parseur ZIP) et les registres de dépenses/sessions locaux strictement dans `--data-dir` / les cibles d'exportation explicites. Collecte **zéro télémétrie**.
- **Confinement du bac à sable d'exécution :** Se lie strictement à `127.0.0.1`, sauf si `--allow-non-loopback` est fourni (`PERM_NON_LOOPBACK_HOST`, sortie `1`). Studio utilise `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), une liste blanche `buildSafeSubprocessEnv()` + `__proto__` de blocage + des limites `8 KiB`/`16 MiB` LSP et une vérification de sécurité temporelle SHA-256 CSRF + CSP strict (`z.config({ jitless: true })`). Le serveur `play` sert `dist/player/` à partir d'une liste blanche préchargée au démarrage `Map` et uniquement des ancres de projet déclarées (`0` CodeQL alertes, `405` en cas de modifications).
- **Sortie réseau et limites de dépenses :** Les appels sortants sont désactivés par défaut ; les activations facultatives `genie-4` nécessitent des limites `GEMINI_API_KEY` et persistantes `SpendGuard`.

| Contrôle de la confiance et de la vérification | Statut `v0.5.0` | Vérification |
|---|---|---|
| **Score et meilleures pratiques OpenSSF** | **`8.2 / 10`** · **`191%`** | Score de niveau B (`Signed-Releases: 9`, `Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging` : `10/10`) ; `#17933` `100%` Réussi / **`91%` Argent** |
| **Static analysis (CodeQL)** | **`0` alertes ouvertes** | `js/polynomial-redos` (`slugifyId`) et `js/stack-trace-exposure` (`studio-server.ts`) corrigées ; `init` strictement en mode CLI uniquement |
| **Tests de sécurité du bac à sable d'exécution et de l'accessibilité** | Réussi (`143/143`) | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | Réussi (`7` suites) | Suites directes `fast-check` (`test/fuzz/*.fuzz.test.ts`, `parseSafeRoomHash` fuzzing + hebdomadaires `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Porte d'entrée CI stricte (`94.3%` instructions / `83.7%` branches) sur `src/{shared,server,adapters}/**/*.ts` |
| **CSP et WCAG 2.1 AA réels** | `0` violations (`18` audits) | Chromium sans interface graphique + `@axe-core/playwright`, intégré à Studio, portails 3D, lecteur de sous-chemin, ET visite complète en 3D de `/charter-worlds/demo/` (trois pièces). |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` dans `dist/client`, `dist/player`, `dist/server` et `npm pack` |
| **Dépendances, SAST et attestations** | `0` CVE + Immuable | `npm audit` (racine + `site/`), ESLint + SPDX, Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub versions immuables |
| **Éléments d'or multi-organisation OpenSSF** | Jalon ouvert | Organisation à un seul mainteneur (`bus factor = 1`) ; chemin multi-mainteneur divulgué ouvertement dans [GOVERNANCE.md](GOVERNANCE.md) |

Vérifiez indépendamment n'importe quelle version :

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Signalez les vulnérabilités en privé via [GitHub Avis de sécurité](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consultez [SECURITY.md](SECURITY.md).

---

## Documentation

- **[Démo 3DGS interactive en direct](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Page d'accueil](https://charter-worlds.github.io/charter-worlds/)**
- **[Manuel Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Premiers pas, mode Studio et mode de jeu, référence CLI/protocole, architecture et matrice de sécurité et de confiance
- **[Gouvernance](GOVERNANCE.md)** · **[Feuille de route](ROADMAP.md)** · **[Guide de contribution](CONTRIBUTING.md)** · **[Code de conduite](CODE_OF_CONDUCT.md)** · **[Journal des modifications](CHANGELOG.md)**

---

## Licence

MIT — voir [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
