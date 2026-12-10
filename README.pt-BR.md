<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — normalize any <code>.spz</code>/<code>.ply</code> scan, extract walkable geometry &amp; shader mood, publish a <code>26.0 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export co-registered 1-click packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

Importe qualquer digitalização 3D do mundo real usando Gaussian Splatting (`.spz` / `.ply`), ajuste e classifique-a de forma não destrutiva a 60 FPS em um estúdio `$0.00` local-first WCAG 2.1 AA (`127.0.0.1:4310`), extraia uma colisão de 10 cm que possa ser percorrida e que não seja afetada pelo teto (`WalkGrid` + binário glTF 2.0 `room.collision.glb`), conecte as salas com portais de porta 3D e pontos de interesse inspecionáveis verificados por um **Town Audit**, publique um Web Player autônomo sem React `26.0 kB` ou exporte pacotes de registro único para **Godot 4, Unity 6, Unreal Engine 5 e glTF 2.0 (`KHR_gaussian_splatting`)**. Experimente a **[Demonstração Interativa de 3 Salas](https://charter-worlds.github.io/charter-worlds/demo/)** diretamente no seu navegador.

---

## Principais Capacidades

- **Geometria transitável (`WalkGrid` + `room.collision.glb`):** Extraia campos de altura 2.5D de 10 cm que não são afetados pelo teto, de nuvens 3DGS arbitrárias, com substituições de bloqueador/ponte do Studio 2D, colisão de parede de cápsula deslizante suave e escalada de degraus no Web Player, e malhas binárias determinísticas glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, voltadas para dentro `CW_Wall_Collider`, mais marcadores espaciais incorporados `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*` e `CW_Hotspot_*`).
- **Exportação multi-engine de um clique (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** Execute `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` (ou exporte diretamente do Studio) para criar splats normalizados SH0 (`.spz` v3 em metros RUB, COLMAP canônico `.ply` em metros RDF ou Khronos ratificado `KHR_gaussian_splatting` `.splat.glb` com `COLOR_0` de fallback) emparelhados com `room.collision.glb`, `world.cw.json` de registro (`bakedCentroidRub`, acústica, atmosfera, pontos de geração, portais, pontos de interesse), scripts de colagem de engine seguros para compilação, sem dependências de plug-ins de terceiros, e guias concisos `IMPORT.md`.
- **Névoa de profundidade do shader, gradação, recorte AABB e normalização da digitalização:** Predefinições de coordenadas `opengl-y-up`, `opencv-y-down` e `z-up` não destrutivas, compensação alfa Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting, exposição segura para alfa pré-multiplicado, matiz RGB, névoa de profundidade exponencial, caixas de recorte AABB do espaço mundial, co-transformações rígidas de portal/ponto de interesse e `[Auto-Center & Floor]`.
- **Web Player autônomo imersivo `26.0 kB` sem React (`init --demo`, `play`, `export player`):** Exporte qualquer cidade para GitHub Páginas ou um itch.io `.zip` (somente gravação PKZIP) com WalkGrid de contenção de parede, névoa sutil de profundidade da sala, Lore Cards seguros para XSS, `Clues X/Y` contador, mapa SVG da cidade com névoa de guerra (`M`), ponteiro de bloqueio FPS opcional (`L`) + retículo `[E]`, predefinições de qualidade `64k`/`262k`/`524k`, links profundos permitidos `#room=<id>`, Foley de sala acústica, armazenamento web zero e fallback 2D.
- **Portas 3D, pontos de interesse, Town Audit e pacotes portáteis:** Sinalizadores de descoberta de fios (`setsFlag` / `requiresFlag` / `lockedMessage`), detecte estaticamente salas inacessíveis ou bloqueios suaves por meio do **Town Audit** e `bundle inspect`, aplique portões de licença SPDX `--commercial-only` / `--strip-nc` em todos os pacotes, Web Players e pacotes de engine, ou transmita modelos de mundo de código aberto (`Zing-0.5` / `Iris-5B`) e `@ai-rpg-engine/sidecar` Modo de Jogo.

---

## Início Rápido (`$0.00` Estúdio, Player e Exportação Multi-Engine Local)

Requer **Node.js `>= 22.0.0`** (testado em Linux, macOS e Windows).

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export 1-click co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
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
node scripts/verify-reproducible-build.mjs
```

---

## Trabalhador de GPU de código aberto opcional (`ws://127.0.0.1:8090`)

Para GPUs RTX 5090 / CUDA locais ou túneis SSH do Colab (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Use a **Sonda do Trabalhador** na barra superior (`GET /api/worker/probe`) dentro do Studio para inspecionar as capacidades `worker.hello` sem perturbar o estado ativo da GPU.

---

## Segurança, modelo de ameaças e matriz de confiança

- **Dados acessados versus não acessados:** Armazena o JSON do mundo criado pelo utilizador, âncoras JPEG, fragmentos de sala `.spz`/`.ply` carregados (`96 MiB` / `10M` Gaussian cap), `.cwbundle.tgz` arquivos (`256 MiB` gzip-bomb cap, proteção tar apenas para ficheiros regulares, SHA-256 verificação), Web Player estático e exportações multi-motor (apenas escrita em PKZIP, superfície de análise ZIP nula) e registos locais de gastos/sessão estritamente dentro de `--data-dir` ou caminhos de exportação explícitos. Recolhe **telemetria nula**.
- **Contenção em ambiente de execução (runtime-sandbox):** Vincula-se estritamente a `127.0.0.1`, a menos que `--allow-non-loopback` seja fornecido (`PERM_NON_LOOPBACK_HOST`, saída `1`). O Studio aplica `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), transmissão de RAM apenas de leitura com lista de permissões de enumeração em `/export/engine.zip`, ambiente de subprocesso com lista de permissões + `__proto__` de bloqueio + limites de enquadramento LSP, SHA-256 CSRF seguro em termos de tempo + CSP estrito (`z.config({ jitless: true })`) e cargas úteis RLE limitadas por Zod `WalkGrid`. O servidor `play` serve `dist/player/` a partir de uma lista de permissões pré-carregada no arranque e apenas de âncoras de projeto declaradas (`0` CodeQL alertas, `405` em mutações).
- **Saída de rede e limites de gastos:** As chamadas de saída estão desativadas por padrão; as ativações opcionais `genie-4` na nuvem requerem `GEMINI_API_KEY` e limites persistentes `SpendGuard`.

| Controle de confiança e verificação | Status v0.6.0 | Verificação |
|---|---|---|
| Pontuação OpenSSF e melhores práticas | 8.2 / 10 · 191% | Pontuação B (Lançamentos assinados 9, Fuzzing, Dependências fixas, Vulnerabilidades, SAST, Testes de CI, Embalagem 10/10); Melhores práticas #17933 com 100% de aprovação e 91% de prata |
| Análise estática (CodeQL) | 0 alertas abertos | Zero alertas abertos no servidor, cliente, player, criador e exportadores de engine |
| Testes automatizados de unidade, matemática e integração | Aprovado (169/169) | 33 suítes Vitest cobrindo WalkGrid de extração, glTF 2.0, invariância de covariância, 4 destinos de engine e controles de sandbox |
| Fuzzing baseado em propriedades | Aprovado (8 suítes) | Suítes de verificação direta cobrindo WalkGrid RLE, codecs, transformações, alcance, tar, zip, caminhos e RPC de sidecar |
| Portão de cobertura de código V8 | >= 90% / 80% | Portão de CI rígido (94,4% de instruções, 83,7% de ramificações) em código compartilhado, servidor e adaptador |
| CSP e WCAG 2.1 AA reais do navegador | 0 violações (21 auditorias) | Chromium e axe-core sem cabeça em Studio, WalkGrid, Atmosphere, modal de exportação de engine, player de subcaminho e demonstração de 3 salas |
| Paridade de construção reprodutível | REPRODUCIBLE_BUILD_OK | Verificação de construção multiplataforma em cliente, player, servidor e saídas npm |
| Dependências, SAST e atestações | 0 CVEs + Imutável | Auditoria npm raiz e do site limpa, ESLint + cabeçalhos SPDX, Node 24 OIDC, CycloneDX SBOM, Sigstore e GitHub Lançamentos Imutáveis |
| Itens Gold multi-organização OpenSSF | Marcos abertos | Organização com um único responsável pela manutenção (fator de risco 1); o caminho para múltiplos responsáveis pela manutenção está documentado em GOVERNANCE.md |

Verifique cada lançamento de forma independente:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

Comunique vulnerabilidades de forma confidencial através de [GitHub Avisos de Segurança](https://github.com/charter-worlds/charter-worlds/security/advisories/new) ou consulte [SECURITY.md](SECURITY.md).

---

## Documentação

- **[Demonstração 3DGS interativa](https://charter-worlds.github.io/charter-worlds/demo/)** · **[Página inicial](https://charter-worlds.github.io/charter-worlds/)**
- **[Manual Starlight](https://charter-worlds.github.io/charter-worlds/handbook/)** — Introdução, Modo Estúdio e Modo de Jogo, Guia de Exportação para Múltiplos Motores (Godot 4 · Unity 6 · UE5 · glTF), Referência da CLI/Protocolo, Arquitetura e Matriz de Segurança e Confiança
- **[Governança](GOVERNANCE.md)** · **[Roteiro](ROADMAP.md)** · **[Guia de Contribuição](CONTRIBUTING.md)** · **[Código de Conduta](CODE_OF_CONDUCT.md)** · **[Registo de Alterações](CHANGELOG.md)**

---

## Licença

MIT — consulte [LICENSE](LICENSE).

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
