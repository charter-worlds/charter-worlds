<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake commercial-safe Apache-2.0 rooms locally with <code>--max-splats</code> &amp; optional <code>pycolmap</code> global BA, stream-compact <code>.ply</code> scans up to 256 MiB (14× smaller <code>.spz</code> v3), publish a HiDPI <code>26.85 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Dual-360° Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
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

Crie localmente salas 3D Gaussian Splatting compatíveis com uso comercial Apache-2.0 a partir de vídeos ou fotos capturadas com dispositivos móveis (`facebook/map-anything-apache` + ajuste global opcional do pacote BSD-3 `pycolmap` + `Brush v0.3.0`), ou importe qualquer varredura do mundo real `.spz` / `.ply` de até `256 MiB` com compactação automática de streaming `14x` SH0 `.spz` v3. Nivele e classifique as salas a 60 FPS em um estúdio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), extraia dados de captura para criar uma colisão transitável de 10 cm (`WalkGrid` + binário glTF 2.0 `room.collision.glb`), publique um player web autônomo e leve, sem React HiDPI `26.85 KiB`, ou exporte pacotes reproduzíveis com gatilhos para **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`, verificado no Blender 5.3.0 nativo)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Explore a demonstração interativa dual-360° Apache-2.0/MIT **[Cloister Chapel Demo](https://charter-worlds.github.io/charter-worlds/demo/)** em WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA imutável `f2b1fdbc`), ou crie salas finas de surfel `20.4k–21.8k` `.spz` v3 aprimoradas offline com `npx charter-worlds init ./my-world --demo`.*

---

## Principais recursos

- **Criação local de ambientes Apache-2.0 (`--max-splats` e ajuste global `pycolmap` opcional):** Execute apenas os comandos da linha de comando `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` e `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>` para reconstruir ambientes seguros para uso comercial SH0 com `facebook/map-anything-apache`, ajuste global opcional automático BSD-3 `pycolmap` (`1.74–2.56 cm` ATE de 360°), `OPPOSITE_VIEW_COLLAPSE` controle de qualidade e ajuste em três etapas (`0.60x` `points3D.bin` subamostragem de sementes + nativo `Brush v0.3.0 --max-splats` + ajuste pós-Brush).
- **256 MiB Streaming `.ply` Compaction & Capture-Aware `WalkGrid`:** Ingestão progressiva de dados em formato de «slabs» `f_rest_*`, que são processados em tempo real e convertidos em dados RUB `.spz` v3 canônicos (`~14x` menores). Importação de poses do COLMAP `images.{bin,txt}` ou `capture.json` para derivar `captureEnvelope` limites, criação de um frustum-fan `WalkGrid` orientado para o hemisfério frontal, que detecta colisões com um disco de segurança `0.55 m`, implementação de um bloqueio de cone de guinada suave no Studio e utilização de um algoritmo binário determinístico glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Reprodutor Web independente HiDPI `26.85 KiB` e Demonstração ao vivo em 360°:** Reprodutor HiDPI WebGL2 baseado em `ResizeObserver` (`preserveDrawingBuffer: false`, com ajuste de escala HiDPI EWA, alinhamento 3D CSS-px Retina `dpr=2` / móvel) que pode ser exportado para GitHub Páginas ou para o itch.io `.zip` (apenas para escrita, formato PKZIP) com `WalkGrid` restrição de área, touchpad móvel `44x44` px, névoa de profundidade da sala, Cartões de História seguros contra XSS, `Clues X/Y` contador, Mapa SVG da cidade com efeito de névoa de guerra (`M`), opção de ativação do ponteiro de bloqueio FPS (`L`), predefinições de qualidade, links profundos permitidos `#room=<id>`, efeitos sonoros acústicos da sala, armazenamento web zero e recurso de fallback 2D.
- **Interface de tempo de execução compatível com vários mecanismos (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Execute `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` para gerar dados normalizados (SH0) que garantam a precisão (`.spz` v3, COLMAP `.ply` ou `KHR_gaussian_splatting` `.splat.glb` verificados nativamente no **Blender 5.3.0**), dados que estejam coregistrados (`room.collision.glb`, `world.cw.json`) e que ativem funções de tempo de execução sem a necessidade de plugins (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e UE5 `import_charter_world.py`, gerando `PlayerStart` e marcando `TriggerBox` atores).
- **Ambiente de execução mínimo e cadeia de fornecimento verificável:** Inclui estritamente **3 dependências de tempo de execução** (`sharp`, `ws`, `zod`) — React é apenas para construção (`devDependencies`) e `@google/genai` é uma dependência opcional, carregada de forma preguiçosa com `GENIE_SDK_NOT_INSTALLED` e sem vazamento de tipo `.d.ts` — suportado por um ficheiro de bloqueio offline com 34 componentes CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) e `dependency-review.yml` com hash SHA.
- **Portais 3D, Pontos de Interesse, Auditoria da Cidade e Pacotes Portáteis:** Sinalizadores de detecção de caminhos (`setsFlag` / `requiresFlag` / `lockedMessage`), detecção estática de áreas ou salas inacessíveis ou de bloqueios temporários através da **Auditoria da Cidade** e `bundle inspect`, aplicação de `--commercial-only` / `--strip-nc` restrições de licença SPDX em todos os pacotes, para jogadores na web e pacotes do motor do jogo, ou transmissão de modelos de mundo de código aberto (`Zing-0.5` / `Iris-5B`) e `@ai-rpg-engine/sidecar` Modo de Jogo.

