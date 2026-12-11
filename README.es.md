<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Hornea localmente salas 3D Gaussian Splatting seguras para uso comercial con Apache 2.0 a partir de vídeos o fotos tomadas con un dispositivo móvil (`facebook/map-anything-apache` + ajuste opcional del paquete global BSD-3 `pycolmap` `Brush v0.3.0`), o importa cualquier escaneo del mundo real `.spz` / `.ply` de hasta `256 MiB` con compactación automática `14x` SH0 `.spz` v3 en tiempo real. Nivele y califique las salas a 60 FPS en un estudio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), extraiga datos de captura para obtener una colisión transitable de 10 cm (`WalkGrid` + binario glTF 2.0 `room.collision.glb`), publique un reproductor web independiente ligero y sin React HiDPI `26.85 KiB`, o exporte paquetes jugables con disparadores para **Godot 4, Unity 6, Unreal Engine 5 y glTF 2.0 (`KHR_gaussian_splatting`, verificado en Blender 5.3.0 nativo)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Recorra la demostración interactiva dual de 360° Apache-2.0/MIT **[Cloister Chapel Demo](https://charter-worlds.github.io/charter-worlds/demo/)** en WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA inmutable `f2b1fdbc`), o cree salas mejoradas `20.4k–21.8k` con superficies delgadas `.spz` v3 sin conexión con `npx charter-worlds init ./my-world --demo`.*

---

## Capacidades clave

- **Reconstrucción local de escenas con Apache-2.0 (`--max-splats` y opcionalmente `pycolmap` BA global):** Ejecute únicamente las herramientas de línea de comandos `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` y `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>` para reconstruir escenas comerciales seguras SH0 con `facebook/map-anything-apache`, ajuste opcional automático BSD-3 `pycolmap` del conjunto global (`1.74–2.56 cm` ATE de 360°), `OPPOSITE_VIEW_COLLAPSE` control de calidad y ajuste de tres pasos (`0.60x` `points3D.bin` submuestreo de semillas + nativo `Brush v0.3.0 --max-splats` + ajuste posterior con Brush).
- **256 MiB Streaming `.ply` Compaction & Capture-Aware `WalkGrid`:** Ingesta progresiva de datos en forma de bloques `f_rest_*`, que se procesan en tiempo real y se integran en el formato RUB canónico `.spz` v3 (`~14x` más pequeño). Importa las poses de COLMAP `images.{bin,txt}` o `capture.json` para derivar `captureEnvelope` los límites, el frustum-fan orientado hacia el hemisferio frontal `WalkGrid` que detecta colisiones con un disco de seguridad `0.55 m`, el bloqueo de cono de guiñada suave de Studio y el algoritmo binario determinista glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Reproductor web independiente HiDPI `26.85 KiB` y presentación en vivo de vista de 360°:** Reproductor HiDPI WebGL2 impulsado por `ResizeObserver` (`preserveDrawingBuffer: false`, con sujeción EWA escalada HiDPI, alineación de pines 3D para Retina en CSS `dpr=2` / dispositivos móviles) que se exporta a GitHub Páginas o a itch.io `.zip` (solo escritura PKZIP) con `WalkGrid` contención de paredes, panel táctil móvil de `44x44` píxeles, niebla de profundidad de la sala, tarjetas de historia seguras contra XSS, `Clues X/Y` contador, mapa SVG de la ciudad con niebla de guerra (`M`), puntero con bloqueo FPS opcional (`L`), ajustes de calidad predefinidos, enlaces profundos permitidos `#room=<id>`, efectos de sonido acústicos ambientales, almacenamiento web nulo y alternativa de anclaje 2D.
- **Entorno de ejecución unificado para múltiples motores gráficos (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Ejecute `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` para generar datos normalizados (SH0) que sean precisos y compatibles con diferentes formatos (`.spz` v3, COLMAP `.ply` o formatos verificados y estandarizados `KHR_gaussian_splatting` `.splat.glb`, que se integran de forma nativa en **Blender 5.3.0**), datos que estén correctamente alineados (`room.collision.glb`, `world.cw.json`) y que permitan activar funciones en tiempo de ejecución sin necesidad de complementos (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` y UE5 `import_charter_world.py`, que generan `PlayerStart` y etiquetas `TriggerBox` en los objetos).
- **Entorno de ejecución ligero con 3 dependencias y cadena de suministro verificable:** Incluye estrictamente **3 dependencias de tiempo de ejecución** (`sharp`, `ws`, `zod`); React se utiliza solo durante la compilación (`devDependencies`) y `@google/genai` es una dependencia opcional que se carga de forma diferida con `GENIE_SDK_NOT_INSTALLED` y no presenta fugas de tipo (`.d.ts`); todo ello respaldado por un archivo de bloqueo sin conexión que fija 34 componentes en la lista de materiales de software (SBOM) (CycloneDX) (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) y con un hash SHA fijo (`dependency-review.yml`).
- **Puertas 3D, puntos de interés, auditoría de la ciudad y paquetes portátiles:** indicadores de detección de conexiones (`setsFlag` / `requiresFlag` / `lockedMessage`), detección estática de habitaciones inaccesibles o bloqueos mediante la **auditoría de la ciudad** y `bundle inspect`, aplicación de las restricciones de licencia SPDX `--commercial-only` / `--strip-nc` en los paquetes, reproductores web y paquetes del motor, o transmisión de modelos de mundo de código abierto (`Zing-0.5` / `Iris-5B`) y `@ai-rpg-engine/sidecar` Modo de juego.

---

## Inicio rápido (`$0.00` Estudio local, horneado, reproductor y exportación al motor)

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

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

### Superficie completa de la CLI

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

### Construya, verifique y audite desde el código fuente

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

## Trabajador de GPU de código abierto opcional (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090 / CUDA locales o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilice la **sonda del trabajador** en la barra superior (`GET /api/worker/probe`) dentro del estudio para inspeccionar las `worker.hello` capacidades sin interrumpir el estado actual de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos modificados frente a datos no modificados:** Almacena el JSON del mundo creado por el usuario, los anclajes JPEG, los archivos `.spz` cargados (límite de `96 MiB`) y los datos de sala transmitidos `.ply` (límite de `256 MiB` para formato binario progresivo, límite de `32 MiB` para formato ASCII, límite de `16 KiB` para el escaneo del encabezado, mutex de un solo uso, límite de `30 s` para el tiempo de espera de la transmisión), los archivos de pose de COLMAP (límite de `16 MiB`), los archivos `.cwbundle.tgz` (límite de `256 MiB` para la compresión gzip, protección para archivos tar que solo contengan archivos regulares, límite de SHA-256 para la verificación), el reproductor web estático y las exportaciones multi-motor (solo escritura en formato PKZIP, superficie cero para el analizador ZIP), y los registros locales de gastos/sesiones, estrictamente dentro de `--data-dir` o en rutas de exportación explícitas. Recopila **cero datos de telemetría**.
- **Contención en un entorno aislado en tiempo de ejecución y aislamiento del proceso de compilación mediante la CLI:** Se limita estrictamente a `127.0.0.1` a menos que se proporcione `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`). `src/server/bake-runner.ts` se importa exclusivamente mediante `src/server/cli.ts` (cero importaciones transitivas desde `studio-server.ts`), rechaza los indicadores y los enlaces simbólicos iniciales `-`, aplica las listas de permisos de `realpathSync` + nombre de archivo ejecutable, se ejecuta con `shell: false`, establece `PYTHONNOUSERSITE=1` y elimina todos los tokens ambientales de los entornos secundarios. Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), transmisión de RAM de solo lectura con una lista de permisos de enumeración en `/export/engine.zip`, lista de permisos para el entorno secundario + bloqueo `__proto__` + límites para el marco LSP, protección segura contra ataques de sincronización SHA-256 CSRF + CSP estricto (`z.config({ jitless: true })`) y cargas útiles RLE con límites definidos por Zod `WalkGrid`. El servidor `play` sirve `dist/player/` desde una lista de permisos precargada al inicio y solo con los anclajes del proyecto declarados (`0` CodeQL alertas, `405` en las modificaciones).
- **Comunicación de red, higiene de la cadena de suministro y límites de gasto:** Las llamadas salientes están desactivadas por defecto; las ráfagas de nube opcionales `genie-4` requieren `GEMINI_API_KEY`, el par opcional `@google/genai` y límites persistentes `SpendGuard`. La rotación de credenciales (`OSPS-BR-07.02`) y la gobernanza de SCA/licencias (`OSPS-VM-05`) se documentan en [SECURITY.md](SECURITY.md) y [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Control de confianza y verificación | Estado v0.8.0 | Verificación |
|---|---|---|
| OpenSSF Mejores prácticas y línea de base OSPS | #17933: Supera el 100 % · Plata 98 % | Línea de base OSPS L1 100 % y L2 100 %; Puntuación fijada en dependencias, pruebas de fuzzing, vulnerabilidades, SAST, pruebas de CI, empaquetado y quinto lanzamiento inmutable consecutivo |
| Análisis estático (CodeQL) | 0 alertas abiertas | Cero alertas abiertas en el servidor, el cliente, el reproductor, el ingestor de transmisión, la puerta de enlace COLMAP, el horneador de la CLI, el script de superposición y los exportadores del motor |
| Pruebas automatizadas de unidades, matemáticas y tiempo de ejecución | Supera la prueba (221/221) | 39 suites de Vitest (sin jsdom), que incluyen 4 máquinas de estado de tiempo de ejecución para el navegador/reproductor, bake --max-splats, superposición HF de falla segura y controles de sandbox. |
| Fuzzing basado en propiedades. | Superado (9 suites). | Suites de verificación rápida directa que cubren WalkGrid RLE, códecs, transformaciones, accesibilidad, tar, zip, rutas y RPC de sidecar. |
| Umbral unificado de cobertura de código V8. | >= 90% / 80% | Umbral estricto de CI (92,9 % de sentencias, 82,6 % de ramas) en los módulos compartidos, del servidor, adaptadores y del tiempo de ejecución del navegador/reproductor. |
| 3 navegadores WebGL2 y CI WCAG 2.1 AA. | 0 violaciones (23 auditorías). | Playwright WebGL2 + axe-core en Chromium y Firefox (ubuntu-24.04) y WebKit (macos-15); se ha verificado la importación nativa de Blender 5.3.0 .splat.glb/.collision.glb. |
| Tiempo de ejecución ligero y SBOM CycloneDX sin conexión. | 3 dependencias de tiempo de ejecución · 34 nodos SBOM. | Solo sharp, ws y zod en tiempo de ejecución (0 React, 0 @google/genai); scripts/generate-prod-sbom.mjs y THIRD_PARTY_NOTICES.md anclados en el archivo lockfile; dependency-review.yml anclado con SHA. |
| Compilación reproducible y atestaciones. | REPRODUCIBLE_BUILD_OK | Paridad de compilación multiplataforma en cliente, reproductor, servidor y paquete npm; Node 24 OIDC, procedencia de Sigstore, SHA256SUMS y GitHub, versiones inmutables. |
| Elementos OpenSSF Gold de múltiples organizaciones. | Hito abierto. | Organización con un único mantenedor (factor de riesgo 1); se documenta la ruta de múltiples mantenedores en GOVERNANCE.md. |

Verifique cualquier versión de forma independiente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informe las vulnerabilidades de forma privada a través de [GitHub Asesoramientos de seguridad](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Demostración en vivo de 3DGS dual de 360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, modo de estudio y reproducción, horneado local de salas Apache-2.0, guía de exportación multi-motor (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), referencia de CLI/protocolo, arquitectura y matriz de seguridad y confianza.
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Avisos de terceros](THIRD_PARTY_NOTICES.md)** · **[Guía de contribución](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT: consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
