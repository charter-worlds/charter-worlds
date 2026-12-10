<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake Apache-2.0 rooms locally in under 60 s, stream-compact <code>.ply</code> scans up to 256 MiB (14x smaller <code>.spz</code> v3), extract capture-aware 10 cm collision, publish a <code>27 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

Crie localmente salas 3D Gaussian Splatting compatíveis com uso comercial Apache-2.0 a partir de vídeos ou fotos capturadas com dispositivos móveis (`facebook/map-anything-apache` + `Brush v0.3.0`), ou importe qualquer varredura `.spz` / `.ply` do mundo real de até `256 MiB` com compactação automática de streaming `14x` SH0 `.spz` v3. Nivele e classifique as salas a 60 FPS em um estúdio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), importe poses COLMAP para colisões de 10 cm com reconhecimento de captura (`WalkGrid` + binário glTF 2.0 `room.collision.glb`), conecte as salas com portais de porta 3D e pontos de interesse inspecionáveis verificados por uma auditoria fixa da **Cidade**, publique um player web autônomo sem React `27.0 kB` com toque móvel ou exporte pacotes reproduzíveis com gatilhos para **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`)**. Experimente a **[Demonstração Interativa de 3 Salas ao Vivo](https://charter-worlds.github.io/charter-worlds/demo/)** diretamente no seu navegador.

---

## Principais Capacidades

- **Baking local Apache-2.0 e verificação de saúde de poses COLMAP:** Execute exclusivamente via CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` e `charter-worlds bake <framesDir|clip.mp4> --room <id>` para reconstruir salas SH0 próprias para uso comercial em menos de 60 segundos com `facebook/map-anything-apache` + `Brush v0.3.0`, detecção automática de `OPPOSITE_VIEW_COLLAPSE` e zero superfície de subprocessos HTTP no Studio.
- **Compactação em streaming de `.ply` de 256 MiB e `WalkGrid` ciente da captura:** A ingestão em blocos progressivos remove `f_rest_*` em tempo real para `.spz` v3 RUB canônico (`~14x` menor). Importe poses COLMAP `images.{bin,txt}` ou `capture.json` para derivar os limites `captureEnvelope`, colisão `WalkGrid` em leque orientado de hemisfério frontal com disco livre de spawn de `0.55 m`, trava suave do cone de guinada no Studio e `room.collision.glb` glTF 2.0 binário determinístico (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`).
- **Scripts de runtime multi-engine jogáveis (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Execute `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (ou exporte direto do Studio) para emitir splats normalizados SH0 honestos (`.spz` v3, `.ply` COLMAP ou `.splat.glb` ratificado `KHR_gaussian_splatting`), `room.collision.glb` co-registrado, `world.cw.json` e gatilhos de runtime prontos para compilar sem imports de plugins de terceiros (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e `import_charter_world.py` do UE5 criando `PlayerStart` + atores `TriggerBox` marcados).
- **Névoa de profundidade por shader, gradação, recorte AABB e normalização de varreduras:** Predefinições de coordenadas não destrutivas `opengl-y-up`, `opencv-y-down` e `z-up`, compensação alfa Mip-Splatting `FLAG_ANTIALIASED` do Niantic SPZ, exposição segura com alfa pré-multiplicado, matiz RGB, névoa de profundidade exponencial, caixas de recorte AABB no espaço do mundo, co-transformações rígidas de portais/hotspots/`captureEnvelope` e `[Auto-Center & Floor]`.
- **Web Player autônomo imersivo de `27.0 kB` sem React (`init --demo`, `play`, `export player`):** Exporte qualquer cidade para o GitHub Pages ou um `.zip` pronto para itch.io (PKZIP somente gravação) com contenção de paredes `WalkGrid`, controle tátil móvel de `44x44` px, névoa de profundidade por sala, cartões de história protegidos contra XSS, contador `Clues X/Y`, mapa SVG com névoa de guerra (`M`), trava de ponteiro FPS opcional (`L`) + retículo `[E]`, predefinições `64k`/`262k`/`524k`, links diretos permitidos `#room=<id>`, Foley acústico por sala, zero armazenamento web e fallback de âncora 2D.
- **Portais 3D, hotspots, Town Audit de ponto fixo e pacotes portáteis:** Conecte flags de descoberta (`setsFlag` / `requiresFlag` / `lockedMessage`), detecte estaticamente salas inacessíveis ou travamentos suaves com **Town Audit** e `bundle inspect`, aplique barreiras de licença SPDX `--commercial-only` / `--strip-nc` em pacotes, Web Players e packs de engine, ou transmita modelos de mundo abertos (`Zing-0.5` / `Iris-5B`) e o modo de jogo `@ai-rpg-engine/sidecar`.

---

## Início Rápido (`$0.00` Studio Local, Criação, Player e Exportação para Engine)

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a room from video or photos
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset fast-5k

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### Superfície Completa da CLI

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--dry-run] [--force-collapse] [--json]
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

### Construa, Verifique e Audite a partir do Código Fonte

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

Para GPUs locais RTX 5090 / CUDA ou túneis SSH Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Use a **Sonda do Worker** na barra superior (`GET /api/worker/probe`) dentro do Studio para inspecionar `worker.hello` capacidades sem interromper o estado atual da GPU.

