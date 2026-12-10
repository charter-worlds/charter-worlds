<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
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

Importe qualquer modelo 3D obtido por digitalização do mundo real, utilizando a técnica Gaussian Splatting (`.spz` / `.ply`), ajuste e dimensione-o de forma não destrutiva a 60 FPS num estúdio `$0.00` local-first compatível com WCAG 2.1 AA (`127.0.0.1:4310`), coloque portais 3D transitáveis entre as divisões, publique um leitor web independente sem necessidade de React (`19 KB`), disponível localmente através de `charter-worlds play`, como subpastas de páginas estáticas GitHub, ou com um único clique no itch.io `.zip`, crie pacotes com SHA-256 arquivos verificados `.cwbundle.tgz` da cidade ou utilize modelos de mundo abertos e dinâmicos, com pesos ajustáveis, e o modo de reprodução `@ai-rpg-engine/sidecar`.

---

## Principais Competências

- **Normalização Universal de Escaneamentos 3DGS (`SplatTransform` + `FLAG_ANTIALIASED`):** Predefinições de coordenadas não destrutivas `opengl-y-up` (`.SPZ` / Scaniverse / World Labs), `opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) e `z-up` (Blender / Nerfstudio) com controles deslizantes de inclinação/guinada/rolagem/escala/deslocamento a 60 FPS ao vivo, compensação alfa Mip-Splatting `FLAG_ANTIALIASED` do Niantic SPZ, cotransformação rígida `ΔM` mantendo portas fixas à geometria e `[Auto-Center & Floor]` resistente a artefatos flutuantes.
- **Portais de Porta 3D no Mundo e WebGL2 Multi-Sala a 60–120 FPS:** Web Worker modular fora da thread principal (`splat-decode.worker.ts`) com decimação de opacidade unificada `O(N)` de `256` faixas (`4.05M` gaussianas → `262,144` splats), cache LRU de CPU para 3 salas / `<= 36 MiB`, pré-carregamento de 1 sala vizinha, `entryPoses[fromRoomId]` direcionais e `portalAnchors[exitId]` por sala projetados via `PortalOverlayController` sem React com histerese espacial `PortalTriggerGuard` e transições suaves.
- **Web Player Independente sem React (`play`, `export player`, itch.io `.zip`):** Exporte qualquer cidade para uma pasta web estática compactada de `19 KB` (`base: './'`) ou um `.zip` de itch.io com `index.html` na raiz (PKZIP somente escrita sem dependências) com placa inicial `[ Enter ]` que foca o iframe, controles de toque para olhar/caminhar, Foley WebAudio e fallback de vinheta de âncora 2D para salas sem 3DGS — ou abra qualquer `.cwbundle.tgz` / cidade local imediatamente via `charter-worlds play`.
- **Pacotes Portáteis `.cwbundle.tgz` e Procedência de Licenças SPDX:** Arquivos POSIX `ustar` determinísticos inspecionáveis com `tar -tzf` ou `charter-worlds bundle inspect`, verificação SHA-256 por arquivo, painel **Town Audit** no Studio, selos honestos `NC — Non-Commercial` / `Commercial OK` e aplicação de `--commercial-only` / `--strip-nc` tanto em pacotes quanto em exportações do Web Player.
- **Modelos de Mundo Open-Source, Âncoras Híbridas de 4 Níveis e Modo de Jogo `@ai-rpg-engine/sidecar`:** Transmita `Zing-0.5` ou `Iris-5B` (Apache-2.0) por loopback `ws://127.0.0.1:8090` (ou ensaie com o Stub Offline a `$0/s` e `genie-4` opcional com limites `SpendGuard`), fixe âncoras JPEG 16:9 de `<= 44 KB`, importe `.wfproject.json` sem sobrescrever edições e jogue sessões RPG determinísticas do `@ai-rpg-engine/sidecar` com pacotes canônicos `sha256:`.

---

## Início Rápido (`$0.00` Local Studio e Player)

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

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

### Interface de linha de comandos completa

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

