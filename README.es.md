<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Importe cualquier escaneo 3D de Gaussian Splatting del mundo real (`.spz` / `.ply`), nivele y escale de forma no destructiva a 60 FPS en un `$0.00` estudio local con WCAG 2.1 AA (`127.0.0.1:4310`), conecte las habitaciones con portales de puertas 3D transitables e inspeccione puntos de interés/marcadores 3D que se verifican mediante una auditoría monotónica de puntos fijos **Town Audit**, publique un reproductor web independiente sin React `23.8 kB` comprimido con gzip (con mapa de la ciudad SVG, puntero de bloqueo de FPS opcional, ajustes de calidad, `#room=` enlaces profundos y efectos de sonido ambientales), o pruebe la **[Demostración interactiva en vivo de 3 habitaciones](https://charter-worlds.github.io/charter-worlds/demo/)** directamente en su navegador.

---

## Características principales

- **Normalización universal de escaneo 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`):** Presintonizaciones de coordenadas no destructivas para `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) y `z-up` (Blender / Nerfstudio), con controles deslizantes en vivo de 60 FPS para el ángulo de inclinación/guiñada/alabeo/escala/desplazamiento, compensación alfa de mip-splatting de Niantic SPZ `FLAG_ANTIALIASED`, cotransformación rígida `ΔM` que mantiene las puertas colocadas fijas a la geometría y resistencia a la deriva `[Auto-Center & Floor]`.
- **Portales de puertas en 3D, puntos de interacción y auditoría estática de la ciudad:** Coloque por habitación `portalAnchors[exitId]` y `hotspotAnchors[interactableId]` con una velocidad de fotogramas de 60 a 120 FPS WebGL2 (histéresis de `PortalOverlayController` + `PortalTriggerGuard` con una zona muerta de puerta cerrada `1.20 m` y un mecanismo de desempate del retículo), conecte indicadores booleanos ligeros para la detección (`setsFlag` / `requiresFlag` / `lockedMessage`) y detecte estáticamente las habitaciones inaccesibles, los productores de indicadores faltantes o los bloqueos suaves circulares mediante una auditoría conjunta de puntos fijos monótonos (`src/shared/town-audit.ts`, Studio **Town Audit** y `bundle inspect`).
- **Reproductor web independiente e inmersivo `23.8 kB` Zero-React (`init --demo`, `play`, `export player`):** Exporte cualquier ciudad en una carpeta estática comprimida `23.8 kB` (`base: './'`) o en la raíz de `index.html` itch.io `.zip` (solo escritura PKZIP) con tarjetas de historia `textContent` seguras contra ataques XSS, contador de descubrimientos `Clues X/Y`, mapa SVG de la ciudad con efecto de niebla de guerra (`M`), opción de activar `[FPS Look (L)]` el bloqueo del puntero + retícula central `[E]`, ajustes de calidad `64k`/`262k`/`524k`, enlaces profundos permitidos `#room=<id>`, perfiles de Foley acústico para las habitaciones, almacenamiento en memoria `[Reset]` (sin almacenamiento web) y alternativa de anclaje 2D, o cree inmediatamente la demostración MIT de 3 habitaciones con `charter-worlds init ./my-world --demo`.
- **Paquetes portátiles de `.cwbundle.tgz` Town y comprobación de la licencia SPDX:** Archivos POSIX deterministas `ustar` que se pueden inspeccionar con `tar -tzf` o `charter-worlds bundle inspect`, verificación por archivo SHA-256, herramienta de auditoría de Studio **Town**, insignias honestas `NC — Non-Commercial` / `Commercial OK` y aplicación de `--commercial-only` / `--strip-nc` tanto en los paquetes como en las exportaciones para el reproductor web.
- **Modelos de mundo de código abierto, anclajes híbridos de 4 niveles y modo de reproducción `@ai-rpg-engine/sidecar`:** Transmite Apache-2.0 `Zing-0.5` o `Iris-5B` a través de la interfaz de bucle invertido `ws://127.0.0.1:8090` (o realiza pruebas con el módulo `$0/s` Offline Stub y activa la opción `SpendGuard` con un límite `genie-4`), fija `<= 44 KB` anclajes JPEG de 16:9, importa `.wfproject.json` de forma no destructiva y reproduce sesiones de RPG deterministas `@ai-rpg-engine/sidecar` con paquetes de contenido canónicos `sha256:`.

