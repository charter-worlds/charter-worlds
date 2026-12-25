<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; Living Worlds studio — bake commercial-safe Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, multi-state props, tactical combat, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier sandboxed saves &amp; <code>-18 LUFS</code> offline-baked voices, publish a HiDPI <code>26.39 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Play The Chapel Threshold Living Demo →</a>), and export frozen <code>cw_schema_version: "1.0"</code> packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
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

您可以从手持视频或照片中本地渲染出符合商业标准的 Apache-2.0 3D 高斯点云房间（`facebook/map-anything-apache` + 可选的 BSD-3 `pycolmap` 全局捆绑调整 + `Brush v0.3.0`，单个房间或 `--batch`），或者在 Google Colab 上进行渲染（`bake --colab`），或者导入任何真实的 `.spz` / `.ply` 扫描数据，最高可达 `256 MiB`，并进行自动 `14x` SH0 `.spz` v3 流式压缩。在 60 FPS 的 `$0.00` 本地优先的 WCAG 2.1 AA 工作室中调整和分级房间（`127.0.0.1:4310`，具有 `Ctrl+K` 快速跳转、`25` 步撤销/重做功能，以及实时 8 向旋转预览），或者通过 CLI 导入（`import-sprite`）与地面对齐的 3D 角色模型和多状态 `prop-strip` 道具（`<= 128 KiB` 具有纯 RGBA 边框扩展 WebP），创建回合制遭遇、和平对话、5 个装备栏位、NPC 倾向/记忆、物品、商人交易、多阶段任务，以及 `-18 LUFS` 离线渲染的 Kokoro 语音片段（`bake-voices`），并进行 5 轮的可访问性审核（`charter-worlds audit`），发布一个精简的、不使用 React 的 HiDPI `26.39 KiB` 独立 Web 播放器（具有 4 级沙盒存档、已访问房间的城镇地图快速传送、标准游戏手柄控制、`?` 帮助叠加层、WebAudio 环境音效和 RPG 音效、WCAG 2.1 AA 字幕，以及严格的延迟加载 `5.49 KiB` 角色模型 + `123.20 KiB` 纯浏览器 RPG 模块），或者导出可叠加的、冻结的 `cw_schema_version: "1.0"` 触发式资源包，用于 **Godot 4、Unity 6、Unreal Engine 5 和 glTF 2.0（`KHR_gaussian_splatting`，已在原生 Blender 5.3.0 中验证）**。

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*体验实时双 360° Apache-2.0/MIT 许可的 **[教堂门槛沉浸式展示](https://charter-worlds.github.io/charter-worlds/demo/)**，可在 WebGL2 中运行（`huggingface.co/datasets/charter-worlds/demo-showcase` @ 不可变 SHA `f2b1fdbc`）；使用 `npx charter-worlds init ./my-world --demo --living` 构建离线沉浸式 RPG 展示；使用 `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town` 构建精选的多类型起始城镇；或使用 `npx charter-worlds init ./my-world --demo` 构建纯粹的零 RPG 流程演示。*

**发布渠道：** npm 上的稳定版本 `@latest` 是 `0.12.0`（`npx charter-worlds`）。**`v1.0.0-rc.2`** 版本（在正式发布 `v1.0.0` 之前，正在进行自动稳定性测试）可通过 **`npx charter-worlds@next`** 获取。

---

## 主要能力

- **鲜活世界（`v1.0.0-rc.2` / `v0.12.0`）— 遭遇战、回合制战斗、NPC 认知、5 槽位装备与 *The Chapel Threshold* 展示：** 编写回合制战斗遭遇、`pacify-hostile` 和平交涉、阵营安全的 NPC 认知与有界目击记忆（`attitudeDelta`、`minAttitude`）、5 槽位装备配装（`effectiveStat()` 技能检定加成）、战败回溯恢复、消耗品、商人 `barter-swap` 以物易物、多阶段任务、1/4/8 向旋转角色立牌与 1–8 帧 `prop-strip` 3D 道具（`import-sprite`），以及 `-18 LUFS` 离线烘焙 Kokoro 语音（通过可选对等依赖 `@mcptoolshop/voice-soundboard-core` 运行 `bake-voices`）。纯浏览器 `CharterRpgSession`（`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`）按需延迟加载（`123.20 KiB` gz9，纯漫游模式下为 `0 B`），内置 WCAG 2.1 AA 遭遇战 HUD + 战斗日志、`Bag (I)` 配装、`Quests (J)`、`Prop Choice`、`Dialogue`、`Saves`、态度标签、WebAudio 音效提示/闪避压低，以及 4 级沙盒存档（`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.` 存档码，在纯漫游/`ephemeral` 世界中零存储访问）。
- **本地与 Colab Apache-2.0 房间及城镇烘焙（`--max-splats`、`pycolmap` BA、`--batch` 与 `--colab`）：** 在本地或通过 `@mcptoolshop/colab-compute`（`T4` / `2x T4` 分片）运行仅限 CLI 的 `charter-worlds doctor --bake [--colab]`、`charter-worlds inspect colmap <dir>` 和 `charter-worlds bake`（单房间或 `--batch <room=dir>`），集成 `facebook/map-anything-apache`、可选 BSD-3 `pycolmap` 全局光束法平差（`1.74–2.56 cm` 360° ATE）、`OPPOSITE_VIEW_COLLAPSE` 门控以及 3 步高斯点上限控制（`Brush v0.3.0`）。
- **256 MiB 流式 `.ply` 压缩与采集感知 `WalkGrid`：** 渐进式分块流式导入在传输中即时剥离 `f_rest_*`，输出规范 RUB `.spz` v3（体积缩小 `~14x`）。导入 COLMAP `images.{bin,txt}` 或 `capture.json` 位姿以推导 `captureEnvelope` 边界、带 `0.55 m` 出生点净空圆盘的定向前半球视锥扇形 `WalkGrid` 碰撞、Studio 软偏航角锥锁定，以及冻结的 `cw_schema_version: "1.0"` 二进制 glTF 2.0 `room.collision.glb`（`CW_Floor_Nav`、`CW_Wall_Collider`、`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、`CW_Hotspot_*`、`CW_Occupant_*`）。
- **HiDPI `26.39 KiB` 独立 Web 播放器与实时双 360° 鲜活世界展示：** 由 `ResizeObserver` 驱动的 HiDPI WebGL2 播放器（核心 `27,026 B` gz9 `<= 27.5 KiB`；延迟加载 `foley-synth`、`town-map`、`player-help`、`gamepad-input`、`standee-pass` 与 `rpg-engine` 分块；`preserveDrawingBuffer: false`）可导出至 GitHub Pages 或 itch.io `.zip`（只写 PKZIP），支持 `WalkGrid` 墙壁与实体 NPC/道具碰撞约束、不透明沙盒 iframe 兼容、移动端 `44x44` px 触控板、标准游戏手柄支持、`?` 控制帮助浮层、房间深度雾、防 XSS 的设定与 RPG 抽屉、`Clues X/Y` 线索计数器、带已访问房间快速传送的战争迷雾 SVG 城镇地图（`M`）、可选 FPS 指针锁定（`L`）、画质预设、白名单 `#room=<id>` 深链接、带 WebAudio 语音闪避与 RPG 音效的房间声学拟音、纯漫游/`ephemeral` 世界零 Web 存储，以及 2D 锚点回退。
- **冻结的 `cw_schema_version: "1.0"` 多引擎资源包（`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`）：** 运行 `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` 以输出忠实于 SH0 的归一化高斯点云（`.spz` v3、COLMAP `.ply`，或已在原生 **Blender 5.3.0** 中验证的正式 `KHR_gaussian_splatting` `.splat.glb`）、配准对齐的 `room.collision.glb`（含附加战斗/阵营字段的 `CW_Occupant_*`、多状态 `CW_Hotspot_*` `propMachine` 与 `prop-strip`、`cw_schema_version: "1.0"`）、`world.cw.json`（附加 `propStates[]`、`questsSummary[]`、`equipmentSummary`、`voiceStems[]`）、声明的 `sprites/*` 与 `voices/*`、可选 `rpg/content-pack.json`，以及零插件依赖的运行时触发脚本（`CharterRoomController.gd`、`Scripts/CharterRoomTriggers.cs` 和 UE5 `import_charter_world.py`）。
- **5 轮多项式城镇审计（`charter-worlds audit`）、SPDX 门控与可验证供应链：** 在 Studio、`charter-worlds audit` 与 `bundle inspect` 中静态验证房间/标志/物品格/任务/Tarjan-SCC 道具/RNG/战斗/WalkGrid-NPC 可达性，在归档包、Web 播放器、精灵、语音和引擎包上强制执行 `--commercial-only` / `--strip-nc` SPDX 许可证门控，底层依托 `13` 个严格宽松许可的运行时依赖（`0` React，可选 `@google/genai` 与 `@mcptoolshop/voice-soundboard-core` 对等依赖）、离线锁文件固定的 `45` 组件 CycloneDX SBOM（`scripts/generate-prod-sbom.mjs`）、[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)、`@dogfood-lab/atlas@1.29.0` 边界检查，以及 SHA 固定的 `dependency-review.yml`。

---

## 快速入门（`$0.00` 本地工作室、烘焙、玩家和引擎导出）

需要 **Node.js `>= 22.0.0`**（已在 Linux、macOS 和 Windows 上进行测试）。

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds@next init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds@next init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds@next audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds@next play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds@next --data-dir ./my-world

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

### 完整的命令行界面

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

### 从源头开始构建、验证和审计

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

## 可选的开源 GPU 工作节点（`ws://127.0.0.1:8090`）

对于本地 RTX 5090 / CUDA GPU 或 Colab SSH 隧道（`Python >= 3.11`）：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

在 Studio 中使用顶部的“工作线程探测器”（`GET /api/worker/probe`）来检查 `worker.hello` 的功能，而不会干扰当前 GPU 的状态。

---

## 安全性、威胁模型和信任矩阵

- **已访问数据与未访问数据：** 存储用户创建的世界 JSON、JPEG 锚点、上传的 `.spz`（`96 MiB` 限制）和流式传输的 `.ply` 房间碎片（`256 MiB` 渐进式分层二进制 LE 限制、`32 MiB` ASCII 限制、`16 KiB` 头部扫描边界、单次执行互斥锁、`30 s` 流超时）、COLMAP 姿态文件（`16 MiB` 限制）、`.cwbundle.tgz` 存档（`256 MiB` gzip 炸弹限制、仅限常规文件的 tar 保护、SHA-256 验证）、静态 Web Player 和多引擎导出（仅写入 PKZIP，零 ZIP 解析器表面），以及严格位于 `--data-dir` 或明确导出路径中的本地支出/会话记录。收集**零遥测数据**。
- **运行时沙箱隔离和仅限 CLI 的构建器隔离：** 除非提供了 `--allow-non-loopback`，否则严格绑定到 `127.0.0.1`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。`bake-runner.ts`、`colab-bake.ts`、`sprite-importer.ts` 和 `voice-baker.ts` 仅由 `src/server/cli.ts` 导入（零来自 `studio-server.ts` 的传递导入），拒绝开头的 `-` 标志和符号链接，强制执行 `realpathSync` + 可执行文件名白名单，使用 `shell: false` 运行，设置 `PYTHONNOUSERSITE=1`，并从子环境中删除所有环境令牌。Studio 强制执行 `resolveContainedPath()`（`path.relative` + `fs.realpathSync`），在 `/export/engine.zip` 上进行枚举白名单的只读 RAM 流式传输，无秘密的 `GET /api/health`，允许的辅助环境 + `__proto__` 阻止 + LSP 框架限制，时间安全的 SHA-256 CSRF + 严格的 CSP（`z.config({ jitless: true })`），以及 Zod 限制的 `WalkGrid` RLE 有效负载。`play` 服务器从启动时预加载的白名单和声明的项目锚点提供 `dist/player/`（`0` CodeQL 警报，`405` 在发生更改时）。
- **网络出口、供应链卫生和支出限制：** 默认情况下禁用出站调用；选择加入 `genie-4` 云爆发需要 `GEMINI_API_KEY`、可选的 `@google/genai` 对等方和持久的 `SpendGuard` 限制。凭据轮换（`OSPS-BR-07.02`）和 SCA/许可证管理（`OSPS-VM-05`）记录在 [SECURITY.md](SECURITY.md) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 中。

| 信任与验证控制 | v1.0.0-rc.2 状态 | 验证 |
|---|---|---|
| OpenSSF 最佳实践和 OSPS 基线 | #17933：通过 100% · 银牌 98% | OSPS 基线 L1 100% 和 L2 100%；评分卡：固定依赖项、模糊测试、漏洞、SAST、CI 测试、打包和连续的不可变发布 |
| 静态分析和边界映射 | 0 CodeQL 警报 · 13 个 Atlas 模块 | 服务器、客户端、播放器、编解码器、RPG 运行时、构建器和导出器中没有发现任何开放的 CodeQL 警报；@dogfood-lab/atlas 1.29.0 检查（0 个未分配的警报） |
| 自动单元、数学和运行时测试 | 通过 (429/429 + 26 个 Python) | 65 个 Vitest 测试套件（零 jsdom）+ 26 个 Python CPU 基准测试，涵盖 Living Showcase 路由、战斗/认知/装备/记忆、v0.9.0–v0.12.0 兼容性测试用例、审核/导入精灵 CLI、冻结的架构 1.0 导出和沙箱控制 |
| 基于属性的模糊测试和负载测试 | 通过 (13 个测试套件 + 7 天负载测试) | 直接的快速检查测试套件 + 每日 soak.yml（1,000 个有效负载的对抗性解析器 DoS 和 500 个会话的内存泄漏负载测试 < 32 MiB），涵盖 Living Worlds、编解码器、WalkGrid RLE、可达性、tar、zip、路径和辅助 RPC |
| 统一的 V8 代码覆盖率门控 | >= 90% / 80% | 严格的 CI 门控（91.41% 语句、80.82% 分支、92.96% 函数、92.68% 行），涵盖共享、服务器、适配器和浏览器/播放器运行时模块 |
| 3 浏览器 WebGL2 和 WCAG 2.1 AA CI | 0 违规 (80 次审核) | Playwright WebGL2 + axe-core，涵盖 Chromium 和 Firefox（ubuntu-24.04）和 WebKit（macos-15）；4 个运行时 stateHash + 不透明的沙盒 iframe CW1.reload；26.39 KiB 核心播放器 gz9；已验证的本机 Blender 5.3.0 导入 |
| 宽松的运行时和离线 CycloneDX SBOM | 13 个宽松的依赖项 · 45 个 SBOM 节点 | 纯 MIT/Apache-2.0 运行时（0 React、0 @google/genai、0 voice-soundboard-core）；lockfile-pinned scripts/generate-prod-sbom.mjs、THIRD_PARTY_NOTICES.md、SHA-pinned dependency-review.yml |
| 可重现的构建和证明 | REPRODUCIBLE_BUILD_OK | 跨平台构建一致性，涵盖客户端、播放器、服务器和 npm 包；Node 24 OIDC、Sigstore 溯源、SHA256SUMS 和 GitHub 不可变发布 |
| 多组织 OpenSSF 黄金项目 | 开放里程碑 | 单个维护者组织（关键人物数量为 1）；多维护者路径记录在 GOVERNANCE.md 中 |

独立验证任何发布：

```bash
npm audit signatures
gh attestation verify charter-worlds-1.0.0-rc.2.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 私下报告漏洞，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[实时双 360° 3DGS 演示](https://charter-worlds.github.io/charter-worlds/demo/)** · **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、Studio 和播放模式、本地 Apache-2.0 房间烘焙、多引擎导出指南（Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3）、CLI/协议参考、架构和安全与信任矩阵
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[第三方通知](THIRD_PARTY_NOTICES.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
