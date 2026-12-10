<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Importe cualquier escaneo 3D de Gaussian Splatting del mundo real (`.spz` / `.ply`), nivele y clasifíquele de forma no destructiva a 60 FPS en un `$0.00` estudio local con la prioridad en el usuario y compatible con WCAG 2.1 AA (`127.0.0.1:4310`), extraiga una colisión transitable de 10 cm inmune al techo (`WalkGrid` + binario glTF 2.0 `room.collision.glb`), conecte las habitaciones con portales de puertas en 3D y puntos de interés inspeccionables verificados por una **Auditoría de la ciudad**, publique un reproductor web independiente sin dependencias de React (`26.0 kB`) o exporte paquetes de registro en un solo clic para **Godot 4, Unity 6, Unreal Engine 5 y glTF 2.0 (`KHR_gaussian_splatting`)**. Pruebe la **[Demostración interactiva en vivo de 3 habitaciones](https://charter-worlds.github.io/charter-worlds/demo/)** directamente en su navegador.

---

## Capacidades clave

- **Geometría transitable (`WalkGrid` + `room.collision.glb`):** Extraiga campos de altura 2.5D transitables de 10 cm inmunes al techo de nubes 3DGS arbitrarias con anulación de bloqueadores/puentes 2D en el Estudio, colisión de paredes con cápsulas deslizantes suaves y escalada de escalones en el reproductor web, y mallas binarias deterministas glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, orientadas hacia el interior `CW_Wall_Collider`, más marcadores espaciales incrustados `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*` y `CW_Hotspot_*`).
- **Exportación multi-motor en un solo clic (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Ejecute `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (o exporte directamente desde el Estudio) para generar splats normalizados "honestos" SH0 (`.spz` v3 en metros RUB, COLMAP canónico `.ply` en metros RDF, o Khronos ratificado `KHR_gaussian_splatting` `.splat.glb` con `COLOR_0` de respaldo) junto con registros coincidentes `room.collision.glb`, `world.cw.json` (`bakedCentroidRub`, acústica, atmósfera, puntos de aparición, portales, puntos de interés), scripts de conexión de motor seguros para la compilación sin dependencias de complementos de terceros y guías concisas `IMPORT.md`.
- **Niebla de profundidad del sombreador, clasificación, recorte AABB y normalización del escaneo:** Ajustes de coordenadas no destructivos `opengl-y-up`, `opencv-y-down` y `z-up`, compensación alfa de Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting, exposición segura para alfa premultiplicado, tinte RGB, niebla de profundidad exponencial, cajas de recorte flotante AABB en el espacio mundial, transformaciones coincidentes rígidas de portales/puntos de interés y `[Auto-Center & Floor]`.
- **Reproductor web independiente inmersivo sin dependencias (`26.0 kB`) (`init --demo`, `play`, `export player`):** Exporte cualquier ciudad a GitHub Páginas o a itch.io `.zip` (solo escritura PKZIP) con WalkGrid de contención de paredes, niebla de profundidad sutil de la habitación, tarjetas de historia seguras para XSS, `Clues X/Y` contador, mapa de la ciudad SVG con niebla de guerra (`M`), bloqueo de puntero FPS opcional (`L`) + retícula `[E]`, ajustes de calidad `64k`/`262k`/`524k`, enlaces profundos permitidos `#room=<id>`, Foley acústico de la habitación, almacenamiento web cero y respaldo 2D.
- **Puertas en 3D, puntos de interés, auditoría de la ciudad y paquetes portátiles:** Banderas de descubrimiento de cables (`setsFlag` / `requiresFlag` / `lockedMessage`), detecte estáticamente las habitaciones inalcanzables o los bloqueos suaves a través de la **Auditoría de la ciudad** y `bundle inspect`, aplique puertas de licencia SPDX `--commercial-only` / `--strip-nc` en los paquetes, reproductores web y paquetes de motor, o transmita modelos de mundo de código abierto (`Zing-0.5` / `Iris-5B`) y `@ai-rpg-engine/sidecar` Modo de reproducción.

---

## Inicio rápido (`$0.00` Estudio local, reproductor y exportación multi-motor)

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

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

### Superficie completa de la CLI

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

### Construya, verifique y audite desde la fuente

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Trabajador de GPU de código abierto opcional (`ws://127.0.0.1:8090`)

Para GPUs locales RTX 5090 / CUDA o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilice la **Sonda de trabajador** en la barra superior (`GET /api/worker/probe`) dentro del Estudio para inspeccionar las capacidades `worker.hello` sin interrumpir el estado actual de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos afectados frente a datos no afectados:** Almacena JSON del mundo creado por el usuario, anclas JPEG, splats de habitaciones `.spz`/`.ply` cargados (`96 MiB` / `10M` tapa gaussiana), archivos `.cwbundle.tgz` (tapa `256 MiB` de bomba gzip, protección de solo archivos tar, verificación SHA-256), reproductor web estático y exportaciones multi-motor (solo escritura PKZIP, superficie cero del analizador ZIP) y registros de gasto/sesión locales estrictamente dentro de `--data-dir` o rutas de exportación explícitas. Recopila **cero telemetría**.
- **Contención del entorno de ejecución:** Se limita estrictamente a `127.0.0.1` a menos que se proporcione `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`). El Estudio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), transmisión de RAM de solo lectura enumerada en `/export/engine.zip`, entorno de subproceso permitido + bloqueo `__proto__` + límites de marco LSP, SHA-256 CSRF seguro en el tiempo y CSP estricto (`z.config({ jitless: true })`) y cargas útiles RLE acotadas por Zod `WalkGrid`. El servidor `play` sirve `dist/player/` desde una lista de reproducción precargada al inicio y solo las anclas del proyecto declaradas (alertas `0` CodeQL, `405` en las modificaciones).
- **Salida de red y límites de gasto:** Las llamadas salientes están desactivadas de forma predeterminada; las ráfagas de nube opcionales `genie-4` requieren `GEMINI_API_KEY` y límites persistentes `SpendGuard`.