---

## Inicio rápido (`$0.00` Estudio y reproductor local)

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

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

### Interfaz de línea de comandos completa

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

### Cree, verifique y audite desde la fuente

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

Para GPU locales RTX 5090 / CUDA o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilice la **Sonda de trabajador** en la barra superior (`GET /api/worker/probe`) dentro de Studio para inspeccionar las capacidades `worker.hello` sin interrumpir el estado activo de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos afectados frente a datos no afectados:** Almacena el JSON del mundo creado por el usuario, anclajes JPEG, splats de habitaciones `.spz`/`.ply` cargados (`96 MiB` / `10M` límite gaussiano), archivos `.cwbundle.tgz` (límite de bomba gzip `256 MiB`, protección de solo archivos tar, verificación SHA-256) y exportaciones estáticas del reproductor web (solo escritura PKZIP, superficie cero del analizador ZIP) y registros de gasto/sesión locales estrictamente dentro de `--data-dir` / destinos de exportación explícitos. Recopila **cero telemetría**.
- **Contención de sandbox en tiempo de ejecución:** Se limita estrictamente a `127.0.0.1` a menos que se proporcione `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`). Studio utiliza `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), bloqueo permitido `buildSafeSubprocessEnv()` + `__proto__` y límites de LSP `8 KiB`/`16 MiB`, y CSRF seguro en el tiempo SHA-256 + CSP estricto (`z.config({ jitless: true })`). El servidor `play` sirve `dist/player/` desde una lista de reproducción inicial `Map` y solo anclajes de proyecto declarados (`0` alertas CodeQL, `405` en las modificaciones).
- **Salida de red y límites de gasto:** Las llamadas salientes están desactivadas de forma predeterminada; las ráfagas de nube opcionales `genie-4` requieren `GEMINI_API_KEY` y límites persistentes `SpendGuard`.

| Control de confianza y verificación | Estado `v0.5.0` | Verificación |
|---|---|---|
| **Puntuación y mejores prácticas OpenSSF** | **`8.2 / 10`** · **`191%`** | Puntuación de grado B (`Signed-Releases: 9`, `Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Aprobado / **`91%` Plata** |
| **Static analysis (CodeQL)** | **Alertas `0` abiertas** | `js/polynomial-redos` (`slugifyId`) y `js/stack-trace-exposure` (`studio-server.ts`) resueltas; `init` estrictamente solo CLI |
| **Pruebas de sandbox en tiempo de ejecución y alcance** | Aprobado (`143/143`) | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | Aprobado (suites `7`) | Suites directas `fast-check` (fuzzing `test/fuzz/*.fuzz.test.ts`, `parseSafeRoomHash` + semanal `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Puerta CI estricta (`94.3%` sentencias / `83.7%` ramas) sobre `src/{shared,server,adapters}/**/*.ts` |
| **CSP y WCAG 2.1 AA reales** | Violaciones `0` (auditorías `18`) | Chromium sin cabeza + `@axe-core/playwright` en Studio, portales 3D, reproductor de subruta y recorrido completo de 3 habitaciones `/charter-worlds/demo/` |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` en `dist/client`, `dist/player`, `dist/server` y `npm pack` |
| **Dependencias, SAST y atestaciones** | CVEs `0` + Inmutable | `npm audit` (raíz + `site/`), ESLint + SPDX, Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub Lanzamientos inmutables |
| **Elementos de oro multi-organización OpenSSF** | Hito abierto | Organización de un solo mantenedor (`bus factor = 1`); ruta multi-mantenedor divulgada abiertamente en [GOVERNANCE.md](GOVERNANCE.md) |

Verifique cualquier versión de forma independiente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informe las vulnerabilidades de forma privada a través de [Asesoramientos de seguridad GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Demostración interactiva 3DGS en vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, modo Studio y de juego, referencia de CLI/protocolo, arquitectura y matriz de seguridad y confianza
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Guía de contribución](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT: consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
