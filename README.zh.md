<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, align and connect rooms with walkable 3D doorway portals, publish a <code>19 KB</code> standalone Web Player for GitHub Pages or itch.io, and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

导入任何真实的 3D 高斯点云扫描数据（`.spz` / `.ply`），在符合 WCAG 2.1 AA 标准的本地优先 `$0.00` 工作室中，以 60 帧/秒的速度对模型进行非破坏性的调整和缩放（`127.0.0.1:4310`），在房间之间放置可供行走的 3D 门廊传送门，发布一个无需 React 框架的独立 Web 播放器（`19 KB`），可以通过以下方式进行本地发布：`charter-worlds play`，静态 GitHub Pages 子路径，或一键发布到 itch.io 平台（`.zip`），打包经过验证的 `.cwbundle.tgz` 城镇档案（SHA-256），或者驱动实时开放权重世界模型和 `@ai-rpg-engine/sidecar` 游戏模式。

---

## 主要能力

- **通用 3DGS 扫描标准化 (`SplatTransform` + `FLAG_ANTIALIASED`):** 非破坏性 `opengl-y-up` (`.SPZ` / Scaniverse / World Labs)、`opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam) 和 `z-up` (Blender / Nerfstudio) 坐标预设，具有实时 60 FPS 的俯仰/偏航/滚转/缩放/偏移滑块、Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting Alpha 补偿、刚性 `ΔM` 协同变换，可将放置的门固定在几何体上，并具有抗漂浮 `[Auto-Center & Floor]` 功能。
- **世界内 3D 门廊传送门和多房间 60–120 FPS WebGL2:** 独立的 Web Worker 模块 (`splat-decode.worker.ts`)，具有统一的 `O(N)` `256`-bin 透明度降低 (`4.05M` 高斯 → `262,144` 斑点)、3 房间 / `<= 36 MiB` CPU LRU 缓存、1 邻居预取、定向 `entryPoses[fromRoomId]` 和每个房间的 `portalAnchors[exitId]`，通过零反应 `PortalOverlayController` 进行投影，具有 `PortalTriggerGuard` 空间滞后性和平滑阈值过渡。
- **零反应独立 Web 播放器 (`play`, `export player`, itch.io `.zip`):** 将任何城镇导出到 `19 KB` gzip 压缩的静态 Web 文件夹 (`base: './'`) 或根 `index.html` itch.io `.zip` (仅写入，无依赖 PKZIP)，并带有 iframe 聚焦的 `[ Enter ]` 启动标牌、触摸拖动/查看/行走、WebAudio 声音效果，以及用于未烘焙房间的 2D 锚定晕影回退——或者通过 `charter-worlds play` 立即播放任何 `.cwbundle.tgz` / 本地城镇。
- **可移植 `.cwbundle.tgz` 城镇包和 SPDX 许可证溯源：** 确定性的 POSIX `ustar` 存档，可以使用 `tar -tzf` 或 `charter-worlds bundle inspect` 进行检查，每个文件的 SHA-256 验证、Studio **城镇审核** 抽屉、诚实的 `NC — Non-Commercial` / `Commercial OK` 徽章，以及在所有包和 Web 播放器导出中强制执行 `--commercial-only` / `--strip-nc`。
- **开源世界模型、四层混合锚点和 `@ai-rpg-engine/sidecar` 播放模式：** 通过环回 `ws://127.0.0.1:8090` 传输 Apache-2.0 `Zing-0.5` 或 `Iris-5B`（或使用 `$0/s` 离线存根进行演练，并选择加入 `SpendGuard` 限制的 `genie-4`），固定 `<= 44 KB` 16:9 JPEG 锚点，非破坏性地导入 `.wfproject.json`，并使用规范的 `sha256:` 内容包播放确定性的 `@ai-rpg-engine/sidecar` RPG 游戏。

---

## 快速入门（`$0.00` 本地工作室和客户端）

需要 **Node.js `>= 22.0.0`**（已在 Linux、macOS 和 Windows 上进行测试）。

