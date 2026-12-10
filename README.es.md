<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Hornea localmente salas 3D Gaussian Splatting seguras para uso comercial con Apache 2.0 a partir de vídeos o fotos tomadas con un dispositivo móvil (`facebook/map-anything-apache` + `Brush v0.3.0`), o importa cualquier escaneo `.spz` / `.ply` del mundo real de hasta `256 MiB` con compactación automática de transmisión `14x` SH0 `.spz` v3. Nivela y califica las salas a 60 FPS en un estudio `$0.00` local con WCAG 2.1 AA (`127.0.0.1:4310`), importa las poses de COLMAP para una detección de colisiones de 10 cm con conocimiento del entorno (`WalkGrid` + binario glTF 2.0 `room.collision.glb`), conecta las salas con portales de puertas 3D y puntos de acceso inspeccionables verificados por una auditoría de la ciudad **Town Audit**, publica un reproductor web independiente sin React `27.0 kB` con soporte para entrada táctil en dispositivos móviles, o exporta paquetes jugables con disparadores para **Godot 4, Unity 6, Unreal Engine 5 y glTF 2.0 (`KHR_gaussian_splatting`)**. Prueba la **[Demo interactiva en vivo de 3 salas](https://charter-worlds.github.io/charter-worlds/demo/)** directamente en tu navegador.

---

## Características principales

- **Horneado local Apache-2.0 y compuerta de salud de poses COLMAP:** Ejecuta exclusivamente desde CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` y `charter-worlds bake <framesDir|clip.mp4> --room <id>` para reconstruir salas SH0 aptas para uso comercial en menos de 60 segundos con `facebook/map-anything-apache` + `Brush v0.3.0`, detección automática de `OPPOSITE_VIEW_COLLAPSE` y cero superficie de subprocesos HTTP en Studio.
- **Compactación en streaming de `.ply` hasta 256 MiB y `WalkGrid` consciente de la captura:** La ingesta por bloques progresivos elimina `f_rest_*` al vuelo hacia `.spz` v3 RUB canónico (`~14x` más pequeño). Importa poses COLMAP `images.{bin,txt}` o `capture.json` para derivar los límites `captureEnvelope`, colisiones `WalkGrid` en abanico orientado de hemisferio frontal con disco libre de aparición de `0.55 m`, bloqueo suave del cono de guiñada en Studio y `room.collision.glb` glTF 2.0 binario determinista (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Pegamento jugable multi-motor en tiempo de ejecución (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Ejecuta `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (o exporta directo desde Studio) para emitir splats normalizados SH0 honestos (`.spz` v3, `.ply` COLMAP o `.splat.glb` ratificado `KHR_gaussian_splatting`), `room.collision.glb` co-registrado, `world.cw.json` y scripts de disparadores seguros para compilar sin importaciones de plugins de terceros (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` y `import_charter_world.py` de UE5 que coloca `PlayerStart` + actores `TriggerBox` etiquetados).
- **Niebla de profundidad por shader, gradación, recorte AABB y normalización de escaneos:** Preajustes de coordenadas no destructivos `opengl-y-up`, `opencv-y-down` y `z-up`, compensación alfa Mip-Splatting `FLAG_ANTIALIASED` de Niantic SPZ, exposición segura con alfa premultiplicado, tinte RGB, niebla de profundidad exponencial, cajas de recorte AABB en espacio de mundo, co-transformaciones rígidas de portales/hotspots/`captureEnvelope` y `[Auto-Center & Floor]`.
- **Reproductor Web independiente de `27.0 kB` sin React (`init --demo`, `play`, `export player`):** Exporta cualquier pueblo a GitHub Pages o a un `.zip` listo para itch.io (PKZIP de solo escritura) con contención por muros `WalkGrid`, panel táctil móvil de `44x44` px, niebla de profundidad por sala, tarjetas de historia seguras contra XSS, contador `Clues X/Y`, mapa SVG con niebla de guerra (`M`), bloqueo de puntero FPS opcional (`L`) + retícula `[E]`, preajustes de calidad `64k`/`262k`/`524k`, enlaces profundos permitidos `#room=<id>`, Foley acústico por sala, cero almacenamiento web y respaldo de anclaje 2D.
- **Puertas 3D, hotspots, Town Audit de punto fijo y paquetes portátiles:** Conecta banderas de descubrimiento (`setsFlag` / `requiresFlag` / `lockedMessage`), detecta estáticamente salas inalcanzables o bloqueos suaves con **Town Audit** y `bundle inspect`, aplica compuertas de licencia SPDX `--commercial-only` / `--strip-nc` en paquetes, reproductores web y packs de motor, o transmite modelos de mundo abiertos (`Zing-0.5` / `Iris-5B`) y modo de juego `@ai-rpg-engine/sidecar`.

---

## Inicio rápido (`$0.00` Estudio local, horneado, reproductor y exportación del motor)

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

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

### Superficie completa de la CLI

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

### Construye, verifica y audita desde la fuente

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Trabajador GPU de código abierto opcional (`ws://127.0.0.1:8090`)

Para GPUs locales RTX 5090 / CUDA o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utiliza la **Sonda de trabajador** en la barra superior (`GET /api/worker/probe`) dentro del estudio para inspeccionar las `worker.hello` capacidades sin interrumpir el estado actual de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos modificados frente a datos no modificados:** Almacena el JSON del mundo creado por el usuario, los puntos de referencia JPEG, los archivos `.spz` cargados (límite de `96 MiB`) y los datos de sala transmitidos `.ply` (límite de `256 MiB`, formato binario progresivo-slab LE, límite de `32 MiB`, formato ASCII, límite de escaneo de encabezado `16 KiB`, mutex de un solo uso, límite de tiempo de espera de transmisión `30 s`), los archivos de pose de COLMAP (límite de `16 MiB`), los archivos `.cwbundle.tgz` (límite de `256 MiB`, protección contra archivos tar que solo contienen archivos regulares, verificación SHA-256), el reproductor web estático y las exportaciones multi-motor (solo escritura en formato PKZIP, superficie de análisis ZIP cero) y los registros locales de gastos/sesiones, que se almacenan estrictamente dentro de `--data-dir` o en rutas de exportación explícitas. Recopila **cero datos de telemetría**.
- **Contención en un entorno aislado en tiempo de ejecución y aislamiento del proceso de compilación solo a través de la CLI:** Se limita estrictamente a `127.0.0.1`, a menos que se proporcione `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`). `src/server/bake-runner.ts` se importa exclusivamente mediante `src/server/cli.ts` (cero importaciones transitivas desde `studio-server.ts`), rechaza las opciones `-` iniciales y los enlaces simbólicos, aplica las listas de permisos de `realpathSync` + nombre base ejecutable, se ejecuta con `shell: false`, establece `PYTHONNOUSERSITE=1` y elimina todos los tokens ambientales de los entornos secundarios. Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), transmisión de RAM de solo lectura con una lista de permisos de enumeración en `/export/engine.zip`, lista de permisos de entorno secundario + bloqueo `__proto__` + límites de marco LSP, protección segura contra ataques de sincronización entre sitios (CSRF) SHA-256 + CSP estricto (`z.config({ jitless: true })`) y cargas útiles RLE con límites definidos por Zod `WalkGrid`. El servidor `play` sirve `dist/player/` desde una lista de permisos precargada al inicio y solo desde los puntos de referencia del proyecto declarados (`0`, alertas CodeQL, `405` en las modificaciones).
- **Salida de red y límites de gasto:** Las llamadas salientes están desactivadas de forma predeterminada; las ráfagas de nube opcionales `genie-4` requieren `GEMINI_API_KEY` y límites persistentes `SpendGuard`.

