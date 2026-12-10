<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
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

Projete salas, ruas, distritos, personagens e regras causais interconectadas em um estúdio local-first WCAG 2.1 AA de `$0.00` (`127.0.0.1:4310`), fixe âncoras visuais JPEG 16:9 de `<= 44 KB` para permanência ao revisitar ambientes, caminhe por espaços 3D Gaussian Splat `.spz`/`.ply` pré-renderizados em várias salas a `60–120 FPS` fora da thread principal, empacote arquivos de cidade `.cwbundle.tgz` verificados por licença, transmita modelos de mundo de pesos abertos em um estágio binário WebSocket unificado e exporte pacotes de conteúdo canônicos `sha256:` para `@ai-rpg-engine/sidecar`.

---

## Principais Capacidades

- **Visualizador 3DGS Multi-Sala Pré-Renderizado (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Navegador e codec Node sem dependências (`charter-worlds/splat-codec`) que decodificam `.ply` (`binary_little_endian` / `ascii`) e Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) com histograma de opacidade unificado `O(N)` `256`-bin (`4.05M` Gaussianos → `262,144` splats). Executa a decodificação dentro de um módulo Web Worker (`splat-decode.worker.ts`) com arrays tipados transferíveis, um cache LRU de 3 salas / `<= 36 MiB` CPU, `requestIdleCallback` prefetch de 1 vizinho, recuperação explícita de WebGL2 `disposeGpuResources()` + perda de contexto e continuidade direcional `entryPoses[fromRoomId]` + `[Capture Entry Pose]` de porta.
- **Pacotes de Cidade Portáteis `.cwbundle.tgz` e Prova de Licença SPDX:** Arquivos POSIX determinísticos `ustar` + `node:zlib` (`src/server/tar-bundle.ts`) que podem ser inspecionados com ferramentas padrão `tar -tzf`, contendo hashes por arquivo SHA-256 e prova de procedência de ativos SPDX (`CC-BY-NC-SA-4.0` vs. `Apache-2.0`/`MIT`) com selos de interface do usuário honestos (`NC — Non-Commercial` / `Commercial OK`) e aplicação `--commercial-only` / `--strip-nc`.
- **Modelos de Mundo de Código Aberto Primeiro (`$0/s`):** Transmita modelos de peso aberto Apache-2.0 (`seedleap/zing-0.5` em `832×480` com direcionamento de texto no meio da transmissão, ou `acvlab/ABot-World-0-5-5B-Iris` em `1280×704`) por meio de loopback WebSocket (`ws://127.0.0.1:8090`), ou ensaie offline com o **Stub Offline** integrado (`$0.00/s`).
- **Âncoras Visuais Híbridas de 4 Níveis (`<= 44 KB`):** Resolva imagens de entrada de sala deterministicamente (`variant-directional` > `variant-state` > `entry-directional` > `$0` zero-ghost `architectural` > `canonical`) usando compressão do lado do servidor `sharp` abaixo do envelope de `44,000` bytes.
- **Estágio Binário WS Unificado (`/api/stage`) e Modo de Reprodução `@ai-rpg-engine/sidecar`:** Um protocolo de comunicação (`0x01` quadros JPEG, `0x02` áudio PCM opcional de 48 kHz Int16, plano de controle JSON) compartilhado entre **Stub Offline**, **Worker de Código Aberto** e **Genie 4 Cloud** (`opt-in`, `SpendGuard` protegido), combinado com pacotes canônicos `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` e transições LSP stdio byte a byte JSON-RPC.
- **Avaliação e Importação Track B RTX 5090 / Colab (`bench/colab/`) & `world-forge`):** Avaliador CV de 5 etapas (`metrics_cv.py`), SM120 FP8 quantização FFN + decodificação VAE em blocos/pedaços `Wan2.2` (`zing_optim.py`), carregador escalonado de baixa RAM `Iris-5B`, benchmark local FlashWorld `.spz` (`gpu_flashworld.py`), proteção de aborto suave de 2 segundos `vitals_monitor.py` e importação não destrutiva `.wfproject.json`.

