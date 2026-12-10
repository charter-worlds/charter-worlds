<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

あらゆる実世界の 3D Gaussian Splatting スキャン (`.spz` / `.ply`) をインポートし、`$0.00` のローカルファースト WCAG 2.1 AA スタジオ (`127.0.0.1:4310`) で 60 FPS の非破壊水平調整・スケーリングを行い、部屋同士を歩行可能な 3D ドアウェイポータルで接続し、React 非依存の `19 KB` スタンドアロン Web Player（`charter-worlds play` によるローカル実行、GitHub Pages サブパス、または 1 クリックの itch.io `.zip`）として公開し、SHA-256 検証済みの `.cwbundle.tgz` タウンアーカイブを作成したり、オープンウェイトのワールドモデルや `@ai-rpg-engine/sidecar` プレイモードを駆動したりできます。

---

## 主な機能

- **ユニバーサル 3DGS スキャン正規化 (`SplatTransform` + `FLAG_ANTIALIASED`):** 非破壊の `opengl-y-up` (`.SPZ` / Scaniverse / World Labs)、`opencv-y-down` (`.PLY` / COLMAP / PostShot / Brush / Polycam)、および `z-up` (Blender / Nerfstudio) 座標プリセット、リアルタイム 60 FPS のピッチ/ヨー/ロール/スケール/オフセットスライダー、Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting アルファ補正、配置済みドアウェイをジオメトリに固定する剛体 `ΔM` 連動変換、およびフローター耐性のある `[Auto-Center & Floor]` を備えています。
- **インワールド 3D ドアウェイポータル & マルチルーム 60–120 FPS WebGL2:** 統一された `O(N)` `256` ビン不透明度間引き (`4.05M` ガウシアン → `262,144` スプラット) を備えたメインスレッド外モジュール Web Worker (`splat-decode.worker.ts`)、3 ルーム / `<= 36 MiB` CPU LRU キャッシュ、1 近傍プリフェッチ、方向別 `entryPoses[fromRoomId]`、および `PortalTriggerGuard` 空間ヒステリシスと滑らかなしきい値遷移を備えたゼロ React の `PortalOverlayController` 経由で投影されるルームごとの `portalAnchors[exitId]`。
- **ゼロ React スタンドアロン Web Player (`play`, `export player`, itch.io `.zip`):** あらゆるタウンを `19 KB` gzip 圧縮の静的 Web フォルダ (`base: './'`) またはルート `index.html` 付き itch.io `.zip`（書き込み専用のゼロ依存 PKZIP）としてエクスポートでき、iframe にフォーカスを合わせる `[ Enter ]` 起動プラーク、タッチによるドラッグ視点移動・歩行、WebAudio フォーリー、未ベイク部屋向けの 2D アンカービネットフォールバックを備えています。また、`charter-worlds play` で任意の `.cwbundle.tgz` やローカルタウンを即座に再生できます。
- **ポータブル `.cwbundle.tgz` タウンバンドル & SPDX ライセンス来歴:** `tar -tzf` や `charter-worlds bundle inspect` で検査可能な決定論的 POSIX `ustar` アーカイブ、ファイル単位の SHA-256 検証、Studio の **Town Audit** ドロワー、正直な `NC — Non-Commercial` / `Commercial OK` バッジ、およびバンドルと Web Player エクスポートの両方に適用される `--commercial-only` / `--strip-nc` 強制。
- **オープンソースワールドモデル、4 層ハイブリッドアンカー & `@ai-rpg-engine/sidecar` プレイモード:** Apache-2.0 の `Zing-0.5` や `Iris-5B` をループバック `ws://127.0.0.1:8090` 経由でストリーミング（または `$0/s` の Offline Stub やオプトインの `SpendGuard` 上限付き `genie-4` でリハーサル）し、`<= 44 KB` の 16:9 JPEG アンカーを固定し、`.wfproject.json` を非破壊インポートして、正規の `sha256:` コンテンツパックで決定論的な `@ai-rpg-engine/sidecar` RPG セッションをプレイできます。

---

## クイックスタート（`$0.00` ローカルスタジオとプレイヤー）

**Node.js `>= 22.0.0`** が必要です（Linux、macOS、および Windows でテスト済み）。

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

