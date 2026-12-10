<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, place walkable 3D doorways &amp; inspectable hotspots with soft-lock auditing, publish a <code>23.8 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

导入任何真实的 3D 高斯溅射扫描数据（`.spz` / `.ply`），以 60 FPS 的帧率在 `$0.00` 本地优先的 WCAG 2.1 AA 工作室（`127.0.0.1:4310`）中对其进行非破坏性的调整和缩放，使用可供行走的 3D 门廊连接房间，并检查由单调定点 **城镇审计** 验证的 3D 热点/标志，发布一个零 React `23.8 kB` 压缩的独立 Web 播放器（带有 SVG 城镇地图、可选的 FPS 指针锁定、质量预设、`#room=` 深度链接和声学房间音效），或者直接在您的浏览器中试用 **[实时 3 房间交互式演示](https://charter-worlds.github.io/charter-worlds/demo/)**。

---

## 主要功能

- **通用 3DGS 扫描归一化（`SplatTransform` + `FLAG_ANTIALIASED`）：** 非破坏性的 `opengl-y-up`（`.SPZ` / Scaniverse / World Labs）、`opencv-y-down`（`.PLY` / COLMAP / PostShot / Brush / Polycam）和 `z-up`（Blender / Nerfstudio）坐标预设，具有实时 60 FPS 的俯仰/偏航/滚动/缩放/偏移滑块、Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting Alpha 补偿、刚性 `ΔM` 协同变换，以保持放置的门廊与几何体的锁定，以及抗漂浮 `[Auto-Center & Floor]`。
- **3D 门廊、交互式热点和定点城镇审计：** 在每个房间中放置 `portalAnchors[exitId]` 和 `hotspotAnchors[interactableId]`，在 60–120 FPS 的 WebGL2 溅射点上（`PortalOverlayController` + `PortalTriggerGuard` 滞后，带有锁定的门 `1.20 m` 死区和视线对齐），连接轻量级的布尔发现标志（`setsFlag` / `requiresFlag` / `lockedMessage`），并通过联合单调定点审计（`src/shared/town-audit.ts`、工作室 **城镇审计** 和 `bundle inspect`）静态地检测无法到达的房间、缺失的标志生成器或循环软锁定。
- **沉浸式 `23.8 kB` 零 React 独立 Web 播放器（`init --demo`、`play`、`export player`）：** 将任何城镇导出到 `23.8 kB` 压缩的静态文件夹（`base: './'`）或根 `index.html` itch.io `.zip`（仅写入 PKZIP），其中包含 XSS 安全的 `textContent` 叙事卡、`Clues X/Y` 发现计数器、雾效果的 SVG 城镇地图（`M`）、可选的 `[FPS Look (L)]` 指针锁定 + 居中视线 `[E]`、`64k`/`262k`/`524k` 质量预设、允许的 `#room=<id>` 深度链接、房间声学音效配置文件、内存中的 `[Reset]`（零 Web 存储）和 2D 锚点回退——或者立即使用 `charter-worlds init ./my-world --demo` 搭建 3 房间的 MIT 演示。
- **可移植的 `.cwbundle.tgz` 城镇包和 SPDX 许可证溯源：** 确定性的 POSIX `ustar` 存档，可以使用 `tar -tzf` 或 `charter-worlds bundle inspect` 进行检查，每个文件都有 SHA-256 验证、工作室 **城镇审计** 抽屉、诚实的 `NC — Non-Commercial` / `Commercial OK` 徽章，以及在所有包和 Web 播放器导出中强制执行 `--commercial-only` / `--strip-nc`。
- **开源世界模型、四层混合锚点和 `@ai-rpg-engine/sidecar` 播放模式：** 通过回环 `ws://127.0.0.1:8090` 传输 Apache-2.0 `Zing-0.5` 或 `Iris-5B`（或者使用 `$0/s` 离线存根和可选的 `SpendGuard` 限制的 `genie-4` 进行演练），固定 `<= 44 KB` 16:9 JPEG 锚点，非破坏性地导入 `.wfproject.json`，并使用规范的 `sha256:` 内容包播放确定性的 `@ai-rpg-engine/sidecar` RPG 游戏。

---

## 快速入门（`$0.00` 本地工作室和播放器）

需要 **Node.js `>= 22.0.0`**（在 Linux、macOS 和 Windows 上进行了测试）。

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, zero external downloads)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, reachability audit, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### 完整的 CLI 界面

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

