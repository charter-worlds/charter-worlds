<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

从手持设备拍摄的视频或照片中，在本地构建可用于商业用途的 Apache-2.0 3D 高斯溅射房间（`facebook/map-anything-apache` + 可选的 BSD-3 `pycolmap` 全局捆绑调整 + `Brush v0.3.0`），或者导入任何真实世界的 `.spz` / `.ply` 扫描数据，最多可达 `256 MiB`，并进行自动 `14x` SH0 `.spz` v3 流式压缩。以 60 FPS 的帧率对房间进行调整和分级，在 `$0.00` 本地优先的 WCAG 2.1 AA 工作室（`127.0.0.1:4310`）中进行操作，提取感知捕捉信息的 10 厘米可通行碰撞数据（`WalkGrid` + 二进制 glTF 2.0 `room.collision.glb`），发布一个精简的、无 React 框架的 HiDPI `26.85 KiB` 独立 Web Player，或者导出可播放的、带有触发机制的包，用于 **Godot 4、Unity 6、Unreal Engine 5 以及 glTF 2.0（`KHR_gaussian_splatting`，已在原生 Blender 5.3.0 中验证）**。

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*在 WebGL2 中体验实时的双 360° Apache-2.0/MIT **[修道院教堂演示](https://charter-worlds.github.io/charter-worlds/demo/)**（`huggingface.co/datasets/charter-worlds/demo-showcase` @ 不可变的 SHA `f2b1fdbc`），或者离线构建升级后的 `20.4k–21.8k` 薄曲面 `.spz` v3 房间，使用 `npx charter-worlds init ./my-world --demo`。*

---

## 主要功能

- **本地 Apache-2.0 房间烘焙（`--max-splats` 与可选 `pycolmap` 全局 BA）：** 仅限 CLI 的 `charter-worlds doctor --bake`、`charter-worlds inspect colmap <dir>` 与 `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>`，基于 `facebook/map-anything-apache`、自动可选 BSD-3 `pycolmap` 全局光束法平差（`1.74–2.56 cm` 360° ATE）、`OPPOSITE_VIEW_COLLAPSE` 门禁及三步高斯点数上限（`0.60x` `points3D.bin` 种子下采样 + 原生 `Brush v0.3.0 --max-splats` + 烘焙后裁剪）重建可商用 SH0 房间。
- **256 MiB 流式 `.ply` 压缩与采集感知 `WalkGrid`：** 渐进分块流式导入实时剥离 `f_rest_*` 并编码为标准 RUB `.spz` v3（体积缩小约 `~14x`）。导入 COLMAP `images.{bin,txt}` 或 `capture.json` 相机位姿以推导 `captureEnvelope` 边界、带 `0.55 m` 出生点净空圆盘的朝向前半球视锥扇形 `WalkGrid` 碰撞、Studio 软偏航锥锁以及确定性二进制 glTF 2.0 `room.collision.glb`（`CW_Floor_Nav`、`CW_Wall_Collider`、`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、`CW_Hotspot_*`）。
- **HiDPI `26.85 KiB` 独立 Web Player 与实时双 360° 展示：** 基于 `ResizeObserver` 的 HiDPI WebGL2 Player（`preserveDrawingBuffer: false`、按分辨率缩放的 HiDPI EWA 半径上限、CSS 像素 Retina `dpr=2` / 移动端 3D 标记对齐）可导出至 GitHub Pages 或 itch.io `.zip`（仅写 PKZIP），内置 `WalkGrid` 墙体阻挡、移动端 `44x44` px 触控板、房间深度雾、防 XSS 剧情卡片、`Clues X/Y` 计数器、战争迷雾 SVG 城镇地图（`M`）、可选 FPS 指针锁定（`L`）、画质预设、白名单 `#room=<id>` 深层链接、房间声学拟音、零 Web 存储以及 2D 锚点回退。
- **可游玩多引擎运行时胶水（`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`）：** 运行 `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` 输出 SH0 归一化高斯点云（`.spz` v3、COLMAP `.ply` 或已在原生 **Blender 5.3.0** 中验证的正式标准 `KHR_gaussian_splatting` `.splat.glb`）、坐标对齐的 `room.collision.glb`、`world.cw.json` 以及零第三方插件依赖的运行时触发脚本（`CharterRoomController.gd`、`Scripts/CharterRoomTriggers.cs` 及生成 `PlayerStart` 与带标签 `TriggerBox` Actor 的 UE5 `import_charter_world.py`）。
- **精简 3 依赖运行时与可验证供应链：** 运行时严格仅包含 **3 个依赖**（`sharp`、`ws`、`zod`）——React 仅用于构建期（`devDependencies`），`@google/genai` 为按需惰性加载的可选 peer 依赖（附带 `GENIE_SDK_NOT_INSTALLED` 提示与零 `.d.ts` 类型泄漏），并由离线锁文件固定版 34 组件 CycloneDX SBOM（`scripts/generate-prod-sbom.mjs`）、[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 SHA 固定的 `dependency-review.yml` 提供保障。
- **3D 传送门、热点、不动点城镇审计与便携包：** 配置探索标记（`setsFlag` / `requiresFlag` / `lockedMessage`），通过 **Town Audit** 和 `bundle inspect` 静态捕获不可达房间或流程软锁，在便携包、Web Player 和引擎导出包上强制执行 `--commercial-only` / `--strip-nc` SPDX 许可门禁，或接入开源世界模型（`Zing-0.5` / `Iris-5B`）与 `@ai-rpg-engine/sidecar` 游玩模式。

---

## 快速入门（`$0.00` 本地工作室、构建、Player 和引擎导出）

需要 **Node.js `>= 22.0.0`**（在 Linux、macOS 和 Windows 上进行了测试）。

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

### 完整的 CLI 表面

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

### 从源代码构建、验证和审计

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

## 可选的开源 GPU 工作器（`ws://127.0.0.1:8090`）

对于本地 RTX 5090 / CUDA GPU 或 Colab SSH 隧道（`Python >= 3.11`）：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

使用工作室顶部的 **工作器探测器**（`GET /api/worker/probe`）来检查 `worker.hello` 功能，而不会干扰活动 GPU 状态。

---

## 安全性、威胁模型和信任矩阵

- **已触及的数据与未触及的数据：** 存储用户创建的世界 JSON、JPEG 锚点、上传的 `.spz`（`96 MiB` 限制）和流式传输的 `.ply` 房间溅射（`256 MiB` 渐进式分层二进制-LE 限制、`32 MiB` ASCII 限制、`16 KiB` 标题扫描边界、单次飞行互斥锁、`30 s` 流超时）、COLMAP 姿势文件（`16 MiB` 限制）、`.cwbundle.tgz` 存档（`256 MiB` gzip-bomb 限制、仅限常规文件的 tar 保护、SHA-256 验证）、静态 Web Player 和多引擎导出（仅写入 PKZIP，零 ZIP 解析器表面）以及严格存储在 `--data-dir` 或显式导出路径中的本地支出/会话记录。收集 **零遥测数据**。
- **运行时沙箱隔离和仅限 CLI 的构建器隔离：** 严格绑定到 `127.0.0.1`，除非提供了 `--allow-non-loopback`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。`src/server/bake-runner.ts` 仅由 `src/server/cli.ts` 导入（零来自 `studio-server.ts` 的传递导入），拒绝前导 `-` 标志和符号链接，强制执行 `realpathSync` + 可执行文件名允许列表，以 `shell: false` 运行，设置 `PYTHONNOUSERSITE=1`，并从子环境中删除所有环境令牌。工作室强制执行 `resolveContainedPath()`（`path.relative` + `fs.realpathSync`），枚举允许列表的只读 RAM 流式传输在 `/export/engine.zip` 上，允许的辅助环境变量 + `__proto__` 阻止 + LSP 帧限制，时间安全的 SHA-256 CSRF + 严格 CSP（`z.config({ jitless: true })`），以及 Zod 限制的 `WalkGrid` RLE 有效负载。`play` 服务器仅从启动时预加载的允许列表和声明的项目锚点提供 `dist/player/`（`0` CodeQL 警报，`405` 发生更改时）。
- **网络出口、供应链卫生和支出限制：** 默认情况下禁用出站调用；可选的 `genie-4` 云爆发需要 `GEMINI_API_KEY`、可选的 `@google/genai` 同级以及持久的 `SpendGuard` 限制。凭据轮换（`OSPS-BR-07.02`）和 SCA/许可治理（`OSPS-VM-05`）记录在 [SECURITY.md](SECURITY.md) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 中。

| 信任和验证控制 | v0.8.0 状态 | 验证 |
|---|---|---|
| OpenSSF 最佳实践和 OSPS 基线 | #17933：通过 100%；银牌 98% | OSPS 基线 L1 100% 和 L2 100%；固定依赖项、模糊测试、漏洞、SAST、CI 测试、打包以及连续第五次不可变发布。 |
| 静态分析（CodeQL） | 0 个未解决的警报 | 服务器、客户端、Player、流式导入器、COLMAP 门、CLI 构建器和叠加脚本以及引擎导出器中没有未解决的警报。 |
| 自动单元、数学和运行时测试 | 通过（221/221） | 39 个 Vitest 测试套件（零 jsdom），包括 4 个浏览器/播放器运行时状态机，启用 --max-splats，失败时关闭 HF 叠加层，以及沙盒控制。 |
| 基于属性的模糊测试 | 通过（9 个测试套件） | 直接的快速检查测试套件，涵盖 WalkGrid RLE、编解码器、转换、可达性、tar、zip、路径和辅助 RPC。 |
| 统一的 V8 代码覆盖率门控 | >= 90% / 80% | 严格的 CI 门控（92.9% 的语句，82.6% 的分支），涵盖共享模块、服务器模块、适配器模块和浏览器/播放器运行时模块。 |
| 3 浏览器 WebGL2 和 WCAG 2.1 AA CI | 0 处违规（23 次审核） | Playwright WebGL2 + axe-core，涵盖 Chromium 和 Firefox（ubuntu-24.04）以及 WebKit（macos-15）；已验证的本地 Blender 5.3.0 .splat.glb/.collision.glb 导入。 |
| 精简的运行时和离线 CycloneDX SBOM | 3 个运行时依赖项 · 34 个 SBOM 节点 | 仅在运行时使用 sharp、ws、zod（0 React，0 @google/genai）；锁定文件已固定 scripts/generate-prod-sbom.mjs、THIRD_PARTY_NOTICES.md，SHA 已固定 dependency-review.yml。 |
| 可重现的构建和证明 | REPRODUCIBLE_BUILD_OK | 跨平台构建一致性，涵盖客户端、播放器、服务器和 npm 包；Node 24 OIDC、Sigstore 溯源、SHA256SUMS 和 GitHub 不可变发布。 |
| 多组织 OpenSSF 黄金项目 | 开放里程碑 | 单个维护者组织（关键人物系数为 1）；多维护者路径记录在 GOVERNANCE.md 中。 |

独立验证任何发布版本：

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 私下报告漏洞，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[实时双 360° 3DGS 演示](https://charter-worlds.github.io/charter-worlds/demo/)** · **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、工作室和播放模式、本地 Apache-2.0 房间烘焙、多引擎导出指南（Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3）、CLI/协议参考、架构以及安全与信任矩阵。
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[第三方声明](THIRD_PARTY_NOTICES.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
