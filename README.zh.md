<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — multi-room 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>), portable license-verified <code>.cwbundle.tgz</code> town bundles, open-source world models first, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

设计互联的房间、街道、区域、角色和因果规则，采用 `$0.00` 本地优先的 WCAG 2.1 AA 标准构建一个工作室（`127.0.0.1:4310`），固定 `<= 44 KB` 16:9 JPEG 视觉锚点以实现永久性，在 `60–120 FPS` 线程之外，在多房间中渲染 `.spz`/`.ply` 3D 高斯点云空间，打包经过许可验证的 `.cwbundle.tgz` 城镇档案，通过统一的二进制 WebSocket 阶段传输开放权重世界模型，并导出规范的 `sha256:` 内容包，用于 `@ai-rpg-engine/sidecar`。

---

## 主要功能

- **多房间渲染的 3DGS 查看器（`.spz` / `.ply`，`60–120 FPS` WebGL2，`$0/s`）：** 无依赖的浏览器和 Node 编解码器（`charter-worlds/splat-codec`），解码 `.ply`（`binary_little_endian` / `ascii`）和 Niantic/Scaniverse `NGSP` `.spz`（`v1`/`v2`/`v3`），采用统一的 `O(N)` `256`-bin 不透明度直方图降维（`4.05M` 高斯点 → `262,144` 点云）。在模块化的 Web Worker（`splat-decode.worker.ts`）中运行解码，使用可传输的类型化数组，3 房间 / `<= 36 MiB` CPU LRU 缓存，`requestIdleCallback` 1 邻居预取，明确的 WebGL2 `disposeGpuResources()` + 上下文丢失恢复，以及方向性 `entryPoses[fromRoomId]` + `[Capture Entry Pose]` 门连续性。
- **可移植的 `.cwbundle.tgz` 城镇包和 SPDX 许可来源：** 确定性的 POSIX `ustar` + `node:zlib` 存档（`src/server/tar-bundle.ts`），可以使用标准 `tar -tzf` 进行检查，包含每个文件的 SHA-256 摘要和 SPDX 资源来源（`CC-BY-NC-SA-4.0` 与 `Apache-2.0`/`MIT` 相比），并带有诚实的 UI 徽章（`NC — Non-Commercial` / `Commercial OK`）和 `--commercial-only` / `--strip-nc` 强制执行。
- **开源的世界模型优先（`$0/s`）：** 通过 loopback WebSocket（`ws://127.0.0.1:8090`）传输 Apache-2.0 开放权重模型（`seedleap/zing-0.5` 在 `832×480` 处，并具有流中文本控制，或者 `acvlab/ABot-World-0-5-5B-Iris` 在 `1280×704` 处），或者使用内置的 **离线桩**（`$0.00/s`）进行离线演练。
- **四层混合视觉锚点（`<= 44 KB`）：** 使用服务器端 `sharp` 压缩，在 `44,000` 字节的范围内，确定性地解析房间入口图像（`variant-directional` > `variant-state` > `entry-directional` > `$0` 无重影 `architectural` > `canonical`）。
- **统一的二进制 WS 阶段（`/api/stage`）和 `@ai-rpg-engine/sidecar` 播放模式：** 一种线协议（`0x01` JPEG 帧，`0x02` 可选的 48 kHz Int16 PCM 音频，JSON 控制平面），在 **离线桩**、**开源 Worker** 和 **Genie 4 Cloud**（`opt-in`，`SpendGuard` 保护）之间共享，并与规范的 `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` 包和字节精确的 LSP stdio JSON-RPC 转换配对。
- **Track B RTX 5090 / Colab 评估（`bench/colab/`）和 `world-forge` 导入：** 5 门 CV 评估器（`metrics_cv.py`），SM120 FP8 FFN 量化 + 平铺/分块 `Wan2.2` VAE 解码（`zing_optim.py`），低 RAM `Iris-5B` 阶段加载器，本地 FlashWorld `.spz` 基准测试（`gpu_flashworld.py`），2 秒 `vitals_monitor.py` 软中止保护，以及非破坏性 `.wfproject.json` 导入。

