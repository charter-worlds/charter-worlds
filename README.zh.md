<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, with a swappable cloud option and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português</a>
</p>

设计互联的房间、街道、区域、角色和因果规则，在一个 `$0.00` 本地优先的工作室（`127.0.0.1:4310`）中，固定 `<= 44 KB` 16:9 JPEG 视觉锚点以实现永久性，在统一的二进制 WebSocket 舞台上实时呈现空间，并导出规范的 `sha256:` 内容包，用于 `@ai-rpg-engine/sidecar`。

---

## 主要功能

- **首个开源世界模型（`$0/s`）：** 通过环回 WebSocket（`ws://127.0.0.1:8090`）传输 Apache-2.0 开源权重模型（`seedleap/zing-0.5` 在 `832×480` 处，具有中间流文本引导，或 `acvlab/ABot-World-0-5-5B-Iris` 在 `1280×704` 处），或使用内置的 **离线桩**（`$0.00/s`）进行离线演练。
- **四层混合视觉锚点（`<= 44 KB`）：** 使用服务器端 `sharp` 压缩，在 `44,000` 字节的范围内，确定性地解析房间入口图像（`variant-directional` > `variant-state` > `entry-directional` > `$0` 无重影 `architectural` > `canonical`）。
- **统一的二进制 WS 舞台（`/api/stage`）：** 一种线协议（`0x01` JPEG 帧，`0x02` 可选的 48 kHz Int16 PCM 音频，JSON 控制平面），在 **离线桩**、**开源工作器**和 **Genie 4 云**（`opt-in`，`SpendGuard` 保护）之间共享。
- **第二阶段 `@ai-rpg-engine/sidecar` 实时游戏模式：** 导出 `@ai-rpg-engine/content-schema` `4.5.0` 包，其中包含规范的 `sha256:` 清单，运行精确的字节级 LSP `Content-Length` stdio JSON-RPC（`submitAction` 严格的 5 键模式），过滤内部 `*-tick` 动词，并将 RPG 回合转换为冷却门控（`2.0 s`）的舞台脉冲。
- **B 轨道 RTX 5090 / Colab 评估（`bench/colab/`）：** 5 门 CV 评估器（`metrics_cv.py`），SM120 FP8 FFN 量化 + 平铺/分块 `Wan2.2` VAE 解码（`zing_optim.py`，峰值 VRAM `21.2–23.3 GiB`），低 RAM `Iris-5B` 分阶段加载器，以及 2 秒 `vitals_monitor.py` 软中止保护。
- **非破坏性 `world-forge` 导入：** 通过 `sourceHash` + `lockOverride` 导入，保留固定的锚点和自定义房间提示，且具有幂等性 `.wfproject.json`。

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

打开 **`http://127.0.0.1:4310`** 以创建 `Chapel Threshold`（`chiaroscuro-oil-impasto`）和 `Harbor Crossing`（`storybook-gouache`），检查房间，并进入游戏模式。

### CLI 选项

```text
charter-worlds [options]

  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### 从源代码构建和验证

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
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

## 安全与威胁模型

- **已触及的数据与未触及的数据：** 将用户创建的世界 JSON、JPEG 锚点和本地支出/会话记录严格存储在 `--data-dir` 中（默认情况下为 `./data`）。 不收集分析、使用指标或遥测数据（`zero telemetry`）。
- **默认情况下进行环回隔离：** 服务器绑定到 `127.0.0.1:4310`，并拒绝非环回 `--host` 值，除非明确提供了 `--allow-non-loopback`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。
- **CSRF、Origin 和捆绑隔离：** 所有更改状态的 HTTP 路由都需要每个启动的 CSPRNG `X-Charter-Token` 标头；`/api/stage` WebSocket 升级会检查令牌和环回 `Origin`。 `tsconfig.client.json` 强制执行构建时分离（`types: []`，`src/server/**` 除外），并在 CI 中针对 `dist/client` 进行验证。
- **网络出口和支出上限：** 默认情况下，所有出站网络调用都已关闭（`Stub` 和环回 `:8090` 工作器）。 选择加入 `genie-4` 云爆发仅在配置了 `GEMINI_API_KEY` 时激活，并且受持久 `SpendGuard` 上限（`src/server/spend-guard.ts`）的约束。
- **私有漏洞报告：** 通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 报告问题，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、工作室和游戏模式、CLI/协议参考、架构和安全
- **[贡献指南](CONTRIBUTING.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