| Control de confianza y verificación | Estado v0.6.0 | Verificación |
|---|---|---|
| Puntuación OpenSSF y mejores prácticas | 8.2 / 10 · 191% | Puntuación B (Lanzamientos firmados 9, Fuzzing, Dependencias fijas, Vulnerabilidades, SAST, Pruebas CI, Empaquetado 10/10); Mejores prácticas #17933 con 100% de aprobación y 91% de plata |
| Análisis estático (CodeQL) | 0 alertas abiertas | Cero alertas abiertas en el servidor, el cliente, el reproductor, el generador y los exportadores de motor |
| Pruebas automatizadas de unidad, matemáticas e integración | Aprobadas (169/169) | 33 suites de Vitest que cubren la extracción WalkGrid, los escritores 2.0 glTF, la invariancia de la covarianza, 4 motores de destino y los controles del entorno de ejecución |
| Fuzzing basado en propiedades | Aprobadas (8 suites) | Suites de verificación directa que cubren RLE WalkGrid, códecs, transformaciones, accesibilidad, tar, zip, rutas y RPC de archivo adjunto |
| Puerta de cobertura de código V8 | >= 90% / 80% | Puerta CI estricta (94,4% de sentencias, 83,7% de ramas) sobre el código compartido, el servidor y el adaptador |
| CSP y WCAG 2.1 AA reales en el navegador | 0 violaciones (21 auditorías) | Chromium sin cabeza y axe-core en el Estudio, WalkGrid, Atmósfera, modal de exportación del motor, reproductor de subruta y demostración de 3 habitaciones en vivo |
| Paridad de compilación reproducible | REPRODUCIBLE_BUILD_OK | Verificación de compilación multiplataforma en el cliente, el reproductor, el servidor y las salidas de npm pack |
| Dependencias, SAST y atestaciones | 0 CVE + Inmutable | Auditoría de npm raíz y del sitio limpia, ESLint + encabezados SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore y GitHub Lanzamientos inmutables |
| Objetos de oro de múltiples organizaciones OpenSSF | Hito abierto | Organización con un único mantenedor (factor de riesgo 1); se documenta la opción de múltiples mantenedores en GOVERNANCE.md |

Verificar cada versión de forma independiente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informar sobre las vulnerabilidades de forma privada a través de [GitHub Avisos de seguridad](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consultar [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Demostración interactiva 3DGS en vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de inicio](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeros pasos, modo Studio y modo de reproducción, guía de exportación para múltiples motores (Godot 4 · Unity 6 · UE5 · glTF), referencia de la CLI/protocolo, arquitectura y matriz de seguridad y confianza
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Guía de contribución](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT — consultar [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