---

## 快速入门（`$0.00` 本地工作室）

### 通过 `npx` 或全局 CLI 运行

需要 **Node.js `>= 22.0.0`**（在 Linux、macOS 和 Windows 上进行了测试）。

```bash
npx charter-worlds --data-dir ./my-worlds
```

或者全局安装：

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

打开 **`http://127.0.0.1:4310`** 以创建 `Chapel Threshold`（`chiaroscuro-oil-impasto`）和 `Harbor Crossing`（`storybook-gouache`），在多房间中渲染 3DGS 空间，导出 `.cwbundle.tgz` 存档，并进入播放模式。

### CLI 和包命令

```text
Usage:
  charter-worlds [options]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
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

## 可选的开源 GPU Worker（`ws://127.0.0.1:8090`）

对于本地 RTX 5090 / CUDA GPU 或 Colab SSH 隧道（`Python >= 3.11`）：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

使用工作室顶部的 **Worker Probe**（`GET /api/worker/probe`）来检查 `worker.hello` 功能，而不会干扰活动 GPU 状态。

---

## 安全性、威胁模型和信任矩阵

- **已触及的数据与未触及的数据：** 存储用户创建的世界 JSON、JPEG 锚点、上传的 `.spz`/`.ply` 房间点云（`96 MiB` / `10M` 高斯点云），`.cwbundle.tgz` 包（`256 MiB` gzip 炸弹限制，仅限常规文件的 tar 类型标志保护，SHA-256 验证），以及本地支出/会话记录，严格存储在 `--data-dir` 中。不收集任何 **遥测数据**。
- **运行时沙箱隔离：** 严格绑定到 `127.0.0.1:4310`，除非传递了 `--allow-non-loopback`（`PERM_NON_LOOPBACK_HOST`，退出 `1`），通过 `resolveContainedPath()` 路由磁盘访问（`path.relative` + `fs.realpathSync`），通过 `buildSafeSubprocessEnv()` 允许列表 + `__proto__` 补丁阻止 + `8 KiB`/`16 MiB` LSP 限制隔离 `@ai-rpg-engine/sidecar`，并强制执行时间安全的 SHA-256 `X-Charter-Token` CSRF、loopback `Origin` 和严格的 CSP（`z.config({ jitless: true })`，`0` Chromium CSP 违规）。
- **网络出口和支出限制：** 默认情况下禁用出站调用；选择加入 `genie-4` 云爆发需要 `GEMINI_API_KEY` 和持久的 `SpendGuard` 限制。

| 信任和验证控制 | `v0.3.0` 状态 | 验证 |
|---|---|---|
| **运行时沙箱和泄漏测试** | 通过 | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | 通过 | 直接 `fast-check` 套件（`test/fuzz/*.fuzz.test.ts` + 每周 `fuzz.yml`） |
| **V8 code coverage gate** | `>= 90% / 80%` | `vitest.config.ts` 严格限制 `src/{shared,server,adapters}/**/*.ts` |
| **实际浏览器 CSP 和 WCAG 2.1 AA** | `0` 违规 | 无头 Chromium + `@axe-core/playwright`（`e2e-browser-smoke` 在 `ci.yml` 中） |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs`（2 个临时目录来自 `git archive HEAD`） |
| **Dependencies, SAST & SBOM** | `0` CVE + Sigstore | `npm audit`（根 + `site/`），ESLint + SPDX，CodeQL，Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| **多组织 OpenSSF 黄金项目** | 开放里程碑 | 单个维护者组织（`bus factor = 1`）；多维护者路径在 [GOVERNANCE.md](GOVERNANCE.md) 中公开。 |

独立验证任何版本：

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 报告漏洞，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、工作室和播放模式、CLI/协议参考、架构以及安全和信任矩阵
- **[治理](GOVERNANCE.md)** · **[路线图](ROADMAP.md)** · **[贡献指南](CONTRIBUTING.md)** · **[行为准则](CODE_OF_CONDUCT.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