### Crie, valide e audite a partir da fonte

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## Processo de trabalho opcional de GPU de código aberto (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090/CUDA locais ou túneis SSH do Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Utilize a ferramenta **Worker Probe** (`GET /api/worker/probe`) na barra superior do Studio para inspecionar as capacidades de `worker.hello` sem interromper o estado atual da GPU.

---

## Segurança, modelo de ameaças e matriz de confiança

- **Dados acessados versus não acessados:** Armazena o JSON do mundo criado pelo utilizador, âncoras JPEG, dados `.spz`/`.ply` de «splats» de sala carregados (`96 MiB` / `10M` limite Gaussiano), `.cwbundle.tgz` arquivos (`256 MiB` limite de «gzip-bomb», proteção tar que permite apenas ficheiros regulares, SHA-256 verificação), exportações estáticas do Web Player (apenas escrita em PKZIP, sem análise ZIP), e registos locais de gastos/sessão, estritamente dentro de `--data-dir` / alvos de exportação explícitos. Recolhe **zero dados de telemetria**.
- **Isolamento em ambiente de execução:** Limita-se estritamente a `127.0.0.1`, a menos que `--allow-non-loopback` seja fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`). O Studio utiliza `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), `buildSafeSubprocessEnv()` + `__proto__` permitidos e bloqueados + limites `8 KiB`/`16 MiB` LSP, e SHA-256 CSRF seguro em termos de tempo + CSP estrito (`z.config({ jitless: true })`). O servidor `play` serve `dist/player/` a partir de uma lista de permissões pré-carregada no arranque `Map` e apenas as âncoras do projeto declaradas (`0` CodeQL alertas, `405` em mutações).
- **Limites de saída de rede e de gastos:** As chamadas de saída estão desativadas por padrão; as ativações opcionais `genie-4` na nuvem exigem `GEMINI_API_KEY` e limites persistentes `SpendGuard`.

| Controlo de Confiança e Verificação | `v0.4.0` Estado | Verificação |
|---|---|---|
| **OpenSSF Indicadores de desempenho e melhores práticas** | **`8.1 / 10`** · **`189%`** | Classificação B (`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` Aprovado / `89%` Prata / `74%` Ouro |
| **Testes de ambiente de execução e de deteção de fugas de memória** | Aprovado (`118/118`) | `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (real `tar` + Python `zipfile`) |
| **Property-based fuzzing** | Aprovado (`6` testes) | Suítes diretas `fast-check` (`test/fuzz/*.fuzz.test.ts` + `fuzz.yml` por semana) |
| **V8 code coverage gate** | `>= 90% / 80%` | Verificação rigorosa no sistema de integração contínua (`93.5%` instruções / `82.3%` ramificações) em relação a `src/{shared,server,adapters}/**/*.ts`. |
| **Implementação real de CSP e conformidade com WCAG 2.1 AA em navegadores** | `0` infrações (`14` auditorias) | Chromium sem interface gráfica + `@axe-core/playwright`, aplicável no Studio, em portais 3D e em subpastas não raiz `/demo-town/index.html`, para um Player estático. |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` em `dist/client`, `dist/player`, `dist/server` e `npm pack`. |
| **Dependências, análise estática de segurança (SAST) e atestações** | `0` CVEs + Sigstore | `npm audit` (raiz + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + fluxo de lançamento atômico e imutável |
| **Multi-org OpenSSF Gold items** | Marcar como etapa concluída / atingida. | Organização com um único responsável pela manutenção (`bus factor = 1`); o processo com múltiplos responsáveis pela manutenção é divulgado abertamente em [GOVERNANCE.md](GOVERNANCE.md). |

Confirme a autenticidade de qualquer versão de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Comunique vulnerabilidades de forma confidencial através de [Avisos de Segurança GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte o arquivo [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Página de Aterrissagem](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeiros passos, Modo Estúdio e Modo de Reprodução, Referência da CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Guia de Contribuição](CONTRIBUTING.md)** · **[Código de Conduta](CODE_OF_CONDUCT.md)** · **[Registo de Alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte o arquivo [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
