<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Estudio de mundos vivos y 3DGS transitables — hornea salas Apache-2.0 seguras para uso comercial localmente o en Colab, puebla escenas con figuras 3D ancladas al suelo, objetos multiestado, combate táctico, negociación pacífica, equipo de 5 espacios, memoria de NPC, misiones, guardado en sandbox de 4 niveles y voces horneadas sin conexión a <code>-18 LUFS</code>, publica un reproductor web independiente HiDPI de <code>26.39 KiB</code> (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Jugar a la demo viva de The Chapel Threshold →</a>) y exporta paquetes congelados <code>cw_schema_version: "1.0"</code> para Godot 4, Unity 6, Unreal Engine 5 y glTF / Blender 5.3.</strong>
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

Hornea localmente entornos 3D Gaussian Splatting seguros para uso comercial y compatibles con Apache-2.0 a partir de vídeos o fotos tomadas con un dispositivo móvil (`facebook/map-anything-apache` + ajuste global opcional del paquete BSD-3 `pycolmap` + `Brush v0.3.0`, entorno de una sola habitación o `--batch`) o en Google Colab (`bake --colab`), o importa cualquier escaneo del mundo real `.spz` / `.ply` de hasta `256 MiB` con compactación de transmisión automática `14x` SH0 `.spz` v3. Nivela y califica los entornos a 60 FPS en un estudio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310` con `Ctrl+K` salto rápido, deshacer/rehacer en `25` pasos y vistas previas en vivo de una plataforma giratoria de 8 direcciones), crea o importa a través de la línea de comandos (`import-sprite`) soportes de personajes 3D anclados al suelo y objetos `prop-strip` con múltiples estados (`<= 128 KiB` con borde RGBA directo y dilatado WebP), crea encuentros por turnos, diálogos pacíficos, configuraciones de equipo de 5 espacios, disposición/memoria de NPC, objetos, intercambio de comerciantes, misiones por etapas y `-18 LUFS` archivos de voz de Kokoro horneados sin conexión (`bake-voices`) con auditoría de accesibilidad de 5 pasos (`charter-worlds audit`), publica un reproductor web independiente y ligero sin React HiDPI `26.39 KiB` (con 4 niveles de almacenamiento en sandbox, mapa de la ciudad con viaje rápido a las habitaciones visitadas, controles estándar de gamepad, `?` superposición de ayuda, WebAudio atenuación ambiental y efectos de sonido de RPG, subtítulos WCAG 2.1 AA y soportes estrictamente "lazy" `5.49 KiB` + `123.20 KiB` y fragmentos de RPG puros para el navegador), o exporta paquetes congelados aditivos `cw_schema_version: "1.0"` con disparadores para **Godot 4, Unity 6, Unreal Engine 5 y glTF 2.0 (`KHR_gaussian_splatting`, verificado en Blender 5.3.0 nativo)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Juega la demostración interactiva dual de 360° Apache-2.0/MIT **[The Chapel Threshold Living Showcase](https://charter-worlds.github.io/charter-worlds/demo/)** en WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA inmutable `f2b1fdbc`), crea una demostración de RPG interactivo sin conexión con `npx charter-worlds init ./my-world --demo --living`, crea un entorno inicial curado con múltiples géneros con `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town` o crea una demostración pura sin elementos de RPG con `npx charter-worlds init ./my-world --demo`.*

---

## Capacidades clave

- **Planos de las habitaciones**: pruebe la detección de colisiones, los puntos de inspección y los activadores de las puertas antes de renderizar. [Pruebe un plano de habitación](site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking) con `charter-worlds export engine ./my-world --target godot --blockout ./plan.json --out ./pack`.

- **Mundos Vivos (`v1.2.0`) — Encuentros, combate por turnos, cognición de PNJ, equipo de 5 ranuras y demostración *The Chapel Threshold*:** Crea encuentros de combate por turnos, parlamento pacífico `pacify-hostile`, cognición de PNJ segura por facciones y memoria acotada de testigos (`attitudeDelta`, `minAttitude`), configuraciones de equipo de 5 ranuras (bonificaciones de prueba de habilidad con `effectiveStat()`), recuperación por rebobinado tras derrota, consumibles, trueque con mercaderes `barter-swap`, misiones de múltiples etapas, figuras 3D giratorias de 1/4/8 direcciones y accesorios 3D `prop-strip` de 1–8 fotogramas (`import-sprite`), además de voces Kokoro preprocesadas sin conexión a `-18 LUFS` (`bake-voices` mediante el par opcional `@mcptoolshop/voice-soundboard-core`). `CharterRpgSession` puro para navegador (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`) se carga de forma diferida (`123.20 KiB` gz9, `0 B` en recorridos puros) con HUD de encuentros WCAG 2.1 AA + registro de combate, inventario `Bag (I)`, `Quests (J)`, `Prop Choice`, `Dialogue`, `Saves`, indicador de disposición, efectos y atenuación WebAudio, y guardados en sandbox de 4 niveles (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> códigos `CW1.`, sin accesos a almacenamiento en recorridos o mundos `ephemeral`).
- **Horneado local y en Colab de salas y pueblos Apache-2.0 (`--max-splats`, BA con `pycolmap`, `--batch` y `--colab`):** Ejecuta exclusivamente por CLI `charter-worlds doctor --bake [--colab]`, `charter-worlds inspect colmap <dir>` y `charter-worlds bake` (sala individual o `--batch <room=dir>`) en local o mediante `@mcptoolshop/colab-compute` (fragmentación `T4` / `2x T4`) con `facebook/map-anything-apache`, ajuste global de haces BSD-3 opcional con `pycolmap` (`1.74–2.56 cm` ATE 360°), control `OPPOSITE_VIEW_COLLAPSE` y límite de splats en 3 pasos (`Brush v0.3.0`).
- **Compactación en streaming de `.ply` de 256 MiB y `WalkGrid` consciente de la captura:** La ingesta progresiva por bloques elimina `f_rest_*` al vuelo hacia `.spz` v3 RUB canónico (`~14x` más pequeño). Importa poses COLMAP `images.{bin,txt}` o `capture.json` para derivar límites `captureEnvelope`, colisión `WalkGrid` en abanico de frustum del hemisferio frontal con disco de despeje inicial de `0.55 m`, bloqueo suave de cono de guiñada en Studio y `room.collision.glb` glTF 2.0 binario congelado con `cw_schema_version: "1.0"` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`, `CW_Occupant_*`).
- **Reproductor Web independiente HiDPI de `26.39 KiB` y demostración viva dual de 360°:** El reproductor WebGL2 HiDPI guiado por `ResizeObserver` (núcleo de `27,026 B` gz9 `<= 27.5 KiB`; fragmentos diferidos `foley-synth`, `town-map`, `player-help`, `gamepad-input`, `standee-pass` y `rpg-engine`; `preserveDrawingBuffer: false`) exporta a GitHub Pages o a un `.zip` para itch.io (PKZIP de solo escritura) con contención de muros `WalkGrid` y PNJ/objetos sólidos, compatibilidad con iframes aislados opacos, panel táctil móvil de `44x44` px, soporte para mando estándar (Gamepad), superposición de ayuda de controles `?`, niebla de profundidad por sala, paneles de historia y RPG seguros frente a XSS, contador `Clues X/Y`, mapa SVG con niebla de guerra (`M`) y viaje rápido a salas visitadas, bloqueo opcional de puntero FPS (`L`), ajustes de calidad, enlaces profundos `#room=<id>` permitidos, Foley acústico con atenuación de voz WebAudio y efectos RPG, cero almacenamiento web en mundos de recorrido/`ephemeral`, y respaldo de anclaje 2D.
- **Paquetes multimotor congelados `cw_schema_version: "1.0"` (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Ejecuta `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` para emitir splats SH0 normalizados (`.spz` v3, `.ply` COLMAP o `.splat.glb` `KHR_gaussian_splatting` ratificado y verificado de forma nativa en **Blender 5.3.0**), `room.collision.glb` corregistrado (`CW_Occupant_*` con extras aditivos de combate/facción, `CW_Hotspot_*` multiestado con `propMachine` y `prop-strip`, `cw_schema_version: "1.0"`), `world.cw.json` (`propStates[]`, `questsSummary[]`, `equipmentSummary` y `voiceStems[]` aditivos), `sprites/*` y `voices/*` declarados, `rpg/content-pack.json` opcional y disparadores en tiempo de ejecución sin complementos externos (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e `import_charter_world.py` para UE5).
- **Auditoría polinómica de 5 pasadas (`charter-worlds audit`), controles SPDX y cadena de suministro verificable:** Verifica estáticamente la alcanzabilidad de salas, banderas, retículas de objetos, misiones, sumideros Tarjan-SCC de accesorios, RNG, combate y bloqueo WalkGrid-NPC en Studio, `charter-worlds audit` y `bundle inspect`; aplica controles de licencia SPDX `--commercial-only` / `--strip-nc` en paquetes, reproductores web, sprites, voces y exportaciones de motor, respaldado por `13` dependencias de ejecución estrictamente permisivas (`0` React, pares opcionales `@google/genai` y `@mcptoolshop/voice-soundboard-core`), un SBOM CycloneDX sin conexión de `48` componentes fijado al lockfile (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), verificaciones de límites con `@dogfood-lab/atlas@1.29.0` y `dependency-review.yml` fijado por SHA.

---

## Inicio rápido (`$0.00` estudio local, horneado, reproductor y exportación de motor)

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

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

### Superficie completa de la CLI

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

### Compila, verifica y audita desde el código fuente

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

## Trabajador GPU de código abierto opcional (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090 / CUDA locales o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utiliza la **sonda del trabajador** en la barra superior (`GET /api/worker/probe`) dentro del estudio para inspeccionar `worker.hello` capacidades sin interrumpir el estado actual de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos modificados frente a datos no modificados:** Almacena el JSON del mundo creado por el usuario, los puntos de referencia JPEG, los archivos `.spz` cargados (límite de `96 MiB`), y los datos de la sala transmitidos `.ply` (límite de `256 MiB` para el formato binario progresivo en formato little-endian, límite de `32 MiB` para el formato ASCII, límite de `16 KiB` para el análisis del encabezado, mutex de un solo uso, límite de `30 s` para el tiempo de espera de la transmisión), los archivos de pose de COLMAP (límite de `16 MiB`), los archivos `.cwbundle.tgz` (límite de `256 MiB` para la protección contra ataques de compresión gzip, protección para archivos tar que solo contengan archivos regulares, límite de SHA-256 para la verificación), el reproductor web estático y las exportaciones de múltiples motores (solo escritura en formato PKZIP, superficie cero para el analizador ZIP), y los registros locales de gastos/sesiones, estrictamente dentro de `--data-dir` o en rutas de exportación explícitas. No recopila **ningún dato de telemetría**.
- **Contención en un entorno aislado en tiempo de ejecución y aislamiento del proceso de compilación mediante solo la interfaz de línea de comandos:** Se limita estrictamente a `127.0.0.1` a menos que se proporcione `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`). `bake-runner.ts`, `colab-bake.ts`, `sprite-importer.ts` y `voice-baker.ts` se importan exclusivamente mediante `src/server/cli.ts` (cero importaciones transitivas desde `studio-server.ts`), se rechazan las opciones `-` iniciales y los enlaces simbólicos, se aplican las listas de permisos de `realpathSync` + nombres de archivo ejecutables, se ejecuta con `shell: false`, se establece `PYTHONNOUSERSITE=1` y se eliminan todos los tokens ambientales de los entornos secundarios. Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), transmisión de RAM de solo lectura con una lista de permisos enumerada en `/export/engine.zip`, `GET /api/health` sin secretos, lista de permisos del entorno secundario + bloqueo `__proto__` + límites del marco LSP, SHA-256 seguro contra manipulaciones CSRF + CSP estricto (`z.config({ jitless: true })`) y cargas útiles RLE limitadas por Zod `WalkGrid`. El servidor `play` sirve `dist/player/` desde una lista de permisos precargada al inicio y solo desde los puntos de anclaje del proyecto declarados (`0` CodeQL alertas, `405` en las modificaciones).
- **Salida de red, medidas de seguridad en la cadena de suministro y límites de gasto:** Las llamadas salientes están desactivadas por defecto; para habilitar las ráfagas de tráfico en la nube `genie-4`, se requiere `GEMINI_API_KEY`, el par opcional `@google/genai` y límites persistentes `SpendGuard`. La rotación de credenciales (`OSPS-BR-07.02`) y la gestión de SCA/licencias (`OSPS-VM-05`) se documentan en [SECURITY.md](SECURITY.md) y [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Control de confianza y verificación | v1.2.0 Estado | Verificación |
|---|---|---|
| OpenSSF Mejores prácticas y línea de base de OSPS | #17933: Aprobado al 100 % · Plata 98 % | Línea de base de OSPS L1 100 % y L2 100 %; Puntuación: dependencias fijas, pruebas de fuzzing, vulnerabilidades, SAST, pruebas de CI, empaquetado y lanzamientos inmutables consecutivos |
| Análisis estático y mapa de límites | 0 CodeQL alertas · 14 partes de Atlas | Cero alertas abiertas de CodeQL en el servidor, el cliente, el reproductor, los códecs, el entorno de ejecución de RPG, los compiladores y los exportadores; comprobación de @dogfood-lab/atlas 1.29.0 (0 sin asignar) |
| Pruebas automatizadas unitarias, matemáticas y de tiempo de ejecución | Aprobado (590/590 + 30 py) | 86 suites de Vitest (cero jsdom) + 30 pruebas de referencia de CPU de Python que cubren las rutas de Living Showcase, combate/cognición/equipo/memoria, casos de prueba de compatibilidad v0.9.0–v0.12.0, CLI/Protocolo de auditoría/importación de sprites, exportaciones de esquema congelado 1.0 y controles de entorno aislado. |
| Pruebas de fuzzing basadas en propiedades y pruebas de carga | Aprobado (18 suites + 7 días de prueba de carga) | Suites de pruebas rápidas directas + daily soak.yml (1,000 cargas útiles de analizador adversarial DoS y prueba de carga de fugas de memoria de 500 sesiones < 32 MiB) en Living Worlds, códecs, WalkGrid RLE, alcance, tar, zip, rutas y RPC secundario. |
| Puerta de cobertura de código unificada V8 | >= 90% / 80% | Puerta de CI estricta (89,61 % de sentencias, 80,65 % de ramas, 88,75 % de funciones, 90,91 % de líneas) en los módulos compartidos, del servidor, de los adaptadores y del entorno de ejecución del navegador/reproductor. |
| 3 navegadores WebGL2 y CI WCAG 2.1 AA | 0 violaciones (87 auditorías) | Playwright WebGL2 + axe-core en Chromium, Firefox y WebKit (ubuntu-24.04 + soak en macos-15); 4 entornos de ejecución stateHash + iframe aislado CW1. Recargar; 26,39 KiB, reproductor principal gz9; importación nativa de Blender 5.3.0 verificada. |
| Entorno de ejecución permisivo y SBOM offline CycloneDX | 13 dependencias permisivas · 48 nodos SBOM | Entorno de ejecución puramente MIT/Apache-2.0 (0 React, 0 @google/genai, 0 voice-soundboard-core); scripts/generate-prod-sbom.mjs, THIRD_PARTY_NOTICES.md y dependency-review.yml con dependencias fijas. |
| Compilación reproducible y atestaciones | REPRODUCIBLE_BUILD_OK | Paridad de compilación multiplataforma en el cliente, el reproductor, el servidor y npm pack; Node 24 OIDC, Sigstore provenance, SHA256SUMS y GitHub Lanzamientos inmutables |
| Elementos Gold multi-organización OpenSSF | Hito abierto | Organización de un solo mantenedor (factor de bus 1); ruta de múltiples mantenedores documentada en GOVERNANCE.md |

Verifique cualquier versión de forma independiente:

```bash
npm audit signatures
gh attestation verify charter-worlds-1.2.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informe las vulnerabilidades de forma privada a través de [Asesoramientos de seguridad de GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Demo 3DGS dual en vivo de 360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, modo Studio y de reproducción, creación local de salas Apache-2.0, guía de exportación multi-motor (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), referencia de CLI/protocolo, arquitectura y matriz de seguridad y confianza.
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Avisos de terceros](THIRD_PARTY_NOTICES.md)** · **[Guía de contribución](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