在工作室中使用顶部的 **工作器探测器**（`GET /api/worker/probe`）来检查 `worker.hello` 功能，而不会干扰活动 GPU 状态。

---

## 安全性、威胁模型和信任矩阵

- **已触及的数据与未触及的数据：** 存储用户创建的世界 JSON、JPEG 锚点、上传的 `.spz`/`.ply` 房间溅射点（`96 MiB` / `10M` 高斯曲面）、`.cwbundle.tgz` 存档（`256 MiB` gzip 炸弹限制、仅限常规文件的 tar 保护、SHA-256 验证）、静态 Web 播放器导出（仅写入 PKZIP，零 ZIP 解析器表面）以及严格存储在 `--data-dir` / 明确导出目标中的本地支出/会话记录。不收集任何 **遥测数据**。
- **运行时沙盒隔离：** 除非提供了 `--allow-non-loopback`，否则严格绑定到 `127.0.0.1`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。工作室使用 `resolveContainedPath()`（`path.relative` + `fs.realpathSync`）、允许的 `buildSafeSubprocessEnv()` + `__proto__` 阻止 + `8 KiB`/`16 MiB` LSP 限制以及时间安全的 SHA-256 CSRF + 严格的 CSP（`z.config({ jitless: true })`）。 `play` 服务器仅从启动时预加载的允许列表 `Map` 和声明的项目锚点提供 `dist/player/`（`0` CodeQL 警报，`405` 在发生更改时）。
- **网络出口和支出限制：** 默认情况下禁用出站调用；可选的 `genie-4` 云爆发需要 `GEMINI_API_KEY` 和持久的 `SpendGuard` 限制。

| 信任和验证控制 | `v0.5.0` 状态 | 验证 |
|---|---|---|
| **OpenSSF 评分卡和最佳实践** | **`8.2 / 10`** · **`191%`** | B 级评分卡（`Signed-Releases: 9`、`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`：`10/10`）；`#17933` `100%` 通过 / **`91%` 银牌** |
| **Static analysis (CodeQL)** | **`0` 个开放警报** | `js/polynomial-redos`（`slugifyId`）和 `js/stack-trace-exposure`（`studio-server.ts`）已修复；`init` 仅限 CLI |
| **运行时沙盒和可达性测试** | 通过（`143/143`） | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | 通过（`7` 套件） | 直接 `fast-check` 套件（`test/fuzz/*.fuzz.test.ts`、`parseSafeRoomHash` 模糊测试 + 每周 `fuzz.yml`） |
| **V8 code coverage gate** | `>= 90% / 80%` | 严格的 CI 门控（`94.3%` 语句 / `83.7%` 分支）超过 `src/{shared,server,adapters}/**/*.ts` |
| **真实的浏览器 CSP 和 WCAG 2.1 AA** | `0` 违规（`18` 审核） | 无头 Chromium + `@axe-core/playwright` 在工作室、3D 门廊、子路径播放器和完整的 3 房间 `/charter-worlds/demo/` 步行中 |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` 在 `dist/client`、`dist/player`、`dist/server` 和 `npm pack` 中 |
| **依赖项、SAST 和证明** | `0` 个 CVE + 不可变 | `npm audit`（根 + `site/`）、ESLint + SPDX、Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub 不可变版本 |
| **多组织 OpenSSF 金牌项目** | 开放里程碑 | 单个维护者组织（`bus factor = 1`）；多维护者路径在 [GOVERNANCE.md](GOVERNANCE.md) 中公开披露 |

独立验证任何版本：

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 私下报告漏洞，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[实时交互式 3DGS 演示](https://charter-worlds.github.io/charter-worlds/demo/)** · **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、工作室和播放模式、CLI/协议参考、架构以及安全和信任矩阵
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[更改日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
