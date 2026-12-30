<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Estúdio de mundos vivos e 3DGS exploráveis — gere ambientes Apache-2.0 seguros para uso comercial localmente ou no Colab, povoe cenas com figuras 3D ancoradas ao piso, objetos multiestado, combate tático, negociação pacífica, equipamento de 5 espaços, memória de NPCs, missões, salvamentos em sandbox de 4 níveis e vozes pré-renderizadas offline a <code>-18 LUFS</code>, publique um player Web independente HiDPI de <code>26.39 KiB</code> (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Jogar a demo viva de The Chapel Threshold →</a>) e exporte pacotes congelados <code>cw_schema_version: "1.0"</code> para Godot 4, Unity 6, Unreal Engine 5 e glTF / Blender 5.3.</strong>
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

Asseme localmente ambientes 3D Gaussian Splatting seguros para uso comercial e compatíveis com Apache-2.0, a partir de vídeos ou fotos capturadas com dispositivos móveis (`facebook/map-anything-apache` + ajuste global opcional do pacote BSD-3 `pycolmap` + `Brush v0.3.0`, ambiente único ou `--batch`) ou no Google Colab (`bake --colab`), ou importe qualquer varredura do mundo real `.spz` / `.ply` de até `256 MiB` com compactação de streaming automática `14x` SH0 `.spz` v3. Nivele e classifique os ambientes a 60 FPS em um estúdio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310` com `Ctrl+K` salto rápido, desfazer/refazer em `25` etapas e visualizações ao vivo de mesa giratória em 8 direções), crie ou importe via CLI (`import-sprite`) modelos 3D de personagens e objetos multi-estado `prop-strip` (`<= 128 KiB` com borda RGBA expandida WebP), crie encontros baseados em turnos, diálogos pacíficos, 5 opções de equipamentos, disposição/memória de NPCs, itens, negociação com comerciantes, missões em várias etapas e `-18 LUFS` arquivos de áudio Kokoro pré-renderizados offline (`bake-voices`) com auditoria de alcance em 5 etapas (`charter-worlds audit`), publique um player web independente e otimizado HiDPI `26.39 KiB` sem React (com 4 níveis de salvamento em sandbox, mapa da cidade com viagem rápida para ambientes visitados, controles padrão de gamepad, `?` sobreposição de ajuda, WebAudio efeitos sonoros ambiente e efeitos sonoros de RPG, legendas WCAG 2.1 AA e modelos 3D e elementos RPG estritamente "lazy" `5.49 KiB` + `123.20 KiB` puros para navegador), ou exporte pacotes de gatilhos congelados e aditivos `cw_schema_version: "1.0"` para **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`, verificado no Blender 5.3.0 nativo)**.

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*Experimente a demonstração interativa dual-360° Apache-2.0/MIT **[The Chapel Threshold Living Showcase](https://charter-worlds.github.io/charter-worlds/demo/)** em WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ SHA imutável `f2b1fdbc`), crie uma demonstração RPG interativa offline com `npx charter-worlds init ./my-world --demo --living`, crie uma cidade inicial com vários gêneros selecionados com `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town` ou crie uma demonstração pura sem elementos de RPG com `npx charter-worlds init ./my-world --demo`.*

---

## Principais recursos

- **Plantas de ambientes** — Teste a colisão, os pontos de inspeção e os gatilhos de portas antes de renderizar. [Experimente uma planta de ambiente](site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking) com `charter-worlds export engine ./my-world --target godot --blockout ./plan.json --out ./pack`.

- **Mundos Vivos (`v1.2.0`) — Encontros, combate em turnos, cognição de NPCs, equipamento de 5 slots e demonstração *The Chapel Threshold*:** Crie encontros de combate em turnos, negociação pacífica `pacify-hostile`, cognição de NPCs segura por facção e memória limitada de testemunhas (`attitudeDelta`, `minAttitude`), conjuntos de equipamento de 5 slots (bônus de teste de habilidade com `effectiveStat()`), recuperação por retrocesso após derrota, consumíveis, escambo com mercadores `barter-swap`, missões de múltiplos estágios, miniaturas 3D giratórias em 1/4/8 direções e objetos 3D `prop-strip` de 1–8 quadros (`import-sprite`), além de vozes Kokoro pré-renderizadas offline a `-18 LUFS` (`bake-voices` via peer opcional `@mcptoolshop/voice-soundboard-core`). O `CharterRpgSession` puro para navegador (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`) carrega sob demanda (`123.20 KiB` gz9, `0 B` em passeios puros) com HUD de encontro WCAG 2.1 AA + histórico de combate, inventário `Bag (I)`, `Quests (J)`, `Prop Choice`, `Dialogue`, `Saves`, indicador de disposição, efeitos e atenuação WebAudio, e salvamentos em sandbox de 4 níveis (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> códigos `CW1.`, zero acessos a armazenamento em passeios ou mundos `ephemeral`).
- **Baking local e no Colab de salas e cidades Apache-2.0 (`--max-splats`, BA com `pycolmap`, `--batch` e `--colab`):** Execute exclusivamente via CLI `charter-worlds doctor --bake [--colab]`, `charter-worlds inspect colmap <dir>` e `charter-worlds bake` (sala única ou `--batch <room=dir>`) localmente ou via `@mcptoolshop/colab-compute` (particionamento `T4` / `2x T4`) com `facebook/map-anything-apache`, ajuste global de feixes BSD-3 opcional via `pycolmap` (`1.74–2.56 cm` ATE 360°), filtro `OPPOSITE_VIEW_COLLAPSE` e limitação de splats em 3 etapas (`Brush v0.3.0`).
- **Compactação `.ply` em streaming de até 256 MiB e `WalkGrid` ciente da captura:** A ingestão progressiva em blocos remove `f_rest_*` em tempo real gerando `.spz` v3 RUB canônico (`~14x` menor). Importe poses COLMAP `images.{bin,txt}` ou `capture.json` para derivar limites `captureEnvelope`, colisão `WalkGrid` em leque de frustum no hemisfério frontal com disco de folga inicial de `0.55 m`, trava suave de cone de guinada no Studio e `room.collision.glb` glTF 2.0 binário congelado com `cw_schema_version: "1.0"` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`, `CW_Occupant_*`).
- **Web Player independente HiDPI de `26.39 KiB` e demonstração viva dual em 360°:** O player WebGL2 HiDPI orientado por `ResizeObserver` (núcleo `27,026 B` gz9 `<= 27.5 KiB`; módulos sob demanda `foley-synth`, `town-map`, `player-help`, `gamepad-input`, `standee-pass` e `rpg-engine`; `preserveDrawingBuffer: false`) exporta para o GitHub Pages ou para um `.zip` do itch.io (PKZIP somente escrita) com contenção de paredes `WalkGrid` e NPCs/objetos sólidos, compatibilidade com iframe sandbox opaco, touch pad móvel de `44x44` px, suporte a controle padrão (Gamepad), sobreposição de ajuda de comandos `?`, névoa de profundidade por sala, gavetas de história e RPG seguras contra XSS, contador `Clues X/Y`, mapa SVG com névoa de guerra (`M`) e viagem rápida para salas visitadas, trava opcional de ponteiro FPS (`L`), predefinições de qualidade, deep-links `#room=<id>` permitidos, Foley acústico com atenuação de voz WebAudio e efeitos de RPG, zero armazenamento web em passeios/mundos `ephemeral`, e fallback para âncora 2D.
- **Pacotes multi-engine congelados `cw_schema_version: "1.0"` (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** Execute `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` para emitir splats SH0 normalizados (`.spz` v3, `.ply` COLMAP ou `.splat.glb` `KHR_gaussian_splatting` ratificado e verificado nativamente no **Blender 5.3.0**), `room.collision.glb` corregistrado (`CW_Occupant_*` com extras aditivos de combate/facção, `CW_Hotspot_*` multiestado com `propMachine` e `prop-strip`, `cw_schema_version: "1.0"`), `world.cw.json` (`propStates[]`, `questsSummary[]`, `equipmentSummary` e `voiceStems[]` aditivos), `sprites/*` e `voices/*` declarados, `rpg/content-pack.json` opcional e gatilhos de tempo de execução sem dependência de plugins (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs` e `import_charter_world.py` para UE5).
- **Auditoria polinomial de 5 etapas (`charter-worlds audit`), portões SPDX e cadeia de suprimentos verificável:** Verifique estaticamente a alcançabilidade de salas, flags, grades de itens, missões, sumidouros Tarjan-SCC de objetos, RNG, combate e bloqueio WalkGrid-NPC no Studio, `charter-worlds audit` e `bundle inspect`; aplique portões de licença SPDX `--commercial-only` / `--strip-nc` em pacotes, Web Players, sprites, vozes e exportações de engine, sustentado por `13` dependências de execução estritamente permissivas (`0` React, peers opcionais `@google/genai` e `@mcptoolshop/voice-soundboard-core`), um SBOM CycloneDX offline de `48` componentes fixado ao lockfile (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), verificações de fronteira `@dogfood-lab/atlas@1.29.0` e `dependency-review.yml` fixado por SHA.

---

## Início rápido (`$0.00` estúdio local, criação, player e exportação para engine)

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: import 1/4/8-direction turnaround standees or prop-strip sheets from CLI
charter-worlds import-sprite ./my-world --room chapel-nave --occupant oathbound-sentinel --frames-dir ./sentinel-8dir --license MIT

# Optional: check local Apache-2.0 baking toolchain (or Google Colab T4 / 2x T4 sharded baking)
charter-worlds doctor --bake
charter-worlds doctor --bake --colab --json
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000
charter-worlds bake --batch cloister-courtyard=./courtyard-frames --batch chapel-nave=./nave-frames --data-dir ./my-world --colab --colab-gpu T4 --colab-cap 5.0 --dry-run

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
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>] [--name <title>] [--force] [--pretty] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>] (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>) | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>] [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake --batch <room=dir> [--batch <room=dir>...] [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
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
  --json                   Emit machine-readable JSON output
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### Crie, verifique e audite a partir do código-fonte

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

Use a **Sonda do Worker** na barra superior (`GET /api/worker/probe`) dentro do estúdio para inspecionar `worker.hello` recursos sem interromper o estado atual da GPU.

---

## Segurança, modelo de ameaças e matriz de confiança

- **Dados acessados vs. não acessados:** Armazena o JSON do mundo criado pelo usuário, âncoras JPEG, `.spz` carregados (limite de `96 MiB`), e dados de sala transmitidos `.ply` (`256 MiB`, binário LE progressivo, limite de `32 MiB`, limite ASCII, `16 KiB`, mutex de execução única, `30 s`, tempo limite da transmissão), arquivos de pose COLMAP (limite de `16 MiB`), `.cwbundle.tgz` (limite de `256 MiB`, proteção tar apenas para arquivos regulares, SHA-256, verificação), Web Player estático e exportações multi-engine (PKZIP somente para gravação, superfície de análise ZIP zero), e registros locais de gastos/sessão estritamente dentro de `--data-dir` ou caminhos de exportação explícitos. Coleta **telemetria zero**.
- **Contenção em sandbox de tempo de execução e isolamento do "baker" apenas via CLI:** Vincula-se estritamente a `127.0.0.1`, a menos que `--allow-non-loopback` seja fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`). `bake-runner.ts`, `colab-bake.ts`, `sprite-importer.ts` e `voice-baker.ts` são importados exclusivamente por `src/server/cli.ts` (importação transitiva zero de `studio-server.ts`), rejeita as flags e links simbólicos iniciais `-`, aplica `realpathSync` + listas de permissão de nomes de arquivos executáveis, executa com `shell: false`, define `PYTHONNOUSERSITE=1` e remove todos os tokens ambientais dos ambientes filhos. O Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), streaming de RAM somente leitura com lista de permissão de enumeração em `/export/engine.zip`, `GET /api/health` sem segredos, lista de permissão de ambiente secundário + `__proto__`, bloqueio + limites de quadro LSP, SHA-256 CSRF seguro em termos de tempo + CSP estrito (`z.config({ jitless: true })`) e cargas úteis RLE limitadas por Zod `WalkGrid`. O servidor `play` serve `dist/player/` a partir de uma lista de permissão pré-carregada no início e apenas âncoras de projeto declaradas (`0`, CodeQL alertas, `405` em mutações).
- **Saída de rede, higiene da cadeia de suprimentos e limites de gastos:** As chamadas de saída são desativadas por padrão; a ativação de "bursts" de nuvem `genie-4` requer `GEMINI_API_KEY`, o "peer" opcional `@google/genai` e limites persistentes `SpendGuard`. A rotação de credenciais (`OSPS-BR-07.02`) e a governança de SCA/licenças (`OSPS-VM-05`) estão documentadas em [SECURITY.md](SECURITY.md) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Controle de Confiança e Verificação | v1.2.0 Status | Verificação |
|---|---|---|
| OpenSSF Melhores Práticas e Linha de Base OSPS | #17933: Aprovado em 100% · Prata 98% | Linha de Base OSPS L1 100% e L2 100%; Scorecard com dependências fixas, fuzzing, vulnerabilidades, SAST, testes de CI, empacotamento e lançamentos imutáveis consecutivos |
| Análise estática e mapa de limites | 0 CodeQL alertas · 14 partes do Atlas | Zero alertas abertos CodeQL em servidor, cliente, player, codecs, tempo de execução RPG, "bakers" e exportadores; verificação @dogfood-lab/atlas 1.29.0 (0 não atribuídos) |
| Testes automatizados de unidade, matemática e tempo de execução | Aprovado (590/590 + 30 py) | 86 suítes Vitest (zero jsdom) + 30 testes de referência de CPU Python cobrindo rotas do Living Showcase, combate/cognição/equipamento/memória, v0.9.0–v0.12.0, CLI de auditoria/importação de sprite, exportações de esquema congelado 1.0 e controles de sandbox |
| Fuzzing baseado em propriedades e testes de carga | Aprovado (18 suítes + 7 dias de teste de carga) | Suítes de teste rápido direto + daily soak.yml (1.000 cargas úteis adversárias DoS e teste de carga de vazamento de memória de 500 sessões < 32 MiB) em Living Worlds, codecs, WalkGrid RLE, alcance, tar, zip, caminhos e RPC secundário |
| Portão unificado de cobertura de código V8 | >= 90% / 80% | Portão de CI rígido (89,61% de instruções, 80,65% de ramificações, 88,75% de funções, 90,91% de linhas) em módulos compartilhados, servidor, adaptadores e tempo de execução do navegador/player |
| 3 navegadores WebGL2 e CI WCAG 2.1 AA | 0 violações (87 auditorias) | Playwright WebGL2 + axe-core em Chromium, Firefox e WebKit (ubuntu-24.04 + soak macos-15); 4 tempos de execução stateHash + iframe isolado opaco CW1. recarregar; 26,39 KiB, player principal gz9; importação nativa do Blender 5.3.0 verificada |
| Tempo de execução permissivo e SBOM offline CycloneDX | 13 dependências permissivas · 48 nós SBOM | Tempo de execução puramente MIT/Apache-2.0 (0 React, 0 @google/genai, 0 voice-soundboard-core); scripts/generate-prod-sbom.mjs com arquivos de dependência fixos, THIRD_PARTY_NOTICES.md, SHA-pinned dependency-review.yml |
| Construção reproduzível e atestações | REPRODUCIBLE_BUILD_OK | Paridade de construção entre plataformas em cliente, player, servidor e npm pack; Node 24 OIDC, proveniência Sigstore, SHA256SUMS e GitHub, lançamentos imutáveis |
| Itens Gold multi-organização OpenSSF | Marcos abertos | Organização de um único mantenedor (fator de risco 1); caminho multi-mantenedor documentado em GOVERNANCE.md |

Verifique qualquer lançamento de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-1.2.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Relate vulnerabilidades em particular através de [GitHub Avisos de Segurança](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Demonstração 3DGS Dual-360° ao vivo](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página de destino](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Primeiros passos, Modo Studio e de reprodução, Criação de sala local Apache-2.0, Guia de exportação multi-engine (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3), Referência de CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Avisos de terceiros](THIRD_PARTY_NOTICES.md)** · **[Guia de contribuição](CONTRIBUTING.md)** · **[Código de conduta](CODE_OF_CONDUCT.md)** · **[Registro de alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