| Control de confianza y verificación | Estado v0.7.0 | Verificación |
|---|---|---|
| Puntuación OpenSSF y mejores prácticas | 8.2 / 10 · 191% | Puntuación B (Lanzamientos firmados 9, Fuzzing, Dependencias fijas, Vulnerabilidades, SAST, Pruebas de CI, Empaquetado 10/10); Mejores prácticas #17933 con 100% de aprobaciones y 91% de plata |
| Análisis estático (CodeQL) | 0 alertas abiertas | Cero alertas abiertas en el servidor, el cliente, el reproductor, el ingesta de transmisión, la puerta de seguridad COLMAP, el horneador de la CLI y los exportadores del motor |
| Pruebas automatizadas de unidad, matemáticas e integración | Aprobadas (195/195) | 37 suites Vitest que cubren la ingestión .ply de transmisión, captureEnvelope, la seguridad de COLMAP, el aislamiento del horneador de la CLI, WalkGrid, glTF 2.0, 4 motores de destino + pegamento de tiempo de ejecución y controles de sandbox |
| Fuzzing basado en propiedades | Aprobadas (9 suites) | Suites de verificación directa que cubren RLE de WalkGrid, códecs, transformaciones, accesibilidad, tar, zip, rutas y RPC secundarias. |
| V8 cobertura de código | >= 90% / 80% | Umbral estricto de CI (92,6 % de sentencias, 81,5 % de ramas) para el código compartido, del servidor y del adaptador |
| CSP y WCAG 2.1 AA reales en el navegador | 0 infracciones (23 auditorías) | Chromium sin interfaz gráfica y axe-core en Studio, Importación de poses de COLMAP, WalkGrid, Atmosphere, modal de exportación del motor, subruta Player y demostración en vivo de 3 habitaciones |
| Reproducibilidad de la compilación | REPRODUCIBLE_BUILD_OK | Verificación de la compilación multiplataforma para el cliente, el reproductor, el servidor y los resultados de npm pack |
| Dependencias, SAST y atestaciones | 0 CVE + Inmutable | Auditoría limpia de npm para la raíz y el sitio, ESLint + encabezados SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore y GitHub lanzamientos inmutables |
| Elementos OpenSSF Gold de varias organizaciones | Hito abierto | Organización con un único mantenedor (factor de riesgo 1); ruta de múltiples mantenedores documentada en GOVERNANCE.md |

Verificar cualquier lanzamiento de forma independiente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informar sobre las vulnerabilidades de forma privada a través de [GitHub Asesoramientos de seguridad](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consultar [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Demostración interactiva 3DGS en vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, Studio y modo de reproducción, renderizado local de habitaciones Apache-2.0, guía de exportación multi-motor (Godot 4 · Unity 6 · UE5 · glTF), referencia de la CLI/protocolo, arquitectura y matriz de seguridad y confianza
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Guía de contribución](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
