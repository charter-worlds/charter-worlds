<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — multi-room 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>), portable license-verified <code>.cwbundle.tgz</code> town bundles, open-source world models first, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

Diseñe habitaciones, calles, distritos, personajes y reglas causales interconectados en un estudio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), coloque `<= 44 KB` anclas visuales JPEG de 16:9 para la permanencia de la visita, recorra espacios 3D Gaussian Splat renderizados en varias habitaciones en `.spz`/`.ply` a `60–120 FPS` fuera del hilo principal, empaquete archivos de la ciudad con licencia verificada `.cwbundle.tgz`, transmita modelos de mundo de peso abierto a través de una etapa binaria unificada WebSocket y exporte paquetes de contenido canónicos `sha256:` para `@ai-rpg-engine/sidecar`.

---

## Características principales

- **Visor 3DGS Baked para múltiples habitaciones (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Navegador sin dependencias y códec de Node (`charter-worlds/splat-codec`) que decodifica `.ply` (`binary_little_endian` / `ascii`) y Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) con un histograma de opacidad unificado `O(N)` `256`-bin (reducción de `4.05M` Gaussianas a `262,144` splats). Ejecuta la decodificación dentro de un módulo Web Worker (`splat-decode.worker.ts`) con matrices tipadas transferibles, una caché LRU de 3 habitaciones / `<= 36 MiB`, prebúsqueda de `requestIdleCallback` 1 vecino, recuperación explícita de WebGL2 `disposeGpuResources()` + pérdida de contexto y continuidad direccional `entryPoses[fromRoomId]` + `[Capture Entry Pose]` de la puerta.
- **Paquetes portátiles `.cwbundle.tgz` de ciudades y procedencia de la licencia SPDX:** Archivos POSIX deterministas (`ustar` + `node:zlib`) (`src/server/tar-bundle.ts`) que se pueden inspeccionar con herramientas estándar (`tar -tzf`), que contienen resúmenes por archivo (SHA-256) y procedencia de activos SPDX (`CC-BY-NC-SA-4.0` frente a `Apache-2.0`/`MIT`) con insignias de interfaz de usuario honestas (`NC — Non-Commercial` / `Commercial OK`) y aplicación de `--commercial-only` / `--strip-nc`.
- **Modelos de mundo de código abierto primero (`$0/s`):** Transmite modelos de código abierto con pesos Apache-2.0 (`seedleap/zing-0.5` en `832×480` con control de texto a mitad de la transmisión, o `acvlab/ABot-World-0-5-5B-Iris` en `1280×704`) a través de loopback (WebSocket) (`ws://127.0.0.1:8090`), o ensaya sin conexión con el **Stub sin conexión** integrado (`$0.00/s`).
- **Anclas visuales híbridas de 4 niveles (`<= 44 KB`):** Resuelve las imágenes de entrada de la habitación de forma determinista (`variant-directional` > `variant-state` > `entry-directional` > `$0` sin fantasmas `architectural` > `canonical`) utilizando la compresión del lado del servidor (`sharp`) por debajo del límite de `44,000` bytes.
- **Etapa binaria WS unificada (`/api/stage`) y modo de reproducción `@ai-rpg-engine/sidecar`:** Un protocolo de conexión (`0x01` fotogramas JPEG, `0x02` audio PCM opcional de 48 kHz Int16, plano de control JSON) compartido entre el **Stub sin conexión**, el **Worker de código abierto** y **Genie 4 Cloud** (`opt-in`, `SpendGuard` protegido), combinado con paquetes canónicos `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` y giros LSP stdio exactos en bytes (JSON-RPC).
- **Evaluación de la pista B RTX 5090 / Colab (`bench/colab/`) e importación `world-forge`:** Evaluador CV de 5 puertas (`metrics_cv.py`), cuantificación FFN SM120 FP8 + decodificación VAE en mosaico/fragmentada (`Wan2.2`) (`zing_optim.py`), cargador escalonado de baja RAM (`Iris-5B`), evaluación comparativa local (FlashWorld `.spz`) (`gpu_flashworld.py`), protección de interrupción suave de 2 segundos (`vitals_monitor.py`) e importación no destructiva (`.wfproject.json`).

