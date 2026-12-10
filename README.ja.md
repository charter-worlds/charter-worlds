<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

接続された部屋、通り、地区、キャストメンバー、および因果関係のルールを、ローカル優先の WCAG 2.1 AA 準拠の `$0.00` スタジオ (`127.0.0.1:4310`) で設計し、再訪時に永続的に表示されるように `<= 44 KB` 16:9 JPEG 形式の視覚的なアンカーを配置し、複数の部屋にわたるベイク処理された `.spz`/`.ply` 3D Gaussian Splat 空間を `60–120 FPS` メインスレッド外でレンダリングし、ライセンスが検証された `.cwbundle.tgz` 町のアーカイブをパッケージ化し、統合されたバイナリ WebSocket ステージ上でオープンウェイトのワールドモデルをストリーミングし、標準的な `sha256:` コンテンツパックを `@ai-rpg-engine/sidecar` 用にエクスポートします。

---

## 主な機能

- **マルチルームベイク処理 3DGS ビューワー (`.spz` / `.ply`、`60–120 FPS` WebGL2、`$0/s`):** 依存関係のないブラウザおよび Node コーデック (`charter-worlds/splat-codec`) で、`.ply` (`binary_little_endian` / `ascii`) および Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`) をデコードし、統合された `O(N)` `256`-bin 形式の不透明度ヒストグラムの削減 (`4.05M` ガウス → `262,144` スプラット) を行います。Transferable 型の配列を使用したモジュール Web Worker (`splat-decode.worker.ts`) 内でデコードを実行し、3 つの部屋 / `<= 36 MiB` CPU LRU キャッシュ、`requestIdleCallback` 1 近傍プリフェッチ、明示的な WebGL2 `disposeGpuResources()` + コンテキスト損失からの復旧、および方向性 `entryPoses[fromRoomId]` + `[Capture Entry Pose]` ドアウェイの連続性を実現します。
- **ポータブル `.cwbundle.tgz` 町バンドルと SPDX ライセンスの出所:** 決定的な POSIX `ustar` + `node:zlib` アーカイブ (`src/server/tar-bundle.ts`) で、標準の `tar -tzf` を使用して検査可能であり、ファイルごとの SHA-256 ダイジェストと SPDX アセットの出所 (`CC-BY-NC-SA-4.0` 対 `Apache-2.0`/`MIT`) を持ち、正直な UI バッジ (`NC — Non-Commercial` / `Commercial OK`) と `--commercial-only` / `--strip-nc` の強制機能を備えています。
- **オープンソースのワールドモデル優先 (`$0/s`):** Apache-2.0 オープンウェイトモデル (`seedleap/zing-0.5` を `832×480` で、ストリーム途中のテキストによる制御、または `acvlab/ABot-World-0-5-5B-Iris` を `1280×704` で) をループバック WebSocket (`ws://127.0.0.1:8090`) 経由でストリーミングするか、組み込みの **オフラインスタブ** (`$0.00/s`) を使用してオフラインでリハーサルを行います。
- **4 層ハイブリッド視覚アンカー (`<= 44 KB`):** サーバー側の `sharp` 圧縮を使用して、部屋への入り口の画像を決定的に解決します (`variant-directional` > `variant-state` > `entry-directional` > `$0` ゼロゴースト `architectural` > `canonical`)。圧縮されたデータは `44,000` バイトの範囲内に収まります。
- **統合されたバイナリ WS ステージ (`/api/stage`) と `@ai-rpg-engine/sidecar` 再生モード:** 1 つのワイヤプロトコル (`0x01` JPEG フレーム、`0x02` オプションの 48 kHz Int16 PCM オーディオ、JSON 制御プレーン) を、**オフラインスタブ**、**オープンソースワーカー**、および **Genie 4 Cloud** (`opt-in`、`SpendGuard` で保護) 間で共有し、標準的な `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` パックとバイト単位で正確な LSP stdio JSON-RPC ターンと組み合わせます。
- **トラック B RTX 5090 / Colab 評価 (`bench/colab/`) と `world-forge` インポート:** 5 ゲート CV 評価器 (`metrics_cv.py`)、SM120 FP8 FFN 量子化 + タイル化/チャンク化された `Wan2.2` VAE デコード (`zing_optim.py`)、低 RAM `Iris-5B` ステージングローダー、ローカル FlashWorld `.spz` ベンチマーク (`gpu_flashworld.py`)、2 秒の `vitals_monitor.py` ソフトアボートガード、および非破壊的な `.wfproject.json` インポート。

