<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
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

Importe qualquer digitalização 3D do mundo real usando Gaussian Splatting (`.spz` / `.ply`), ajuste e dimensione-a de forma não destrutiva a 60 FPS em um estúdio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), conecte salas com portais 3D de passagem e pontos de interesse/marcadores 3D inspecionáveis, verificados por um algoritmo de correção de ponto fixo **Town Audit**, publique um player web autônomo `23.8 kB` compactado (com mapa SVG da cidade, ativação opcional do ponteiro-lock FPS, predefinições de qualidade, `#room=` links profundos e efeitos sonoros ambientais), ou experimente a **[Demonstração Interativa ao Vivo com 3 Salas](https://charter-worlds.github.io/charter-worlds/demo/)** diretamente no seu navegador.

---

## Principais Capacidades

- **Normalização Universal de Digitalizações 3D (`SplatTransform` + `FLAG_ANTIALIASED`):** Presets de coordenadas não destrutivas para `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) e `z-up` (Blender / Nerfstudio), com controles deslizantes em tempo real de 60 FPS para ajuste de inclinação/rotação/rolamento/escala/deslocamento, compensação alfa Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting, co-transformação rígida `ΔM` que mantém as portas posicionadas fixas à geometria e resistência a flutuações `[Auto-Center & Floor]`.
- **Portais 3D de Entrada, Pontos de Interação e Auditoria Estática da Cidade:** Posicione, em cada sala, os elementos `portalAnchors[exitId]` e `hotspotAnchors[interactableId]` para obter uma taxa de quadros de 60 a 120 FPS WebGL2 (`PortalOverlayController` + `PortalTriggerGuard` com histerese e zona morta de porta trancada `1.20 m` e resolução de conflitos do retículo), crie indicadores booleanos leves para detecção (`setsFlag` / `requiresFlag` / `lockedMessage`) e identifique salas inacessíveis, ausência de produtores de indicadores ou bloqueios circulares de forma estática, por meio de uma auditoria conjunta e monotônica (`src/shared/town-audit.ts`, Studio **Town Audit** e `bundle inspect`).
- **Reprodutor Web Autônomo e Imersivo `23.8 kB` Zero-React (`init --demo`, `play`, `export player`):** Exporte qualquer cidade para uma pasta estática compactada `23.8 kB` (`base: './'`) ou para a raiz do `index.html` itch.io `.zip` (apenas gravação em formato PKZIP) com Cartões de História `textContent` seguros contra ataques XSS, contador de descobertas `Clues X/Y`, mapa SVG da cidade com efeito de névoa (`M`), opção de ativar `[FPS Look (L)]` o bloqueio do ponteiro + retículo central `[E]`, predefinições de qualidade `64k`/`262k`/`524k`, links profundos permitidos `#room=<id>`, perfis de áudio ambiente para cada sala, armazenamento em memória `[Reset]` (sem armazenamento na web) e recurso de fallback de âncora 2D — ou crie imediatamente a demonstração MIT com 3 salas usando `charter-worlds init ./my-world --demo`.
- **Pacotes portáteis `.cwbundle.tgz` Town e comprovação da licença SPDX:** Arquivos POSIX determinísticos `ustar`, que podem ser inspecionados com `tar -tzf` ou `charter-worlds bundle inspect`, verificação por arquivo SHA-256, ferramenta Studio **Town Audit**, selos honestos `NC — Non-Commercial` / `Commercial OK` e aplicação de `--commercial-only` / `--strip-nc` em ambos os pacotes e nas exportações para o Web Player.
- **Modelos de Mundo de Código Aberto, Âncoras Híbridas de 4 Níveis e Modo de Reprodução `@ai-rpg-engine/sidecar`:** Transmita Apache-2.0 `Zing-0.5` ou `Iris-5B` através de loopback `ws://127.0.0.1:8090` (ou ensaie com o Módulo Offline `$0/s` e ative a opção `SpendGuard` com limite `genie-4`), fixe `<= 44 KB` as âncoras JPEG de 16:9, importe `.wfproject.json` de forma não destrutiva e reproduza sessões de RPG determinísticas `@ai-rpg-engine/sidecar` com pacotes de conteúdo canônicos `sha256:`.

---

## Guia Rápido (`$0.00` Estúdio e Player Local)

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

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

### Interface de Linha de Comando (CLI) Completa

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

### Construa, Verifique e Audite a Partir do Código Fonte

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Worker GPU de Código Aberto Opcional (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090 / CUDA locais ou túneis SSH do Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Use a **Sonda do Worker** na barra superior (`GET /api/worker/probe`) dentro do Estúdio para inspecionar `worker.hello` capacidades sem interromper o estado ativo da GPU.

---

## Segurança, Modelo de Ameaças e Matriz de Confiança

- **Dados acessados vs. não acessados:** Armazena JSON do mundo criado pelo usuário, âncoras JPEG, splats de sala `.spz`/`.ply` carregados (`96 MiB` / `10M` limite Gaussiano), arquivos `.cwbundle.tgz` (limite `256 MiB` de bomba gzip, proteção de arquivo regular, verificação SHA-256), exportações estáticas do Player Web (PKZIP somente para gravação, superfície zero do analisador ZIP) e registros de gastos/sessão locais estritamente dentro de `--data-dir` / destinos de exportação explícitos. Coleta **zero telemetria**.
- **Contenção de sandbox em tempo de execução:** Vincula-se estritamente a `127.0.0.1`, a menos que `--allow-non-loopback` seja fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`). O Estúdio usa `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), bloqueio `buildSafeSubprocessEnv()` + `__proto__` permitido + limites `8 KiB`/`16 MiB` LSP e CSRF seguro em termos de tempo SHA-256 + CSP estrito (`z.config({ jitless: true })`). O servidor `play` serve `dist/player/` de uma lista de permissões pré-carregada na inicialização `Map` e apenas âncoras de projeto declaradas (`0` CodeQL alertas, `405` em mutações).
- **Saída de rede e limites de gastos:** As chamadas de saída são desativadas por padrão; ativações opcionais `genie-4` na nuvem exigem `GEMINI_API_KEY` e limites persistentes `SpendGuard`.

| Controle de Confiança e Verificação | Status `v0.5.0` | Verificação |
|---|---|---|
| **Pontuação e Melhores Práticas OpenSSF** | **`8.2 / 10`** · **`191%`** | Pontuação de Grau B (`Signed-Releases: 9`, `Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Aprovado / **`91%` Prata** |
| **Static analysis (CodeQL)** | **Alertas `0` abertos** | `js/polynomial-redos` (`slugifyId`) e `js/stack-trace-exposure` (`studio-server.ts`) corrigidos; `init` estritamente CLI |
| **Testes de sandbox em tempo de execução e alcance** | Aprovado (`143/143`) | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | Aprovado (`7` suítes) | Suítes `fast-check` diretas (`test/fuzz/*.fuzz.test.ts`, `parseSafeRoomHash` fuzzing + `fuzz.yml` semanal) |
| **V8 code coverage gate** | `>= 90% / 80%` | Portão de CI rígido (`94.3%` instruções / `83.7%` ramificações) sobre `src/{shared,server,adapters}/**/*.ts` |
| **CSP e WCAG 2.1 AA reais** | `0` violações (`18` auditorias) | Chromium sem interface gráfica + `@axe-core/playwright`, integrado ao Studio, portais 3D, Player com subcaminho e uma simulação completa de 3 salas `/charter-worlds/demo/`. |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` em `dist/client`, `dist/player`, `dist/server` e `npm pack` |
| **Dependências, SAST e Atestações** | `0` CVEs + Imutável | `npm audit` (raiz + `site/`), ESLint + SPDX, Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub Lançamentos Imutáveis |
| **Itens de Ouro Multi-organização OpenSSF** | Marcos abertos | Organização de único mantenedor (`bus factor = 1`); caminho multi-mantenedor divulgado abertamente em [GOVERNANCE.md](GOVERNANCE.md) |

Verifique qualquer lançamento de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Relate vulnerabilidades em particular por meio de [Avisos de Segurança GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Demonstração 3DGS Interativa ao Vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de Destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeiros Passos, Estúdio e Modo de Jogo, Referência da CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Guia de Contribuição](CONTRIBUTING.md)** · **[Código de Conduta](CODE_OF_CONDUCT.md)** · **[Registro de Alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
