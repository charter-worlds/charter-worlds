<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, with a swappable cloud option and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português</a>
</p>

Diseña habitaciones conectadas, calles, distritos, personajes y reglas causales en un estudio local primero de `$0.00` (`127.0.0.1:4310`), fija anclajes visuales JPEG 16:9 de `<= 44 KB` para preservar la continuidad al volver, recorre los espacios en vivo mediante un escenario binario unificado por WebSocket y exporta paquetes de contenido canónicos `sha256:` para `@ai-rpg-engine/sidecar`.

---

## Características principales

- **Modelos de mundo de código abierto, primero (`$0/s`):** Transmite modelos de código abierto con licencia Apache 2.0 (`seedleap/zing-0.5` en `832×480` con control de texto a mitad del proceso, o `acvlab/ABot-World-0-5-5B-Iris` en `1280×704`) a través de la conexión de bucle WebSocket (`ws://127.0.0.1:8090`), o realiza pruebas sin conexión con el **módulo de prueba sin conexión** integrado (`$0.00/s`).
- **Anclajes visuales híbridos de 4 niveles (`<= 44 KB`):** Resuelven las imágenes de entrada de la sala de forma determinista (`variant-directional` > `variant-state` > `entry-directional` > `$0`, sin artefactos `architectural` > `canonical`) utilizando la compresión en el servidor `sharp`, dentro del límite de `44,000` bytes.
- **Etapa unificada de transmisión binaria (`/api/stage`):** Un protocolo de transmisión (`0x01` fotogramas JPEG, `0x02` audio PCM opcional de 48 kHz Int16, plano de control JSON) compartido entre **Offline Stub**, **Open-Source Worker** y **Genie 4 Cloud** (`opt-in`, `SpendGuard` protegido).
- **Fase 2 `@ai-rpg-engine/sidecar`: Modo de juego en vivo:** Exporta los paquetes `@ai-rpg-engine/content-schema` `4.5.0` con los manifiestos canónicos `sha256:`, ejecuta LSP `Content-Length` stdio JSON-RPC con una coincidencia exacta de bytes (`submitAction`, esquema estricto de 5 teclas), filtra los verbos internos `*-tick` y traduce las acciones del RPG en impulsos de fase con un tiempo de espera (`2.0 s`).
- **Pista B RTX 5090 / Evaluación en Colab (`bench/colab/`):** Evaluador de CV de 5 puertas (`metrics_cv.py`), cuantificación SM120 FP8 FFN + decodificación VAE en mosaico/por bloques (`Wan2.2`, consumo máximo de VRAM de `zing_optim.py` `21.2–23.3 GiB`), cargador escalonado de baja RAM (`Iris-5B`) y un mecanismo de interrupción suave de 2 segundos (`vitals_monitor.py`).
- **Importación no destructiva `world-forge`:** Importación idempotente `.wfproject.json` que conserva los anclajes fijados y las indicaciones personalizadas de la sala mediante `sourceHash` + `lockOverride`.

---

## Inicio rápido (estudio `$0.00` local)

### Ejecutar a través de `npx` o CLI global

Requiere **Node.js `>= 22.0.0`** (probado en Linux, macOS y Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

O instalar globalmente:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Abra **`http://127.0.0.1:4310`** para diseñar `Chapel Threshold` (`chiaroscuro-oil-impasto`) y `Harbor Crossing` (`storybook-gouache`), inspeccionar las habitaciones e ingresar al modo de juego.

### Opciones de la CLI

```text
charter-worlds [options]

  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Compilar y verificar desde el código fuente

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
```

---

## Worker GPU de código abierto opcional (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090 / CUDA locales o túneles SSH de Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilice la **Sonda de Worker** en la barra superior (`GET /api/worker/probe`) dentro del Studio para inspeccionar las capacidades `worker.hello` sin interrumpir el estado actual de la GPU.

---

## Seguridad y modelo de amenazas

- **Datos accedidos frente a datos no accedidos:** Almacena el JSON del mundo creado por el usuario, las anclas JPEG y los registros de gastos/sesión locales estrictamente dentro de `--data-dir` (`./data` por defecto). No recopila análisis, métricas de uso ni telemetría (`zero telemetry`).
- **Aislamiento de loopback por defecto:** El servidor se enlaza a `127.0.0.1:4310` y rechaza los valores que no sean de loopback `--host` a menos que se proporcione explícitamente `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salida `1`).
- **CSRF, Origen y aislamiento de paquetes:** Todas las rutas HTTP que cambian el estado requieren el encabezado CSPRNG por arranque `X-Charter-Token`; `/api/stage` WebSocket las actualizaciones verifican tanto el token como el loopback `Origin`. `tsconfig.client.json` aplica la separación en tiempo de compilación (`types: []`, `src/server/**` excluidos), lo que se verifica en CI contra `dist/client`.
- **Salida de red y límites de gasto:** Las llamadas de red salientes están desactivadas por defecto (`Stub` y workers de loopback `:8090`). Las activaciones opcionales `genie-4` de ráfagas en la nube solo se activan cuando se configura `GEMINI_API_KEY` y están restringidas por límites persistentes `SpendGuard` (`src/server/spend-guard.ts`).
- **Informes privados de vulnerabilidades:** Informe los problemas a través de [Asesoramientos de seguridad GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Página de inicio](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual de Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, Studio y modo de juego, referencia de la CLI/protocolo, arquitectura y seguridad.
- **[Guía de contribución](CONTRIBUTING.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT: consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
