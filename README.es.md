<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, align and connect rooms with walkable 3D doorway portals, publish a <code>19 KB</code> standalone Web Player for GitHub Pages or itch.io, and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
</p>

<p align="center">
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml"><img src="https://github.com/charter-worlds/charter-worlds/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds"><img src="https://api.scorecard.dev/projects/github.com/charter-worlds/charter-worlds/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17933"><img src="https://www.bestpractices.dev/projects/17933/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://www.npmjs.com/package/charter-worlds"><img src="https://img.shields.io/npm/v/charter-worlds" alt="npm version"></a>
  <a href="https://charter-worlds.github.io/charter-worlds/handbook/"><img src="https://img.shields.io/badge/docs-handbook-amber.svg" alt="Handbook"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

Importe cualquier escaneo 3D de Gaussian Splatting del mundo real (`.spz` / `.ply`), ajuste y escale de forma no destructiva a 60 FPS en un estudio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), coloque portales de puertas 3D transitables entre las habitaciones, publique un reproductor web independiente sin React (`19 KB`) (localmente a través de `charter-worlds play`, subrutas estáticas de GitHub Pages, o con un solo clic en itch.io `.zip`), empaquete SHA-256 archivos de la ciudad verificados `.cwbundle.tgz`, o ejecute modelos de mundo abiertos y de peso dinámico y el modo de reproducción `@ai-rpg-engine/sidecar`.

---

## Principales capacidades

- **Normalización Universal de Escaneos 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`):** Preajustes de coordenadas no destructivos `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) y `z-up` (Blender / Nerfstudio) con controles deslizantes de cabeceo/guiñada/alabeo/escala/desplazamiento a 60 FPS en vivo, compensación alfa Mip-Splatting `FLAG_ANTIALIASED` de Niantic SPZ, cotransformación rígida `ΔM` que mantiene las puertas fijadas a la geometría y `[Auto-Center & Floor]` resistente a artefactos flotantes.
- **Portales de Puerta 3D Integrados y WebGL2 Multisala a 60–120 FPS:** Web Worker modular fuera del hilo principal (`splat-decode.worker.ts`) con decimación de opacidad unificada `O(N)` de `256` intervalos (`4.05M` gaussianas → `262,144` splats), caché LRU en CPU de 3 salas / `<= 36 MiB`, precarga de 1 sala vecina, `entryPoses[fromRoomId]` direccionales y `portalAnchors[exitId]` por sala proyectados mediante `PortalOverlayController` sin React con histéresis espacial `PortalTriggerGuard` y transiciones suaves.
- **Reproductor Web Independiente sin React (`play`, `export player`, itch.io `.zip`):** Exporta cualquier pueblo a una carpeta web estática comprimida de `19 KB` (`base: './'`) o a un `.zip` de itch.io con `index.html` en la raíz (PKZIP de solo escritura sin dependencias) con placa de inicio `[ Enter ]` que enfoca el iframe, controles táctiles de mirada/desplazamiento, Foley WebAudio y respaldo de viñeta de ancla 2D para salas sin hornear — o reproduce cualquier `.cwbundle.tgz` o pueblo local al instante con `charter-worlds play`.
- **Paquetes de Pueblo Portátiles `.cwbundle.tgz` y Procedencia de Licencias SPDX:** Archivos POSIX `ustar` deterministas inspeccionables con `tar -tzf` o `charter-worlds bundle inspect`, verificación SHA-256 por archivo, panel **Town Audit** en Studio, etiquetas honestas `NC — Non-Commercial` / `Commercial OK` y aplicación de `--commercial-only` / `--strip-nc` tanto en paquetes como en exportaciones del Reproductor Web.
- **Modelos de Mundo de Código Abierto, Anclas Híbridas de 4 Niveles y Modo de Juego `@ai-rpg-engine/sidecar`:** Transmite `Zing-0.5` o `Iris-5B` (Apache-2.0) por loopback `ws://127.0.0.1:8090` (o ensaya con el Stub Offline a `$0/s` y `genie-4` opcional con límites `SpendGuard`), fija anclas JPEG 16:9 de `<= 44 KB`, importa `.wfproject.json` de forma no destructiva y juega sesiones RPG deterministas de `@ai-rpg-engine/sidecar` con paquetes canónicos `sha256:`.

---

## Guía de inicio rápido (`$0.00` Local Studio y reproductor)

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

