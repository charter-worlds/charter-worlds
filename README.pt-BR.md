<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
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

Crie salas, ruas, distritos, personagens e regras causais interconectados em um estúdio `$0.00` local-first (`127.0.0.1:4310`), fixe âncoras visuais JPEG 16:9 `<= 44 KB` para permanência ao revisitar, caminhe por salas 3D Gaussian Splat `.spz`/`.ply` pré-calculadas localmente a `60–120 FPS` ou transmita modelos de mundo ao vivo por um palco WebSocket binário unificado, e exporte pacotes de conteúdo canônicos `sha256:` para o `@ai-rpg-engine/sidecar`.

---

## Principais Capacidades

- **Visualizador de ambientes 3DGS pré-renderizado (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** Navegador e codec Node (`charter-worlds/splat-codec`) sem dependências, que decodifica o padrão 3DGS (`.ply`) (`binary_little_endian` / `ascii`) e os arquivos Niantic/Scaniverse (`NGSP` `.spz`) compactados com gzip (`v1`/`v2`/`v3`, incluindo o desempacotamento dos três menores quatérnios v3). Utiliza o método de redução de histograma de opacidade `O(N)` `256` para carregar nuvens gaussianas `4.05M` FlashWorld `.spz` (`63–64 MiB`) em `262,144` pontos ordenados em `~1.3 s`, para criar `#version 300 es` instâncias de percursos EWA (`WASD`, visualização com bloqueio do ponteiro/arraste, `KeyR`, reinicialização do ponto de origem, limite editável `moveRadiusMeters`, `1`, clique para criar uma capela gótica sintética `.ply`, WebGL2 `Pin Frame (<= 44 KB)`, `sourceAnchorSha256`, detecção de elementos desatualizados e `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`).
- **Modelos de Mundo de Código Aberto Primeiro (`$0/s`):** Transmita modelos de código aberto com licença Apache-2.0 (`seedleap/zing-0.5` em `832×480` com ajuste de texto em tempo real, ou `acvlab/ABot-World-0-5-5B-Iris` em `1280×704`) através da interface de loopback WebSocket (`ws://127.0.0.1:8090`), ou faça testes offline com o **Módulo de Teste Offline** integrado (`$0.00/s`).
- **Âncoras Visuais Híbridas de 4 Níveis (`<= 44 KB`):** Resolve imagens de entrada de ambientes de forma determinística (`variant-directional` > `variant-state` > `entry-directional` > `$0`, com eliminação de artefatos `architectural` > `canonical`) utilizando compressão no lado do servidor `sharp`, dentro do limite de `44,000` bytes.
- **Estágio Binário Unificado WS (`/api/stage`):** Um protocolo de comunicação (`0x01` quadros JPEG, `0x02` áudio PCM opcional de 48 kHz Int16, plano de controlo JSON) partilhado entre o **Módulo Offline**, o **Worker de Código Aberto** e o **Genie 4 Cloud** (`opt-in`, `SpendGuard` protegido).
- **Fase 2 `@ai-rpg-engine/sidecar` Modo de Jogo ao Vivo:** Exporta pacotes `@ai-rpg-engine/content-schema` `4.5.0` com manifestos canônicos `sha256:`, executa LSP `Content-Length` stdio JSON-RPC com precisão de byte (`submitAction` esquema estrito de 5 teclas), filtra verbos internos `*-tick` e traduz as ações do RPG em impulsos de fase controlados por tempo de espera (`2.0 s`), juntamente com fases 3DGS pré-renderizadas ou fases de transmissão ao vivo.
- **Pista B RTX 5090 / Avaliação no Colab (`bench/colab/`):** Avaliador de CV de 5 camadas (`metrics_cv.py`), quantização FFN SM120 FP8 + decodificação VAE em blocos/segmentos `Wan2.2` (`zing_optim.py`, consumo máximo de VRAM `21.2–23.3 GiB`), carregador em etapas com baixo consumo de RAM `Iris-5B`, renderização local de 3DGS com 24 vistas `.spz` (FlashWorld, `gpu_flashworld.py`, `21.6–29.4 s` por ambiente na RTX 5090 com consumo máximo de VRAM `25.6 GiB`) e um mecanismo de interrupção suave de 2 segundos `vitals_monitor.py`.
- **Importação não destrutiva `world-forge`:** Importação idempotente `.wfproject.json` que preserva as âncoras fixas e os prompts personalizados da sala por meio de `sourceHash` + `lockOverride`.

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

Abra o **`http://127.0.0.1:4310`** para criar `Chapel Threshold` (`chiaroscuro-oil-impasto`) e `Harbor Crossing` (`storybook-gouache`), inspecionar ambientes e entrar no Modo de Jogo.

### Opções da CLI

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

### Construa e Verifique a partir do Código Fonte

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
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

Use a **Sonda do Worker** na barra superior (`GET /api/worker/probe`) dentro do Estúdio para inspecionar as capacidades `worker.hello` sem interromper o estado atual da GPU.

---

## Segurança e Modelo de Ameaças

- **Dados acessados vs. não acessados:** Armazena o JSON do mundo criado pelo usuário, âncoras JPEG, splats de ambiente `.spz`/`.ply` carregados (`96 MiB` / `10M`, capa Gaussiana com validação de cabeçalho mágico e `3x`, descompactação gzip limitada) e registros de gastos/sessão locais estritamente dentro de `--data-dir` (`./data` por padrão). Não coleta análises, métricas de uso ou telemetria (`zero telemetry`).
- **Isolamento de loopback por padrão:** O servidor se vincula a `127.0.0.1:4310` e recusa valores não de loopback `--host`, a menos que `--allow-non-loopback` seja explicitamente fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`).
- **CSRF, Origem e isolamento de pacotes:** Todas as rotas HTTP que alteram o estado exigem o cabeçalho CSPRNG `X-Charter-Token` por inicialização; `/api/stage` WebSocket, as atualizações verificam tanto o token quanto o loopback `Origin`. `tsconfig.client.json` impõe a separação em tempo de construção (`types: []`, `src/server/**` excluídos), verificado no CI em relação a `dist/client`.
- **Egressos de rede e limites de gastos:** As chamadas de rede de saída estão desativadas por padrão (`Stub` e workers de loopback `:8090`). As ativações opcionais `genie-4` de rajadas na nuvem são ativadas apenas quando `GEMINI_API_KEY` é configurado e são restritas por limites persistentes `SpendGuard` (`src/server/spend-guard.ts`).
- **Relatório privado de vulnerabilidades:** Relate problemas por meio de [Avisos de Segurança GitHub](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Página de Destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeiros Passos, Estúdio e Modo de Jogo, Referência da CLI/Protocolo, Arquitetura e Segurança
- **[Guia de Contribuição](CONTRIBUTING.md)** · **[Registro de Alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
