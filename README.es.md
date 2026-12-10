<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.md">English</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>) rooms, a swappable cloud option, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

Diseña habitaciones, calles, distritos, personajes y reglas causales interconectados en un estudio `$0.00` con enfoque local (`127.0.0.1:4310`), fija `<= 44 KB` anclas visuales JPEG de 16:9 para la permanencia de la visita, recorre habitaciones 3D Gaussian Splat precalculadas `.spz`/`.ply` localmente en `60–120 FPS` o transmite modelos de mundo en vivo a través de una plataforma binaria unificada WebSocket, y exporta paquetes de contenido canónicos `sha256:` para `@ai-rpg-engine/sidecar`.

---

## Características principales

- **Visor de Salas 3DGS Precalculadas (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Códec sin dependencias para navegador y Node (`charter-worlds/splat-codec`) que decodifica archivos estándar 3DGS `.ply` (`binary_little_endian` / `ascii`) y archivos Niantic/Scaniverse `NGSP` `.spz` comprimidos con gzip (`v1`/`v2`/`v3`, incluido el desempaquetado de cuaterniones smallest-three de v3). Emplea decimación por histograma de opacidad `O(N)` de `256` intervalos para cargar nubes FlashWorld `.spz` de `4.05M` gaussianas (`63–64 MiB`) en `262,144` splats ordenados en `~1.3 s` para recorridos instanciados EWA con `#version 300 es` (`WASD`, bloqueo de puntero/arrastre, reinicio de aparición con `KeyR`, límite editable `moveRadiusMeters`, escena sintética de capilla gótica `.ply` en `1` clic, WebGL2 `Pin Frame (<= 44 KB)`, detección de obsolescencia con `sourceAnchorSha256` y `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`).
- **Modelos de Mundo Open Source Primero (`$0/s`):** Transmite modelos de pesos abiertos Apache-2.0 (`seedleap/zing-0.5` a `832×480` con dirección de texto en medio del flujo, o `acvlab/ABot-World-0-5-5B-Iris` a `1280×704`) por WebSocket loopback (`ws://127.0.0.1:8090`), o ensaya sin conexión con el **Stub Offline** integrado (`$0.00/s`).
- **Anclas Visuales Híbridas de 4 Niveles (`<= 44 KB`):** Resuelve imágenes de entrada por sala de forma determinista (`variant-directional` > `variant-state` > `entry-directional` > `architectural` sin fantasmas `$0` > `canonical`) mediante compresión `sharp` en servidor bajo el límite de `44,000` bytes.
- **Escenario WS Binario Unificado (`/api/stage`):** Un único protocolo de red (fotogramas JPEG `0x01`, audio PCM Int16 de 48 kHz opcional `0x02`, plano de control JSON) compartido entre el **Stub Offline**, el **Worker Open Source** y **Genie 4 Cloud** (`opt-in`, protegido por `SpendGuard`).
- **Modo de Juego en Vivo Fase 2 `@ai-rpg-engine/sidecar`:** Exporta paquetes `@ai-rpg-engine/content-schema` `4.5.0` con manifiestos canónicos `sha256:`, ejecuta JSON-RPC stdio LSP exacto por bytes con `Content-Length` (esquema estricto de 5 claves `submitAction`), filtra verbos internos `*-tick` y traduce turnos de RPG en impulsos de escenario limitados por enfriamiento (`2.0 s`) junto con salas 3DGS precalculadas o transmisiones en vivo.
- **Evaluación Track B RTX 5090 / Colab (`bench/colab/`):** Evaluador CV de 5 puertas (`metrics_cv.py`), cuantización FFN SM120 FP8 + decodificación VAE `Wan2.2` por mosaicos y fragmentos (`zing_optim.py`, VRAM pico de `21.2–23.3 GiB`), cargador por etapas de baja RAM `Iris-5B`, precalculado local FlashWorld 3DGS `.spz` de 24 vistas (`gpu_flashworld.py`, `21.6–29.4 s` por sala en RTX 5090 a `25.6 GiB` de VRAM pico) y guarda de aborto suave de 2 segundos `vitals_monitor.py`.
- **Importación `world-forge` No Destructiva:** Importación idempotente de `.wfproject.json` que preserva las anclas fijadas y los prompts personalizados de cada sala mediante `sourceHash` + `lockOverride`.

---

## Inicio rápido (`$0.00` Estudio local)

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

Abra **`http://127.0.0.1:4310`** para diseñar `Chapel Threshold` (`chiaroscuro-oil-impasto`) y `Harbor Crossing` (`storybook-gouache`), inspeccionar habitaciones e ingresar al modo de juego.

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

### Construir y verificar desde la fuente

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

Utilice la **Sonda de Worker** en la barra superior (`GET /api/worker/probe`) dentro del Estudio para inspeccionar las capacidades `worker.hello` sin interrumpir el estado activo de la GPU.

---

## Seguridad y modelo de amenazas

- **Datos accedidos frente a datos no accedidos:** Almacena el JSON del mundo creado por el usuario, las anclas JPEG, los splats de habitación `.spz`/`.ply` cargados (`96 MiB` / `10M` tapa gaussiana con validación de encabezado mágico y `3x` descompresión gzip limitada) y los registros de gasto/sesión locales estrictamente dentro de `--data-dir` (`./data` por defecto). No recopila análisis, métricas de uso ni telemetría (`zero telemetry`).
- **Aislamiento de loopback por defecto:** El servidor se enlaza a `127.0.0.1:4310` y rechaza los valores que no sean de loopback `--host` a menos que se proporcione explícitamente `--allow-non-loopback` (`PERM_NON_LOOPBACK_HOST`, salir `1`).
- **CSRF, Origen y aislamiento de paquetes:** Todas las rutas HTTP que cambian el estado requieren el encabezado CSPRNG `X-Charter-Token` por arranque; `/api/stage` WebSocket las actualizaciones verifican tanto el token como el loopback `Origin`. `tsconfig.client.json` aplica la separación en tiempo de compilación (`types: []`, `src/server/**` excluidos), verificada en CI contra `dist/client`.
- **Salida de red y límites de gasto:** Las llamadas de red salientes están desactivadas por defecto (`Stub` y workers de loopback `:8090`). Las activaciones opcionales `genie-4` de ráfagas en la nube solo se activan cuando se configura `GEMINI_API_KEY` y están restringidas por límites persistentes `SpendGuard` (`src/server/spend-guard.ts`).
- **Informes privados de vulnerabilidades:** Informe los problemas a través de [GitHub Avisos de seguridad](https://github.com/charter-worlds/charter-worlds/security/advisories/new) o consulte [SECURITY.md](SECURITY.md).

---

## Documentación

- **[Página de inicio](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)**: Primeros pasos, Estudio y modo de juego, referencia de la CLI/protocolo, arquitectura y seguridad.
- **[Guía de contribución](CONTRIBUTING.md)** · **[Registro de cambios](CHANGELOG.md)**

---

## Licencia

MIT: consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