---

## Início Rápido (Estúdio Local `$0.00`)

### Execute via `npx` ou CLI Global

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

```bash
npx charter-worlds --data-dir ./my-worlds
```

Ou instale globalmente:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

Abra o **`http://127.0.0.1:4310`** para criar `Chapel Threshold` (`chiaroscuro-oil-impasto`) e `Harbor Crossing` (`storybook-gouache`), percorra espaços 3DGS pré-renderizados em várias salas, exporte `.cwbundle.tgz` arquivos e entre no Modo de Reprodução.

### Comandos de CLI e Pacote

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

### Crie, Verifique e Audite a partir do Código Fonte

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

Para GPUs RTX 5090 / CUDA locais ou túneis SSH Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilize a ferramenta **Worker Probe** (`GET /api/worker/probe`) na barra superior do Studio para inspecionar as capacidades de `worker.hello` sem interromper o estado atual da GPU.

---

## Segurança, Modelo de Ameaças e Matriz de Confiança

- **Dados acessados vs. não acessados:** Armazena JSON de mundo criado pelo usuário, âncoras JPEG, splats de sala `.spz`/`.ply` carregados (`96 MiB` / `10M` cap Gaussiano), `.cwbundle.tgz` pacotes (`256 MiB` cap de bomba gzip, proteção de tipo de arquivo tar somente regular, SHA-256 verificação) e registros de gastos/sessão locais estritamente dentro de `--data-dir`. Coleta **zero telemetria**.
- **Contenção de sandbox de tempo de execução:** Vincula-se estritamente a `127.0.0.1:4310`, a menos que `--allow-non-loopback` seja passado (`PERM_NON_LOOPBACK_HOST`, saída `1`), roteia o acesso ao disco por meio de `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), isola `@ai-rpg-engine/sidecar` por meio de `buildSafeSubprocessEnv()` lista de permissões + `__proto__` bloqueio de patch + `8 KiB`/`16 MiB` caps LSP e aplica CSRF SHA-256 `X-Charter-Token` seguro em termos de tempo, loopback `Origin` e CSP estrito (`z.config({ jitless: true })`, `0` violações de CSP do Chromium).
- **Egress de rede e limites de gastos:** Chamadas de saída são desativadas por padrão; bursts de nuvem opcionais `genie-4` exigem `GEMINI_API_KEY` e limites persistentes `SpendGuard`.

| Controle de Confiança e Verificação | Status `v0.3.0` | Verificação |
|---|---|---|
| **Testes de sandbox de tempo de execução e vazamento** | Aprovado | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | Aprovado | Suítes `fast-check` diretas (`test/fuzz/*.fuzz.test.ts` + semanal `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | Portão rígido `vitest.config.ts` em `src/{shared,server,adapters}/**/*.ts` |
| **CSP e WCAG 2.1 AA reais do navegador** | `0` violações | Chromium sem cabeça + `@axe-core/playwright` (`e2e-browser-smoke` em `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (2 diretórios temporários de `git archive HEAD`) |
| **Dependencies, SAST & SBOM** | `0` CVEs + Sigstore | `npm audit` (raiz + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| **Itens Gold Multi-Org OpenSSF** | Marcos abertos | Organização de mantenedor único (`bus factor = 1`); caminho multi-mantenedor divulgado abertamente em [GOVERNANCE.md](GOVERNANCE.md) |

Verifique qualquer versão de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Relate vulnerabilidades em particular por meio de [GitHub Avisos de Segurança](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Página de Destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeiros Passos, Estúdio e Modo de Reprodução, Referência de CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Guia de Contribuição](CONTRIBUTING.md)** · **[Código de Conduta](CODE_OF_CONDUCT.md)** · **[Registro de Alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