### 完全な CLI 表面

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

### ソースからのビルド、検証、および監査

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## オプションのオープンソース GPU ワーカー（`ws://127.0.0.1:8090`）

ローカルの RTX 5090 / CUDA GPU または Colab SSH トンネル（`Python >= 3.11`）の場合：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Studio 内の最上部の **ワーカープローブ**（`GET /api/worker/probe`）を使用して、アクティブな GPU 状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル、および信頼マトリックス

- **アクセスされたデータとアクセスされていないデータ:** ユーザーが作成したワールドのJSON、JPEGアンカー、アップロードされた`.spz`/`.ply`のルームスプラット（`96 MiB` / `10M`ガウスキャップ）、`.cwbundle.tgz`アーカイブ（`256 MiB`gzip-bombキャップ、通常ファイルのみのtarガード、SHA-256検証）、静的なWeb Playerのエクスポート（書き込み専用のPKZIP、ゼロのZIPパーサーサーフェス）、およびローカルの消費/セッション台帳を、厳密に`--data-dir`内または明示的なエクスポート対象内に保存します。**一切のテレメトリーデータを収集しません。**
- **実行時サンドボックスによる隔離:** `--allow-non-loopback`が指定されない限り、厳密に`127.0.0.1`に制限されます（`PERM_NON_LOOPBACK_HOST`、終了コード`1`）。Studioでは、`resolveContainedPath()`（`path.relative` + `fs.realpathSync`）、許可リストに登録された`buildSafeSubprocessEnv()` + `__proto__`によるブロック、および`8 KiB`/`16 MiB`のLSPキャップ、タイミングセーフなSHA-256CSRF + 厳格なCSP（`z.config({ jitless: true })`）を使用します。`play`サーバーは、起動時にプリロードされた許可リスト`Map`と、宣言されたプロジェクトアンカーのみから`dist/player/`を提供します（`0` CodeQLアラート、`405`変更時のアラート）。
- **ネットワークからのデータ送信と消費量の制限:** デフォルトでは、外部への呼び出しは無効になっています。オプトインによる`genie-4`クラウドバーストには、`GEMINI_API_KEY`と永続的な`SpendGuard`制限が必要です。

| 信頼と検証の制御 | `v0.4.0` ステータス | 検証 |
|---|---|---|
| **OpenSSF スコアカードとベストプラクティス** | **`8.1 / 10`** · **`189%`** | グレード B スコアカード（`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`：`10/10`）；`#17933` `100%` 合格 / `89%` シルバー / `74%` ゴールド |
| **ランタイムサンドボックスとリークテスト** | 合格（`118/118`） | `test/security-and-leaks.test.ts`、`test/tar-bundle.test.ts`、`test/player-export-and-zip.test.ts`（実際の `tar` + Python `zipfile`） |
| **Property-based fuzzing** | 合格（`6` スイート） | 直接的な `fast-check` スイート（`test/fuzz/*.fuzz.test.ts` + 毎週の `fuzz.yml`） |
| **V8 code coverage gate** | `>= 90% / 80%` | 厳格な CI ゲート（`93.5%` ステートメント / `82.3%` ブランチ）で `src/{shared,server,adapters}/**/*.ts` を実行 |
| **実際のブラウザ CSP と WCAG 2.1 AA** | `0` の違反（`14` の監査） | ヘッドレス Chromium + `@axe-core/playwright` を Studio、3D ポータル、およびルート以外のサブパス `/demo-town/index.html` の静的プレイヤー全体で実行 |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` を `dist/client`、`dist/player`、`dist/server`、および `npm pack` で実行 |
| **依存関係、SAST、およびアテステーション** | `0` の CVE + Sigstore | `npm audit`（ルート + `site/`）、ESLint + SPDX、CodeQL、Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + アトミックな不変リリースフロー |
| **複数組織の OpenSSF ゴールド項目** | オープンマイルストーン | 単一のメンテナー組織（`bus factor = 1`）。複数メンテナーのパスは、[GOVERNANCE.md](GOVERNANCE.md) で公開されています。 |

任意のリリースを独立して検証します。

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性を非公開で [GitHub セキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を通じて報告するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、Studio とプレイモード、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼マトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[コントリビューティングガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