---

## クイックスタート (`$0.00` ローカルスタジオ)

### `npx` またはグローバル CLI を介して実行

**Node.js `>= 22.0.0`** が必要です (Linux、macOS、および Windows でテスト済み)。

```bash
npx charter-worlds --data-dir ./my-worlds
```

または、グローバルにインストールします。

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

**`http://127.0.0.1:4310`** を開いて、`Chapel Threshold` (`chiaroscuro-oil-impasto`) および `Harbor Crossing` (`storybook-gouache`) を作成し、複数の部屋にわたるベイク処理された 3DGS 空間を歩き回り、`.cwbundle.tgz` アーカイブをエクスポートし、再生モードに入ります。

### CLI とバンドルコマンド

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

### ソースからビルド、検証、および監査

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## オプションのオープンソース GPU ワーカー (`ws://127.0.0.1:8090`)

ローカル RTX 5090 / CUDA GPU または Colab SSH トンネル (`Python >= 3.11`) の場合:

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

スタジオ内の上部の **ワーカープローブ** (`GET /api/worker/probe`) を使用して、アクティブな GPU 状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル、および信頼マトリックス

- **アクセスされたデータとアクセスされていないデータ:** ユーザーが作成したワールド JSON、JPEG アンカー、アップロードされた `.spz`/`.ply` 部屋のスプラット (`96 MiB` / `10M` ガウスキャップ)、`.cwbundle.tgz` バンドル (`256 MiB` gzip-bomb キャップ、通常ファイルのみの tar タイプフラグガード、SHA-256 検証)、およびローカルの支出/セッション台帳を、厳密に `--data-dir` 内に保存します。**ゼロテレメトリ**を収集します。
- **ランタイムサンドボックスによる隔離:** 厳密に `127.0.0.1:4310` にバインドされ、`--allow-non-loopback` が渡された場合にのみ `PERM_NON_LOOPBACK_HOST` (終了 `1`) になります。ディスクアクセスは `resolveContainedPath()` (`path.relative` + `fs.realpathSync`) 経由でルーティングされ、`@ai-rpg-engine/sidecar` は `buildSafeSubprocessEnv()` 許可リスト + `__proto__` パッチブロック + `8 KiB`/`16 MiB` LSP キャップによって隔離され、タイミングセーフな SHA-256 `X-Charter-Token` CSRF、ループバック `Origin`、および厳密な CSP (`z.config({ jitless: true })`、`0` Chromium CSP 違反) が適用されます。
- **ネットワークからのデータ送信と支出制限:** アウトバウンド呼び出しはデフォルトで無効になっています。オプトイン `genie-4` クラウドバーストには、`GEMINI_API_KEY` と永続的な `SpendGuard` 制限が必要です。

| 信頼と検証の制御 | `v0.3.0` ステータス | 検証 |
|---|---|---|
| **ランタイムサンドボックスとリークテスト** | 合格 | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | 合格 | 直接 `fast-check` スイート (`test/fuzz/*.fuzz.test.ts` + 毎週 `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | `src/{shared,server,adapters}/**/*.ts`に対して、`vitest.config.ts`でハードゲートをかける。 |
| **実際のブラウザ CSP と WCAG 2.1 AA** | `0` 違反 | ヘッドレス Chromium + `@axe-core/playwright` (`e2e-browser-smoke` in `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (2 つのテンポラリディレクトリ、`git archive HEAD` から) |
| **Dependencies, SAST & SBOM** | `0` CVE + Sigstore | `npm audit` (ルート + `site/`)、ESLint + SPDX、CodeQL、Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| **マルチ組織 OpenSSF ゴールドアイテム** | オープンマイルストーン | 単一のメンテナー組織 (`bus factor = 1`)。マルチメンテナーのパスは、[GOVERNANCE.md](GOVERNANCE.md) で公開されています。 |

任意のリリースを独立して検証します。

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性を [GitHub セキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を介して非公開で報告するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、スタジオと再生モード、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼マトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[貢献ガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
