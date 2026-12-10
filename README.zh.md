<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>) rooms, a swappable cloud option, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

在一个 `$0.00` 本地优先工作室（`127.0.0.1:4310`）中设计相连的房间、街道、街区、角色与因果规则，固定 `<= 44 KB` 的 16:9 JPEG 视觉锚点以保持重访一致性，在本地以 `60–120 FPS` 漫游预烘焙的 `.spz`/`.ply` 3D 高斯泼溅房间或通过统一二进制 WebSocket 舞台流式传输实时世界模型，并为 `@ai-rpg-engine/sidecar` 导出规范的 `sha256:` 内容包。

---

## 主要功能

- **预烘焙的 3DGS 房间查看器 (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** 无依赖的浏览器和 Node 编解码器 (`charter-worlds/splat-codec`)，用于解码标准 3DGS `.ply` (`binary_little_endian` / `ascii`) 和 gzip 压缩的 Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`，包括 v3 最小的三个四元数解包)。使用 `O(N)` `256`-bin 不透明度直方图降采样，将 `4.05M`-高斯 FlashWorld `.spz` 云 (`63–64 MiB`) 加载到 `262,144` 排序的散点中，用于 `~1.3 s` 中的 `#version 300 es` 实例化的 EWA 漫游 (`WASD`，指针锁定/拖动视角，`KeyR` 重置生成点，可编辑的 `moveRadiusMeters` 限制，`1`-单击合成哥特式教堂 `.ply` 装饰，WebGL2 `Pin Frame (<= 44 KB)`, `sourceAnchorSha256` 过时检测，以及 `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`)。
- **开源世界模型优先 (`$0/s`):** 通过环回 WebSocket (`ws://127.0.0.1:8090`) 传输 Apache-2.0 开源权重模型 (`seedleap/zing-0.5` 在 `832×480` 处，并进行中间文本引导，或者 `acvlab/ABot-World-0-5-5B-Iris` 在 `1280×704` 处)，或者使用内置的 **离线存根** (`$0.00/s`) 进行离线演练。
- **四层混合视觉锚点 (`<= 44 KB`):** 使用服务器端的 `sharp` 压缩，在 `44,000` 字节的范围内，确定性地解析房间入口图像 (`variant-directional` > `variant-state` > `entry-directional` > `$0` 无重影 `architectural` > `canonical`)。
- **统一的二进制 WS 阶段 (`/api/stage`):** 一种线协议 (`0x01` JPEG 帧，`0x02` 可选的 48 kHz Int16 PCM 音频，JSON 控制平面)，在 **离线存根**、**开源工作器**和 **Genie 4 Cloud** (`opt-in`, `SpendGuard` 保护) 之间共享。
- **第二阶段 `@ai-rpg-engine/sidecar` 实时游戏模式:** 导出 `@ai-rpg-engine/content-schema` `4.5.0` 数据包，其中包含规范的 `sha256:` 清单，运行精确的字节级 LSP `Content-Length` stdio JSON-RPC (`submitAction` 严格的 5 键模式)，过滤内部 `*-tick` 动词，并将 RPG 回合转换为冷却时间控制的 (`2.0 s`) 阶段脉冲，与预烘焙的 3DGS 或实时流式阶段一起使用。
- **Track B RTX 5090 / Colab 评估 (`bench/colab/`):** 5-Gate CV 评估器 (`metrics_cv.py`)，SM120 FP8 FFN 量化 + 分块/分段 `Wan2.2` VAE 解码 (`zing_optim.py`，峰值 VRAM `21.2–23.3 GiB`)，低 RAM `Iris-5B` 分阶段加载器，本地 FlashWorld 24 视图 3DGS `.spz` 预烘焙 (`gpu_flashworld.py`，`21.6–29.4 s` 每个房间在 RTX 5090 上，峰值 VRAM 为 `25.6 GiB`)，以及 2 秒 `vitals_monitor.py` 软中止保护。
- **无损 `world-forge` 导入:** 通过 `sourceHash` + `lockOverride` 导入，保留固定锚点和自定义房间提示，且具有幂等性 `.wfproject.json`。

---

## 快速入门（`$0.00` 本地开发工具）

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

打开 **`http://127.0.0.1:4310`** 以创作 `Chapel Threshold`（`chiaroscuro-oil-impasto`）和 `Harbor Crossing`（`storybook-gouache`），检查房间，并进入游戏模式。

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

使用开发工具顶部的 **工作器探测**（`GET /api/worker/probe`）来检查 `worker.hello` 功能，而不会干扰活动 GPU 状态。

---

## 安全性和威胁模型

- **已触及的数据与未触及的数据：** 存储用户创作的世界 JSON、JPEG 锚点、上传的 `.spz`/`.ply` 房间溅射点（`96 MiB` / `10M` 高斯盖，具有魔术头验证和 `3x` gzip 解压缩），以及本地支出/会话记录，严格存储在 `--data-dir`（默认情况下为 `./data`）中。 不收集分析、使用指标或遥测数据（`zero telemetry`）。
- **默认情况下进行环回隔离：** 服务器绑定到 `127.0.0.1:4310`，并拒绝非环回 `--host` 值，除非明确提供了 `--allow-non-loopback`（`PERM_NON_LOOPBACK_HOST`，退出 `1`）。
- **CSRF、Origin 和捆绑隔离：** 所有更改状态的 HTTP 路由都需要每个启动的 CSPRNG `X-Charter-Token` 标头；`/api/stage` WebSocket 升级会检查令牌和环回 `Origin`。 `tsconfig.client.json` 强制执行构建时分离（`types: []`，`src/server/**` 除外），并在 CI 中针对 `dist/client` 进行验证。
- **网络出口和支出上限：** 默认情况下，所有出站网络调用都已关闭（`Stub` 和环回 `:8090` 工作器）。 选择加入 `genie-4` 云爆发，仅在配置了 `GEMINI_API_KEY` 时激活，并受持久 `SpendGuard` 上限（`src/server/spend-guard.ts`）的约束。
- **私有漏洞报告：** 通过 [GitHub 安全公告](https://github.com/charter-worlds/charter-worlds/security/advisories/new) 报告问题，或查看 [SECURITY.md](SECURITY.md)。

---

## 文档

- **[登录页面](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight 手册](https://charter-worlds.github.io/charter-worlds/handbook/)** — 入门、开发工具和游戏模式、CLI/协议参考、架构和安全性
- **[贡献指南](CONTRIBUTING.md)** · **[变更日志](CHANGELOG.md)**

---

## 许可证

MIT — 请参阅 [LICENSE](LICENSE)。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