```bash
# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-worlds

# Play a town or .cwbundle.tgz in zero-chrome read-only Player Mode
charter-worlds play chapel-threshold --data-dir ./my-worlds
charter-worlds play ./chapel-threshold.cwbundle.tgz

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, SHA-256 digests, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### Superficie completa de la interfaz de línea de comandos

```text
Usage:
  charter-worlds [options]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

### Cree, verifique y audite a partir del código fuente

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

Para GPUs RTX 5090/CUDA locales o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilice la herramienta **Worker Probe** (`GET /api/worker/probe`) que se encuentra en la barra superior de Studio para inspeccionar las capacidades de `worker.hello` sin alterar el estado actual de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos modificados frente a datos no modificados:** Almacena el JSON del mundo creado por el usuario, los puntos de referencia JPEG, los archivos `.spz`/`.ply` de texturas de la sala subidos (`96 MiB` / `10M`, límite gaussiano), los archivos `.cwbundle.tgz` (límite `256 MiB` de compresión gzip, protección de archivo tar que solo permite archivos regulares, SHA-256 verificación), las exportaciones estáticas del reproductor web (solo escritura PKZIP, superficie cero del analizador ZIP) y los registros locales de gasto/sesión, estrictamente dentro de `--data-dir` / destinos de exportación explícitos. Recopila **cero datos de telemetría**.
- **Contención en un entorno de ejecución aislado:** Se limita estrictamente a `127.0.0.1` a menos que se proporcione `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`). Studio utiliza `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), una lista de permisos `buildSafeSubprocessEnv()` + `__proto__`, bloqueo + límites `8 KiB`/`16 MiB` de LSP y una protección SHA-256 CSRF segura y un CSP estricto (`z.config({ jitless: true })`). El servidor `play` sirve `dist/player/` desde una lista de permisos precargada al inicio `Map` y solo los puntos de referencia del proyecto declarados (`0`, CodeQL alertas, `405` en las modificaciones).
- **Límites de salida de red y de gasto:** Las llamadas salientes están desactivadas de forma predeterminada; las opciones de activación `genie-4` de ráfagas en la nube requieren `GEMINI_API_KEY` y límites persistentes `SpendGuard`.

| Control de confianza y verificación | `v0.4.0` Estado | Verificación |
|---|---|---|
| **OpenSSF Indicadores clave de rendimiento y mejores prácticas** | **`8.1 / 10`** · **`189%`** | Tabla de puntuación de la categoría B (`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Aprobado / `89%` Plata / `74%` Oro |
| **Pruebas de entorno de ejecución y de seguridad** | Aprobado (`118/118`) | `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (real `tar` + Python `zipfile`) |
| **Property-based fuzzing** | Pruebas superadas (`6` suites) | Dirección de suites `fast-check` (`test/fuzz/*.fuzz.test.ts` + `fuzz.yml` semanal). |
| **V8 code coverage gate** | `>= 90% / 80%` | Control estricto de la integración continua (`93.5%` sentencias / `82.3%` ramas) sobre `src/{shared,server,adapters}/**/*.ts`. |
| **Implementación real de CSP y cumplimiento de WCAG 2.1 AA en navegadores** | `0` infracciones (`14` auditorías) | Chromium sin interfaz gráfica + `@axe-core/playwright`, tanto en Studio como en portales 3D, y también en la subruta no raíz `/demo-town/index.html`, para un reproductor estático. |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` en `dist/client`, `dist/player`, `dist/server` y `npm pack`. |
| **Dependencias, análisis estático de seguridad (SAST) y declaraciones de conformidad** | `0` Vulnerabilidades CVE + Sigstore | `npm audit` (raíz + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + flujo de lanzamiento atómico e inmutable. |
| **Multi-org OpenSSF Gold items** | Hito abierto. | Organización con un único responsable de mantenimiento (`bus factor = 1`); se divulga abiertamente la estructura de múltiples responsables en [GOVERNANCE.md](GOVERNANCE.md). |

Verifique de forma independiente cualquier versión:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informe sobre las vulnerabilidades de forma confidencial a través de [GitHub Avisos de seguridad](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Página de inicio](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, modo Estudio y modo de reproducción, referencia de la CLI/protocolo, arquitectura y matriz de seguridad y confianza.
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Guía para colaboradores](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT: consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
