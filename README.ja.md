<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

接続された部屋、通り、地区、登場人物、および因果関係のルールを、ローカル優先型のスタジオ（`$0.00`、`127.0.0.1:4310`）で設計し、再訪時に永続的に表示されるように、16:9のJPEG形式の視覚的なアンカー（`<= 44 KB`）を配置します。また、ローカルでレンダリングされた3Dガウススプラットの部屋（`.spz`/`.ply`）を`60–120 FPS`で操作したり、統一されたバイナリ形式（WebSocket）でライブのワールドモデルをストリーミングしたり、標準的なコンテンツパック（`sha256:`）を`@ai-rpg-engine/sidecar`用にエクスポートしたりできます。

---

## 主な機能

- **ベイク済み 3DGS ルームビューアー (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** ゼロ依存のブラウザおよび Node コーデック (`charter-worlds/splat-codec`) により、標準的な 3DGS `.ply` (`binary_little_endian` / `ascii`) と gzip 圧縮された Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`、v3 最小3要素クォータニオン展開を含む) をデコードします。`O(N)` `256`-ビン不透明度ヒストグラム間引きにより、`4.05M` ガウシアンの FlashWorld `.spz` 点群 (`63–64 MiB`) を `~1.3 s` で `262,144` 個のソート済みスプラットとして読み込み、`#version 300 es` インスタンス化 EWA ウォークスルーを実現します（`WASD`、ポインターロック/ドラッグ視点操作、`KeyR` スポーンリセット、編集可能な `moveRadiusMeters` 移動半径制限、`1`-クリックで使える合成ゴシック礼拝堂 `.ply` フィクスチャ、WebGL2 `Pin Frame (<= 44 KB)`、`sourceAnchorSha256` 更新検知、`/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`）。
- **オープンソース・ワールドモデル優先 (`$0/s`):** Apache-2.0 オープンウェイトモデル（`seedleap/zing-0.5` の `832×480` ストリーム途中テキスト制御、または `acvlab/ABot-World-0-5-5B-Iris` の `1280×704`）をループバック WebSocket (`ws://127.0.0.1:8090`) 経由でストリーミングするか、組み込みの **オフラインスタブ** (`$0.00/s`) でオフライン検証できます。
- **4層ハイブリッド・ビジュアルアンカー (`<= 44 KB`):** サーバー側の `sharp` 圧縮を用いて `44,000` バイト上限内で部屋の入口画像を決定論的に解決します (`variant-directional` > `variant-state` > `entry-directional` > `$0` ゴーストなし `architectural` > `canonical`)。
- **統合バイナリ WS ステージ (`/api/stage`):** 1つのワイヤプロトコル（`0x01` JPEG フレーム、`0x02` オプション 48 kHz Int16 PCM 音声、JSON 制御プレーン）を **オフラインスタブ**、**オープンソースワーカー**、**Genie 4 クラウド**（`opt-in`、`SpendGuard` 保護）間で共有します。
- **Phase 2 `@ai-rpg-engine/sidecar` ライブプレイモード:** 正規化された `sha256:` マニフェスト付きの `@ai-rpg-engine/content-schema` `4.5.0` パックをエクスポートし、バイト正確な LSP `Content-Length` stdio JSON-RPC (`submitAction` 厳格5キースキーマ) を実行して内部 `*-tick` 動詞をフィルタし、RPG のターンをクールダウン制御された (`2.0 s`) ステージインパルスとしてベイク済み 3DGS やライブストリームステージに反映します。
- **Track B RTX 5090 / Colab 評価 (`bench/colab/`):** 5-Gate CV 評価器 (`metrics_cv.py`)、SM120 FP8 FFN 量子化 + タイル/チャンク分割 `Wan2.2` VAE デコード (`zing_optim.py`、ピーク VRAM `21.2–23.3 GiB`)、低 RAM `Iris-5B` 段階ローダー、ローカル FlashWorld 24視点 3DGS `.spz` ベイク (`gpu_flashworld.py`、RTX 5090 で 1部屋あたり `21.6–29.4 s`、ピーク VRAM `25.6 GiB`)、2秒間隔の `vitals_monitor.py` ソフトアボート保護を備えています。
- **非破壊 `world-forge` インポート:** `sourceHash` + `lockOverride` により、ピン留めされたアンカーとカスタムルームプロンプトを保持するべき等な `.wfproject.json` インポート。

---

## クイックスタート（`$0.00` ローカルスタジオ）

### `npx` またはグローバルCLI経由で実行

**Node.js `>= 22.0.0`** が必要です（Linux、macOS、およびWindowsでテスト済み）。

```bash
npx charter-worlds --data-dir ./my-worlds
```

または、グローバルにインストールします。

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

**`http://127.0.0.1:4310`** を開いて、`Chapel Threshold`（`chiaroscuro-oil-impasto`）および`Harbor Crossing`（`storybook-gouache`）を作成し、部屋を検査し、プレイモードに入ります。

### CLIオプション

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

### ソースからのビルドと検証

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
```

---

## オプションのオープンソースGPUワーカー（`ws://127.0.0.1:8090`）

ローカルのRTX 5090 / CUDA GPUまたはColab SSHトンネル（`Python >= 3.11`）の場合：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

スタジオ内の上部の**ワーカープローブ**（`GET /api/worker/probe`）を使用して、アクティブなGPUの状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティと脅威モデル

- **アクセスされたデータとアクセスされていないデータ：** ユーザーが作成したワールドJSON、JPEGアンカー、アップロードされた`.spz`/`.ply`の部屋のスプラット（`96 MiB` / `10M` Gaussianキャップ、マジックヘッダーの検証と`3x` gzip圧縮解除付き）、およびローカルの支出/セッションの台帳を、厳密に`--data-dir`（デフォルトでは`./data`）内に保存します。分析、使用状況のメトリック、またはテレメトリ（`zero telemetry`）は収集しません。
- **デフォルトでのループバック分離：** サーバーは`127.0.0.1:4310`にバインドし、明示的に`--allow-non-loopback`が指定されない限り、非ループバックの`--host`値を拒否します（`PERM_NON_LOOPBACK_HOST`、終了 `1`）。
- **CSRF、Origin、およびバンドル分離：** 状態を変更するすべてのHTTPルートには、ブートごとに生成されるCSPRNG `X-Charter-Token` ヘッダーが必要です。`/api/stage` WebSocket アップグレードでは、トークンとループバック `Origin` の両方がチェックされます。`tsconfig.client.json` は、ビルド時の分離（`types: []`、`src/server/**` は除く）を強制し、CIで`dist/client`に対して検証されます。
- **ネットワークの送信と支出制限：** デフォルトでは、アウトバウンドネットワーク呼び出しはオフになっています（`Stub` およびループバック `:8090` ワーカー）。オプトインの`genie-4` クラウドバーストは、`GEMINI_API_KEY` が構成されている場合にのみアクティブになり、永続的な`SpendGuard` 制限（`src/server/spend-guard.ts`）によって制限されます。
- **プライベートな脆弱性報告：** [GitHub セキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を介して問題を報告するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、スタジオとプレイモード、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティ
- **[貢献ガイド](CONTRIBUTING.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