---

## Segurança, Modelo de Ameaças e Matriz de Confiança

- **Dados acessados versus não acessados:** Armazena o JSON do mundo criado pelo usuário, âncoras JPEG, arquivos `.spz` carregados (limite de `96 MiB`), e dados de ambiente `.ply` transmitidos (limite de `256 MiB`, formato binário progressivo-slab LE, limite `32 MiB` ASCII, limite de verificação do cabeçalho `16 KiB`, mutex de execução única, limite de tempo de transmissão `30 s`), arquivos de pose do COLMAP (limite `16 MiB`), arquivos `.cwbundle.tgz` (limite `256 MiB` gzip-bomb, proteção tar que permite apenas arquivos regulares, verificação SHA-256), o Web Player estático e as exportações multi-engine (somente gravação em PKZIP, superfície de análise ZIP zero), e os registros locais de gastos/sessão estritamente dentro de `--data-dir` ou em caminhos de exportação explícitos. Coleta **dados de telemetria zero**.
- **Contenção em sandbox em tempo de execução e isolamento do baker apenas via CLI:** Vincula-se estritamente a `127.0.0.1`, a menos que `--allow-non-loopback` seja fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`). `src/server/bake-runner.ts` é importado exclusivamente por `src/server/cli.ts` (importação transitiva zero de `studio-server.ts`), rejeita os primeiros argumentos `-` e links simbólicos, aplica as listas de permissão `realpathSync` + nome base executável, executa com `shell: false`, define `PYTHONNOUSERSITE=1` e remove todos os tokens ambientais dos ambientes filhos. O Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), streaming de RAM somente leitura com lista de permissão de enumeração em `/export/engine.zip`, lista de permissão de ambiente secundário + bloqueio `__proto__` + limites de quadro LSP, CSRF SHA-256 seguro em termos de tempo + CSP estrito (`z.config({ jitless: true })`) e cargas úteis RLE limitadas pelo Zod `WalkGrid`. O servidor `play` serve `dist/player/` a partir de uma lista de permissão pré-carregada no início e apenas das âncoras do projeto declaradas (`0`, alertas CodeQL, `405` em mutações).
- **Saída de rede e limites de gastos:** As chamadas de saída são desativadas por padrão; as transmissões em nuvem opcionais `genie-4` exigem `GEMINI_API_KEY` e limites persistentes `SpendGuard`.

| Controle de Confiança e Verificação | Status v0.7.0 | Verificação |
|---|---|---|
| Pontuação OpenSSF e Melhores Práticas | 8.2 / 10 · 191% | Pontuação B (Lançamentos Assinados 9, Fuzzing, Dependências Fixadas, Vulnerabilidades, SAST, Testes de CI, Embalagem 10/10); Melhores Práticas #17933 com 100% de aprovação e 91% de prata |
| Análise estática (CodeQL) | 0 alertas abertos | Zero alertas abertos em servidor, cliente, player, ingestor de streaming, portão COLMAP, criador CLI e exportadores de engine |
| Testes automatizados de unidade, matemática e integração | Aprovado (195/195) | 37 suítes Vitest cobrindo ingestão .ply de streaming, captureEnvelope, integridade COLMAP, isolamento do criador CLI, WalkGrid, glTF 2.0, 4 destinos de engine + controles de sandbox |
| Fuzzing baseado em propriedades | Aprovado (9 suítes) | Suítes de verificação direta cobrindo RLE WalkGrid, codecs, transformações, alcance, tar, zip, caminhos e RPC secundário |
| V8 cobertura de código | >= 90% / 80% | Barreira de CI rigorosa (92,6% de instruções, 81,5% de ramificações) para o código compartilhado, do servidor e do adaptador |
| CSP e WCAG 2.1 AA reais para navegadores | 0 violações (23 auditorias) | Chromium e axe-core em modo headless, aplicados em Studio, COLMAP Pose Import, WalkGrid, Atmosphere, modal de exportação do Engine, subcaminho Player e demonstração ao vivo com 3 salas |
| Consistência reprodutível da construção | REPRODUCIBLE_BUILD_OK | Verificação da construção multiplataforma para cliente, player, servidor e resultados do pacote npm |
| Dependências, SAST e Atestações | 0 CVEs + Imutável | Auditoria npm limpa para a raiz e o site, ESLint + cabeçalhos SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore e GitHub Lançamentos Imutáveis |
| Itens OpenSSF Gold de várias organizações | Marcos abertos | Organização com um único mantenedor (fator de risco 1); caminho com vários mantenedores documentado em GOVERNANCE.md |

Verifique qualquer lançamento de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Relate vulnerabilidades de forma privada através de [GitHub Avisos de Segurança](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Demonstração 3DGS interativa ao vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Introdução, Modo Studio e Modo de Reprodução, Criação local de sala Apache-2.0, Guia de exportação multi-engine (Godot 4 · Unity 6 · UE5 · glTF), Referência CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Guia de contribuição](CONTRIBUTING.md)** · **[Código de conduta](CODE_OF_CONDUCT.md)** · **[Registro de alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
