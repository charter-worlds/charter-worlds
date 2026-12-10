<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

导入任何真实的 3D 高斯溅射扫描数据（`.spz` / `.ply`），以 60 FPS 的帧率在 `$0.00` 本地优先的 WCAG 2.1 AA 工作室（`127.0.0.1:4310`）中对其进行非破坏性的分级和调整，提取对天花板不敏感的 10 厘米可通行碰撞体（`WalkGrid` + 二进制 glTF 2.0 `room.collision.glb`），使用 3D 门廊连接房间，并通过固点 **城镇审计** 检查可检查的热点，发布零 React `26.0 kB` 独立 Web 播放器，或导出一键式联合注册包，用于 **Godot 4、Unity 6、Unreal Engine 5 和 glTF 2.0（`KHR_gaussian_splatting`）**。直接在您的浏览器中试用 **[实时 3 房间交互演示](https://charter-worlds.github.io/charter-worlds/demo/)**。

---

## 主要功能

- **可通行几何体（`WalkGrid` + `room.collision.glb`）：** 从任意 3DGS 云中提取对天花板不敏感的 10 厘米 2.5D 可通行高度图，使用 Studio 2D 阻挡器/桥梁覆盖，在 Web 播放器中实现平滑的滑动胶囊形墙壁碰撞和步进攀爬，以及确定性的二进制 glTF 2.0 `room.collision.glb` 网格（`CW_Floor_Nav`，内向 `CW_Wall_Collider`，以及嵌入的 `CW_Spawn`、`CW_Entry_*`、`CW_Portal_*` 和 `CW_Hotspot_*` 空间标记）。
- **一键多引擎导出（`Web · Godot 4 · Unity 6 · UE5 · glTF`）：** 运行 `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>`（或直接从 Studio 导出），以烘焙 SH0 真实归一化的溅射效果（`.spz` v3，单位为 RUB 米；规范的 COLMAP `.ply`，单位为 RDF 米；或经过批准的 Khronos `KHR_gaussian_splatting` `.splat.glb`，带有 `COLOR_0` 备用方案），并将其与联合注册的 `room.collision.glb`、`world.cw.json`（`bakedCentroidRub`、声音、氛围、生成点、门廊、热点）配对，编译出安全的引擎胶水脚本，且不依赖任何第三方插件，并提供简洁的 `IMPORT.md` 指南。
- **着色器深度雾、分级、AABB 裁剪和扫描归一化：** 非破坏性的 `opengl-y-up`、`opencv-y-down` 和 `z-up` 坐标预设、Niantic SPZ `FLAG_ANTIALIASED` 混合溅射 alpha 补偿、预乘 alpha 安全的曝光、RGB 色调、指数深度雾、世界空间 AABB 浮动裁剪框、刚性门廊/热点协同变换，以及 `[Auto-Center & Floor]`。
- **沉浸式 `26.0 kB` 零 React 独立 Web 播放器（`init --demo`、`play`、`export player`）：** 将任何城镇导出到 GitHub Pages 或 itch.io `.zip`（仅写 PKZIP），并具有 WalkGrid 墙壁约束、微妙的房间深度雾、XSS 安全的 Lore Cards、`Clues X/Y` 计数器、雾之战 SVG 城镇地图（`M`）、可选的 FPS 指针锁定（`L`）+ 十字准星 `[E]`、`64k`/`262k`/`524k` 质量预设、允许的 `#room=<id>` 深度链接、声学房间 Foley 音效、零 Web 存储和 2D 锚点备用方案。
- **3D 门廊、热点、固点城镇审计和可移植包：** 线路发现标志（`setsFlag` / `requiresFlag` / `lockedMessage`），通过 **城镇审计** 和 `bundle inspect` 静态检测无法到达的房间或软锁定，强制执行 `--commercial-only` / `--strip-nc` SPDX 许可门禁，应用于包、Web 播放器和引擎包，或流式传输开源世界模型（`Zing-0.5` / `Iris-5B`）和 `@ai-rpg-engine/sidecar` 播放模式。

---

## 快速入门（`$0.00` 本地工作室、播放器和多引擎导出）

需要 **Node.js `>= 22.0.0`**（在 Linux、macOS 和 Windows 上进行了测试）。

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

### 完整的 CLI 界面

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

在 Studio 中使用顶部的 **工作器探测器**（`GET /api/worker/probe`）来检查 `worker.hello` 功能，而不会干扰活动 GPU 状态。

---

## 安全性、威胁模型和信任矩阵

- **已触及的数据与未触及的数据：** 存储用户创建的世界 JSON、JPEG 锚点、上传的 `.spz`/`.ply` 房间溅射数据（`96 MiB` / `10M` 高斯盖），`.cwbundle.tgz` 存档（`256 MiB` gzip 炸弹限制、仅限常规文件的 tar 保护、SHA-256 验证）、静态 Web 播放器和多引擎导出（仅写 PKZIP，零 ZIP 解析器表面），以及严格存储在 `--data-dir` 或明确导出路径中的本地支出/会话记录。不收集任何 **遥测数据**。
- **运行时沙盒隔离：** 除非提供了 `--allow-non-loopback`，否则严格绑定到 `127.0.0.1`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。Studio 强制执行 `resolveContainedPath()`（`path.relative` + `fs.realpathSync`），枚举允许的只读 RAM 流式传输到 `/export/engine.zip`，允许的子进程环境 + `__proto__` 阻止 + LSP 帧限制，时间安全的 SHA-256 CSRF + 严格的 CSP（`z.config({ jitless: true })`），以及 Zod 限制的 `WalkGrid` RLE 有效负载。 `play` 服务器仅从启动时预加载的允许列表和声明的项目锚点提供 `dist/player/`（`0` CodeQL 警报，`405` 发生更改时）。
- **网络出口和支出限制：** 默认情况下禁用出站调用；可选的 `genie-4` 云爆发需要 `GEMINI_API_KEY` 和持久的 `SpendGuard` 限制。

| 信任和验证控制 | v0.6.0 状态 | 验证 |
|---|---|---|
| OpenSSF 评分卡和最佳实践 | 8.2 / 10 · 191% | B 级评分卡（已签名发布 9，模糊测试，固定依赖项，漏洞，SAST，CI 测试，打包 10/10）；最佳实践 #17933，通过率为 100%，银牌评级为 91%。 |
| 静态分析（CodeQL） | 0 个未解决的警报 | 服务器、客户端、播放器、烘焙器和引擎导出器中没有未解决的警报 |
| 自动单元、数学和集成测试 | 通过（169/169） | 33 个 Vitest 套件，涵盖 WalkGrid 提取、glTF 2.0 写入器、协方差不变性、4 个引擎目标和沙盒控制。 |
| 基于属性的模糊测试 | 通过（8 个套件） | 直接快速检查套件，涵盖 WalkGrid RLE、编解码器、变换、可达性、tar、zip、路径和辅助 RPC。 |
| V8 代码覆盖率门控 | >= 90% / 80% | 严格的 CI 门控（94.4% 语句，83.7% 分支），应用于共享、服务器和适配器代码。 |
| 真实的浏览器 CSP 和 WCAG 2.1 AA | 0 处违规（21 次审核） | 无头 Chromium 和 axe-core，涵盖 Studio、WalkGrid、Atmosphere、引擎导出模式、子路径播放器和实时 3 房间演示。 |
| 可重现的构建一致性 | REPRODUCIBLE_BUILD_OK | 跨客户端、播放器、服务器和 npm 包输出进行跨平台构建验证。 |
| 依赖项、SAST 和证明 | 0 个 CVE + 不可变 | 根目录和站点 npm 审核干净，ESLint + SPDX 标头，Node 24 OIDC，CycloneDX SBOM，Sigstore 和 GitHub 不可变发布。 |
| 多组织 OpenSSF 黄金项目 | 开放里程碑 | 单一维护者组织（关键人物数量为 1）；多维护者流程已在 GOVERNANCE.md 中记录。 |

独立验证任何发布版本：

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 私下报告漏洞，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[实时交互式 3DGS 演示](https://charter-worlds.github.io/charter-worlds/demo/)** · **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[星光手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、工作室和游戏模式、多引擎导出指南（Godot 4 · Unity 6 · UE5 · glTF）、CLI/协议参考、架构以及安全与信任矩阵
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