---

## Inicio rápido (estudio `$0.00` local)

### Ejecute a través de `npx` o CLI global

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

O instálelo globalmente:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Abra **`http://127.0.0.1:4310`** para crear `Chapel Threshold` (`chiaroscuro-oil-impasto`) y `Harbor Crossing` (`storybook-gouache`), recorra espacios 3DGS renderizados en varias habitaciones, exporte `.cwbundle.tgz` archivos y entre en el modo de reproducción.

### Comandos de CLI y paquete

```text
Usage:
  charter-worlds [options]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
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

## Worker de GPU de código abierto opcional (`ws://127.0.0.1:8090`)

Para GPU RTX 5090 / CUDA locales o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilice la **Sonda de Worker** en la barra superior (`GET /api/worker/probe`) dentro del Studio para inspeccionar las capacidades `worker.hello` sin interrumpir el estado actual de la GPU.

---

## Seguridad, modelo de amenazas y matriz de confianza

- **Datos accedidos frente a datos no accedidos:** Almacena el JSON del mundo creado por el usuario, las anclas JPEG, los splats de la habitación `.spz`/`.ply` cargados (`96 MiB` / `10M` tapa gaussiana), `.cwbundle.tgz` paquetes (`256 MiB` tapa de bomba gzip, protección de tipo de archivo tar solo para archivos regulares, SHA-256 verificación) y los registros de gasto/sesión locales estrictamente dentro de `--data-dir`. Recopila **cero telemetría**.
- **Contención de sandbox en tiempo de ejecución:** Se limita estrictamente a `127.0.0.1:4310` a menos que se pase `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`), enruta el acceso al disco a través de `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), aísla `@ai-rpg-engine/sidecar` a través de la lista de permitidos `buildSafeSubprocessEnv()` + bloqueo de parches `__proto__` + tapas LSP `8 KiB`/`16 MiB` y aplica CSRF, loopback `Origin` y CSP estrictos SHA-256 `X-Charter-Token` (`z.config({ jitless: true })`, `0` violaciones de CSP de Chromium).
- **Salida de red y límites de gasto:** Las llamadas salientes están desactivadas de forma predeterminada; las ráfagas en la nube opcionales requieren `genie-4` y límites persistentes `GEMINI_API_KEY` `SpendGuard`.

| Control de confianza y verificación | Estado `v0.3.0` | Verificación |
|---|---|---|
| **Pruebas de sandbox en tiempo de ejecución y fugas** | Aprobado | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | Aprobado | Conjuntos `fast-check` directos (`test/fuzz/*.fuzz.test.ts` + semanales `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Puerta dura `vitest.config.ts` en `src/{shared,server,adapters}/**/*.ts` |
| **CSP y WCAG 2.1 AA reales del navegador** | Violaciones `0` | Chromium sin cabeza + `@axe-core/playwright` (`e2e-browser-smoke` en `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (2 directorios temporales de `git archive HEAD`) |
| **Dependencies, SAST & SBOM** | CVEs `0` + Sigstore | `npm audit` (raíz + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| Elementos OpenSSF Gold de varias organizaciones | Hito abierto | Organización de un solo mantenedor (`bus factor = 1`); ruta de varios mantenedores divulgada abiertamente en [GOVERNANCE.md](GOVERNANCE.md) |

Verifique cualquier versión de forma independiente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Informe las vulnerabilidades de forma privada a través de [Asesoramientos de seguridad GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Página de inicio](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, Studio y modo de reproducción, referencia de CLI/protocolo, arquitectura y matriz de seguridad y confianza
- **[Gobernanza](GOVERNANCE.md)** · **[Hoja de ruta](ROADMAP.md)** · **[Guía de contribución](CONTRIBUTING.md)** · **[Código de conducta](CODE_OF_CONDUCT.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT: consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