---

## Guia rápido (`$0.00` Estúdio local, criação, player e exportação para engine)

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, 20.4k-21.8k thin-surfel .spz v3)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a splat-capped room
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Superfície completa da CLI

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--dry-run] [--force-collapse] [--json]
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

### Construa, verifique e audite a partir do código-fonte

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/generate-prod-sbom.mjs > /dev/null
node scripts/verify-reproducible-build.mjs
```

---

## Worker GPU de código aberto opcional (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090 / CUDA locais ou túneis SSH do Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Use a **Sonda do Worker** na barra superior (`GET /api/worker/probe`) dentro do Estúdio para inspecionar `worker.hello` recursos sem interromper o estado atual da GPU.

---

## Segurança, modelo de ameaças e matriz de confiança

- **Dados acessados versus não acessados:** Armazena o JSON do mundo criado pelo utilizador, âncoras JPEG, ficheiros `.spz` carregados (limite de `96 MiB`), e dados de ambiente `.ply` transmitidos em fluxo (limite de `256 MiB`, formato binário progressivo-slab LE, limite `32 MiB` ASCII, limite de análise do cabeçalho `16 KiB`, mutex de execução única, limite de tempo de transmissão `30 s`), ficheiros de pose COLMAP (limite `16 MiB`), `.cwbundle.tgz` arquivos (limite `256 MiB` gzip-bomb, proteção tar que permite apenas ficheiros regulares, SHA-256 verificação), o Web Player estático e as exportações multi-motor (apenas escrita em PKZIP, superfície de análise ZIP nula) e os registos locais de gastos/sessão, estritamente dentro de `--data-dir` ou em caminhos de exportação explícitos. Recolhe **telemetria nula**.
- **Isolamento em ambiente de execução e isolamento do «baker» apenas via CLI:** Restringe-se estritamente a `127.0.0.1`, a menos que `--allow-non-loopback` seja fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`). `src/server/bake-runner.ts` é importado exclusivamente por `src/server/cli.ts` (importação transitiva nula a partir de `studio-server.ts`), rejeita os primeiros argumentos `-` e os links simbólicos, aplica as listas de permissões `realpathSync` + nome de ficheiro executável, executa com `shell: false`, define `PYTHONNOUSERSITE=1` e remove todos os tokens ambientais dos ambientes secundários. O Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), transmissão de RAM apenas de leitura com lista de permissões de enumeração em `/export/engine.zip`, lista de permissões de ambiente secundário + `__proto__` bloqueio + limites de enquadramento LSP, SHA-256 CSRF seguro em termos de tempo + CSP estrito (`z.config({ jitless: true })`) e cargas úteis RLE limitadas por Zod `WalkGrid`. O servidor `play` serve `dist/player/` a partir de uma lista de permissões pré-carregada no arranque e apenas dos ficheiros de âncora do projeto declarados (`0` CodeQL alertas, `405` em mutações).
- **Saída de rede, higiene da cadeia de fornecimento e limites de gastos:** As chamadas de saída estão desativadas por predefinição; as transmissões em fluxo para a nuvem (opt-in) `genie-4` requerem `GEMINI_API_KEY`, o par opcional `@google/genai` e limites persistentes `SpendGuard`. A rotação de credenciais (`OSPS-BR-07.02`) e a governação de SCA/licenças (`OSPS-VM-05`) estão documentadas em [SECURITY.md](SECURITY.md) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Controle de confiança e verificação | Status v0.8.0 | Verificação |
|---|---|---|
| OpenSSF Melhores práticas e linha de base OSPS | #17933: Aprovado com 100% · Prata 98% | Linha de base OSPS L1 100% e L2 100%; Pontuação fixada de dependências, fuzzing, vulnerabilidades, SAST, testes de CI, empacotamento e 5ª versão imutável consecutiva |
| Análise estática (CodeQL) | 0 alertas abertos | Zero alertas abertos no servidor, cliente, player, ingestor de streaming, gate COLMAP, criador CLI e exportadores de engine |
| Testes automatizados de unidade, matemática e tempo de execução | Aprovado (221/221) | 39 conjuntos de testes Vitest (sem jsdom), incluindo 4 máquinas de estado de tempo de execução do navegador/reprodutor, bake --max-splats, sobreposição HF com falha segura e controles de sandbox |
| Teste baseado em propriedades | Aprovado (9 conjuntos de testes) | Conjuntos de testes de verificação rápida direta que abrangem WalkGrid RLE, codecs, transformações, alcance, tar, zip, caminhos e RPC de sidecar |
| Barreira unificada de cobertura de código V8 | >= 90% / 80% | Barreira rígida de CI (92,9% de instruções, 82,6% de ramificações) em módulos compartilhados, servidor, adaptadores e tempo de execução do navegador/reprodutor |
| Teste WebGL2 e WCAG 2.1 AA em 3 navegadores | 0 violações (23 auditorias) | Playwright WebGL2 + axe-core em Chromium e Firefox (ubuntu-24.04) e WebKit (macos-15); importação nativa de Blender 5.3.0 .splat.glb/.collision.glb verificada |
| Tempo de execução leve e SBOM CycloneDX offline | 3 dependências de tempo de execução · 34 nós SBOM | Apenas sharp, ws, zod em tempo de execução (0 React, 0 @google/genai); scripts fixados no arquivo lockfile-pinned scripts/generate-prod-sbom.mjs, THIRD_PARTY_NOTICES.md, dependência fixada por SHA dependency-review.yml |
| Construção reproduzível e atestações | REPRODUCIBLE_BUILD_OK | Paridade de construção entre plataformas em cliente, reprodutor, servidor e pacote npm; Node 24 OIDC, proveniência Sigstore, SHA256SUMS e GitHub Lançamentos Imutáveis |
| Itens OpenSSF Gold de várias organizações | Marcos aberto | Organização com um único mantenedor (fator de risco 1); caminho com vários mantenedores documentado em GOVERNANCE.md |

Verifique qualquer lançamento de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Relate vulnerabilidades de forma privada através de [GitHub Avisos de Segurança](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Demonstração ao vivo de 3DGS dual 360°](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeiros passos, Modo Estúdio e Reprodução, Criação local de sala Apache-2.0, Guia de exportação para vários mecanismos (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), Referência de CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Avisos de terceiros](THIRD_PARTY_NOTICES.md)** · **[Guia de contribuição](CONTRIBUTING.md)** · **[Código de conduta](CODE_OF_CONDUCT.md)** · **[Registro de alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
