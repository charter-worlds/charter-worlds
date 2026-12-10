<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

从手持设备拍摄的视频或照片中，在本地构建可用于商业用途的 Apache-2.0 3D 高斯溅射房间（`facebook/map-anything-apache` + `Brush v0.3.0`），或者导入任何真实世界的 `.spz` / `.ply` 扫描数据，最高可达 `256 MiB`，并进行自动 `14x` SH0 `.spz` v3 流式压缩。以 60 FPS 的帧率对房间进行分级和调整，在 `$0.00` 本地优先的 WCAG 2.1 AA 工作室（`127.0.0.1:4310`）中进行操作，导入 COLMAP 姿势数据以实现感知捕捉的 10 厘米可通行碰撞检测（`WalkGrid` + 二进制 glTF 2.0 `room.collision.glb`），使用 3D 门廊连接房间，并检查由定点 **城镇审计** 检查的检查点，发布一个零 React `27.0 kB` 独立 Web 播放器，支持移动触控，或者导出可播放的、通过触发器连接的包，用于 **Godot 4、Unity 6、Unreal Engine 5 和 glTF 2.0（`KHR_gaussian_splatting`）**。直接在您的浏览器中试用 **[实时 3 房间交互演示](https://charter-worlds.github.io/charter-worlds/demo/)**。

---

## 主要功能

- **本地 Apache-2.0 室内场景构建与 COLMAP 姿态-健康性门控：** 运行仅限命令行的 `charter-worlds doctor --bake`、`charter-worlds inspect colmap <dir>` 和 `charter-worlds bake <framesDir|clip.mp4> --room <id>`，可在 60 秒内重建商业级别的 SH0 室内场景，使用 `facebook/map-anything-apache` + `Brush v0.3.0`，自动 `OPPOSITE_VIEW_COLLAPSE` 门控，且无需 Studio HTTP 子进程表面。
- **256 MiB 流式 `.ply` 压缩与感知捕捉 `WalkGrid`：** 渐进式分层流式导入，实时将 `f_rest_*` 转换为规范的 RUB `.spz` v3（`~14x` 更小）。导入 COLMAP `images.{bin,txt}` 或 `capture.json` 姿态，以推导出 `captureEnvelope` 边界，定向前半球截锥 `WalkGrid` 碰撞，以及 `0.55 m` 生成清除盘，Studio 软偏航锥锁定，和确定性二进制 glTF 2.0 `room.collision.glb`（`CW_Floor_Nav`、`CW_Wall_Collider`、`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、`CW_Hotspot_*`）。
- **可玩的多引擎运行时胶水（`Web · Godot 4 · Unity 6 · UE5 · glTF`）：** 运行 `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>`（或直接从 Studio 导出），以输出 SH0 真实归一化的点云（`.spz` v3、COLMAP `.ply` 或经过批准的 `KHR_gaussian_splatting` `.splat.glb`），协同注册 `room.collision.glb`、`world.cw.json`，并编译安全的运行时触发胶水，无需导入任何第三方插件（`CharterRoomController.gd`、`Scripts/CharterRoomTriggers.cs` 和 UE5 `import_charter_world.py` 生成 `PlayerStart` + 标记 `TriggerBox` 角色）。
- **着色器深度雾、分级、AABB 裁剪和扫描归一化：** 非破坏性的 `opengl-y-up`、`opencv-y-down` 和 `z-up` 坐标预设，Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting Alpha 补偿，预乘 Alpha 安全的曝光，RGB 色调，指数深度雾，世界空间 AABB 浮动裁剪框，刚性传送门/热点/`captureEnvelope` 协同变换，以及 `[Auto-Center & Floor]`。
- **沉浸式 `27.0 kB` 零反应独立 Web 播放器（`init --demo`、`play`、`export player`）：** 将任何城镇导出到 GitHub Pages 或 itch.io `.zip`（仅写入 PKZIP），具有 `WalkGrid` 墙壁约束，移动 `44x44` px 触摸板，房间深度雾，XSS 安全的 Lore Cards，`Clues X/Y` 计数器，战争迷雾 SVG 城镇地图（`M`），可选 FPS 指针锁定（`L`）+ 准星 `[E]`，`64k`/`262k`/`524k` 质量预设，允许的 `#room=<id>` 深度链接，声学房间 Foley，零 Web 存储，以及 2D 锚点回退。
- **3D 门、热点、固定点城镇审计和可移植包：** 线发现标志（`setsFlag` / `requiresFlag` / `lockedMessage`），通过 **城镇审计** 和 `bundle inspect`，静态检测无法到达的房间或软锁定。在包、Web 播放器和引擎包中强制执行 `--commercial-only` / `--strip-nc` SPDX 许可门控，或流式传输开源世界模型（`Zing-0.5` / `Iris-5B`）和 `@ai-rpg-engine/sidecar` 播放模式。

---

## 快速入门（`$0.00` 本地 Studio、构建、播放器和引擎导出）

需要 **Node.js `>= 22.0.0`**（在 Linux、macOS 和 Windows 上进行了测试）。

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

### 完整的 CLI 接口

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

### 从源代码构建、验证和审计

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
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

使用 Studio 顶部的 **工作器探测器**（`GET /api/worker/probe`）来检查 `worker.hello` 功能，而不会干扰活动 GPU 状态。

---

## 安全性、威胁模型和信任矩阵

- **已触及的数据与未触及的数据：** 存储用户创建的世界 JSON、JPEG 锚点、上传的 `.spz`（`96 MiB` 限制）和流式传输的 `.ply` 房间溅射效果（`256 MiB` 渐进式分层二进制 LE 限制、`32 MiB` ASCII 限制、`16 KiB` 标头扫描边界、单次飞行互斥锁、`30 s` 流超时）、COLMAP 姿势文件（`16 MiB` 限制）、`.cwbundle.tgz` 存档（`256 MiB` gzip-bomb 限制、仅限常规文件的 tar 保护、SHA-256 验证）、静态 Web 播放器和多引擎导出（仅写入 PKZIP，零 ZIP 解析器表面）以及严格位于 `--data-dir` 或明确导出路径中的本地支出/会话记录。不收集任何 **遥测数据**。
- **运行时沙盒隔离和仅限 CLI 的构建器隔离：** 严格绑定到 `127.0.0.1`，除非提供了 `--allow-non-loopback`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。`src/server/bake-runner.ts` 仅由 `src/server/cli.ts` 导入（零来自 `studio-server.ts` 的传递导入），拒绝带有前导 `-` 标志和符号链接，强制执行 `realpathSync` + 可执行文件名允许列表，以 `shell: false` 运行，设置 `PYTHONNOUSERSITE=1`，并从子环境中删除所有环境令牌。Studio 强制执行 `resolveContainedPath()`（`path.relative` + `fs.realpathSync`），枚举允许的只读 RAM 流式传输在 `/export/engine.zip` 上，允许的辅助环境变量 + `__proto__` 阻止 + LSP 帧限制，时间安全的 SHA-256 CSRF + 严格 CSP（`z.config({ jitless: true })`）以及 Zod 限制的 `WalkGrid` RLE 有效负载。`play` 服务器仅从启动时预加载的允许列表和声明的项目锚点提供 `dist/player/`（`0` CodeQL 警报，`405` 发生更改时）。
- **网络出口和支出限制：** 默认情况下禁用出站调用；选择加入 `genie-4` 云爆发需要 `GEMINI_API_KEY` 和持久的 `SpendGuard` 限制。

| 信任和验证控制 | v0.7.0 状态 | 验证 |
|---|---|---|
| OpenSSF 评分卡和最佳实践 | 8.2 / 10 · 191% | B 级评分卡（已签名发布 9，模糊测试，固定依赖项，漏洞，SAST，CI 测试，打包 10/10）；最佳实践 #17933，通过率为 100%，银牌评级为 91%。 |
| 静态分析（CodeQL） | 0 个未解决的警报 | 服务器、客户端、播放器、流式传输提取器、COLMAP 门控、CLI 构建器和引擎导出中没有未解决的警报。 |
| 自动单元、数学和集成测试 | 通过（195/195） | 37 个 Vitest 套件，涵盖流式 .ply 导入、captureEnvelope、COLMAP 健康检查、CLI 构建器隔离、WalkGrid、glTF 2.0 写入器、4 个引擎目标 + 运行时胶水以及沙盒控制。 |
| 基于属性的模糊测试 | 通过（9 个套件） | 直接快速检查套件，涵盖 WalkGrid RLE、编解码器、变换、可达性、tar、zip、路径和辅助 RPC。 |
| V8 代码覆盖率门控 | >= 90% / 80% | 严格的 CI 门控（92.6% 语句，81.5% 分支），适用于共享代码、服务器代码和适配器代码 |
| 实际浏览器 CSP 和 WCAG 2.1 AA | 0 处违规（23 次审计） | 在 Studio、COLMAP 姿态导入、WalkGrid、Atmosphere、引擎导出模态、子路径播放器以及实时 3 间房间演示中，使用无头 Chromium 和 axe-core 进行测试 |
| 可重现的构建一致性 | REPRODUCIBLE_BUILD_OK | 跨平台构建验证，涵盖客户端、播放器、服务器和 npm 包输出 |
| 依赖项、SAST 和证明 | 0 个 CVE + 不可变 | 根目录和站点 npm 审计结果干净，ESLint + SPDX 标头，Node 24 OIDC，CycloneDX SBOM，Sigstore 和 GitHub 不可变发布 |
| 多组织 OpenSSF 黄金项目 | 开放里程碑 | 单个维护者组织（关键人物系数为 1）；多维护者路径记录在 GOVERNANCE.md 中 |

独立验证任何发布版本：

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 私下报告漏洞，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[实时交互式 3DGS 演示](https://charter-worlds.github.io/charter-worlds/demo/)** · **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、Studio 和播放模式、本地 Apache-2.0 房间烘焙、多引擎导出指南（Godot 4 · Unity 6 · UE5 · glTF）、CLI/协议参考、架构以及安全与信任矩阵
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