```bash
# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-worlds

# Play a town or .cwbundle.tgz in zero-chrome read-only Player Mode
charter-worlds play chapel-threshold --data-dir ./my-worlds
charter-worlds play ./chapel-threshold.cwbundle.tgz

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, SHA-256 digests, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### 完整的命令行界面

```text
Usage:
  charter-worlds [options]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

### 从源头开始构建、验证和审计

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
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

- **已访问数据与未访问数据：** 存储用户创建的世界 JSON 文件、JPEG 锚点、上传的 `.spz`/`.ply` 房间碎片（`96 MiB` / `10M` 高斯曲面）、`.cwbundle.tgz` 存档（`256 MiB` gzip 压缩限制、仅限普通文件的 tar 保护、SHA-256 验证）、静态 Web Player 导出文件（仅写入 PKZIP 格式，零 ZIP 解析器接口），以及严格存储在 `--data-dir` 内部或明确的导出目标中的本地消费/会话记录。不收集任何**遥测数据**。
- **运行时沙箱隔离：** 除非提供了 `--allow-non-loopback`，否则严格绑定到 `127.0.0.1`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。Studio 使用 `resolveContainedPath()`（`path.relative` + `fs.realpathSync`），允许的 `buildSafeSubprocessEnv()` + `__proto__` 阻止 + `8 KiB`/`16 MiB` LSP 限制，以及安全的 SHA-256 CSRF 保护 + 严格的 CSP（`z.config({ jitless: true })`）。`play` 服务器仅从启动时预加载的允许列表 `Map` 和声明的项目锚点（`0` CodeQL 警报，`405` 在发生更改时）提供 `dist/player/`。
- **网络出口和消费限制：** 默认情况下禁用所有出站调用；选择启用 `genie-4` 云端爆发需要 `GEMINI_API_KEY` 和持久的 `SpendGuard` 限制。

| 信任与验证控制 | `v0.4.0` 状态 | 验证 |
|---|---|---|
| **OpenSSF 评分表与最佳实践** | **`8.1 / 10`** · **`189%`** | B 级评分标准（`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`：`10/10`）；`#17933` `100%` 及格 / `89%` 银奖 / `74%` 金奖 |
| **运行时沙箱测试与漏洞测试** | 通过（`118/118`） | `test/security-and-leaks.test.ts`、`test/tar-bundle.test.ts`、`test/player-export-and-zip.test.ts`（实际的 `tar` + Python `zipfile`） |
| **Property-based fuzzing** | 通过（`6` 套测试） | 直接预订`fast-check`套房（`test/fuzz/*.fuzz.test.ts` + 每周`fuzz.yml`）。 |
| **V8 code coverage gate** | `>= 90% / 80%` | 严格的持续集成（CI）门控（`93.5%` 条语句/`82.3%` 个分支），覆盖 `src/{shared,server,adapters}/**/*.ts`。 |
| **实际浏览器中的内容安全策略 (CSP) 和 WCAG 2.1 AA 标准** | `0` 违规行为（`14` 次审计） | 无头 Chromium + `@axe-core/playwright`，应用于 Studio、3D 传送门以及非 root 路径 `/demo-town/index.html` 中的静态 Player。 |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | 在 `dist/client`、`dist/player`、`dist/server` 和 `npm pack` 中进行 `node scripts/verify-reproducible-build.mjs` 操作。 |
| **依赖项、静态应用安全测试 (SAST) 和证明** | `0` 个 CVE 漏洞 + Sigstore | `npm audit`（root + `site/`），ESLint + SPDX，CodeQL，Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + 原子化不可变发布流程 |
| **多个组织机构共享的OpenSSF黄金资产** | 开启里程碑。 | 由单一维护者管理的组织（`bus factor = 1`）；多维护者参与的流程已在[GOVERNANCE.md](GOVERNANCE.md)中公开披露。 |

请独立验证任何发布内容：

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

请通过[GitHub安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new)私下报告漏洞，或查看[SECURITY.md](SECURITY.md)。

---

## 文档

- **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[星光手册](https://charter-worlds.github.io/charter-worlds/handbook/)**——入门指南、工作室与游戏模式、命令行界面/协议参考、架构以及安全与信任矩阵
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[更新日志](CHANGELOG.md)**

---

## 许可证

麻省理工学院（MIT）——请参阅[LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
