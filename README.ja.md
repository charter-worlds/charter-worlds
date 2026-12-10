<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

あらゆる現実世界の 3D ガウススプラッティングスキャン（`.spz` / `.ply`）をインポートし、60 FPS で非破壊的にレベルとスケールを調整し、ローカル優先の WCAG 2.1 AA 準拠の `$0.00` スタジオ（`127.0.0.1:4310`）で、歩行可能な 3D ドアウェイポータルで部屋を接続し、モノトーンの固定点 **タウン監査** によってチェックされた検査可能な 3D ホットスポット/フラグを検査したり、ゼロ React `23.8 kB` で gzip 圧縮されたスタンドアロン Web プレイヤー（SVG タウンマップ、オプションの FPS ポインターロック、品質プリセット、`#room=` ディープリンク、およびアコースティックルーム Foley を搭載）を公開したり、または **[ライブ 3 ルームインタラクティブデモ](https://charter-worlds.github.io/charter-worlds/demo/)** をブラウザで直接試すことができます。

---

## 主な機能

- **汎用 3DGS スキャン正規化（`SplatTransform` + `FLAG_ANTIALIASED`）：** 非破壊的な `opengl-y-up`（`.SPZ` / Scaniverse / World Labs）、`opencv-y-down`（`.PLY` / COLMAP / PostShot / Brush / Polycam）、および `z-up`（Blender / Nerfstudio）座標プリセット。ライブ 60 FPS のピッチ/ヨー/ロール/スケール/オフセットスライダー、Niantic SPZ `FLAG_ANTIALIASED` Mip-Splatting アルファ補正、配置されたドアウェイをジオメトリに固定する剛体 `ΔM` 共同変換、およびフローター耐性のある `[Auto-Center & Floor]` を搭載。
- **3D ドアウェイポータル、インタラクティブホットスポット、および固定点タウン監査：** 各部屋に `portalAnchors[exitId]` と `hotspotAnchors[interactableId]` を配置し、60〜120 FPS の WebGL2 スプラット（`PortalOverlayController` + `PortalTriggerGuard` ヒステリシス、ロックされたドアの `1.20 m` デッドバンド、およびレチクルタイブレーキング）を配置し、軽量なブール型の検出フラグ（`setsFlag` / `requiresFlag` / `lockedMessage`）をワイヤリングし、到達不能な部屋、欠落したフラグプロデューサー、または循環的なソフトロックを静的に検出（`src/shared/town-audit.ts`、Studio **タウン監査**、および `bundle inspect`）します。
- **没入感のある `23.8 kB` ゼロ React スタンドアロン Web プレイヤー（`init --demo`、`play`、`export player`）：** 任意のタウンを `23.8 kB` で gzip 圧縮された静的フォルダー（`base: './'`）またはルート `index.html` itch.io `.zip`（書き込み専用 PKZIP）にエクスポートします。XSS セーフな `textContent` のみ Lore Cards、`Clues X/Y` 検出カウンター、フォグ・オブ・ウォー SVG タウンマップ（`M`）、オプションの `[FPS Look (L)]` ポインターロック + 中央レチクル `[E]`、`64k`/`262k`/`524k` 品質プリセット、許可リストに登録された `#room=<id>` ディープリンク、ルームアコースティック Foley プロファイル、インメモリ `[Reset]`（ゼロ Web ストレージ）、および 2D アンカーフォールバックを搭載。または、3 ルームの MIT デモを `charter-worlds init ./my-world --demo` を使用してすぐに構築します。
- **ポータブル `.cwbundle.tgz` タウンバンドルと SPDX ライセンスの出所：** 決定的な POSIX `ustar` アーカイブは、`tar -tzf` または `charter-worlds bundle inspect` で検査可能で、ファイルごとの SHA-256 検証、Studio **タウン監査**ドロワー、正直な `NC — Non-Commercial` / `Commercial OK` バッジ、およびバンドルと Web プレイヤーのエクスポートの両方で `--commercial-only` / `--strip-nc` を適用します。
- **オープンソースの世界モデル、4 層ハイブリッドアンカー、および `@ai-rpg-engine/sidecar` プレイモード：** Apache-2.0 `Zing-0.5` または `Iris-5B` をループバック `ws://127.0.0.1:8090` 経由でストリーミングするか（または `$0/s` オフラインスタブとオプションの `SpendGuard` キャップ付き `genie-4` でリハーサルします）、`<= 44 KB` 16:9 JPEG アンカーをピン留めし、`.wfproject.json` を非破壊的にインポートし、決定的な `@ai-rpg-engine/sidecar` RPG セッションを標準的な `sha256:` コンテンツパックでプレイします。

---

## クイックスタート（`$0.00` ローカルスタジオ＆プレイヤー）

**Node.js `>= 22.0.0`** が必要です（Linux、macOS、および Windows でテスト済み）。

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

### 完全な CLI 表面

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

ローカル RTX 5090 / CUDA GPU または Colab SSH トンネル（`Python >= 3.11`）の場合：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Studio 内の最上部の **ワーカープローブ**（`GET /api/worker/probe`）を使用して、アクティブな GPU 状態を妨げることなく `worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル、および信頼マトリックス

- **アクセスされたデータとアクセスされていないデータ：** ユーザーが作成したワールド JSON、JPEG アンカー、アップロードされた `.spz`/`.ply` ルームスプラット（`96 MiB` / `10M` ガウスキャップ）、`.cwbundle.tgz` アーカイブ（`256 MiB` gzip-bomb キャップ、通常ファイルのみの tar ガード、SHA-256 検証）、静的 Web プレイヤーのエクスポート（書き込み専用 PKZIP、ゼロ ZIP パーサー表面）、およびローカルの支出/セッション台帳を、厳密に `--data-dir` / 明示的なエクスポートターゲット内に保存します。**ゼロテレメトリ**を収集します。
- **ランタイムサンドボックスによる隔離：** 厳密に `127.0.0.1` にバインドされ、`--allow-non-loopback` が提供された場合にのみ `PERM_NON_LOOPBACK_HOST`、終了 `1`。Studio は `resolveContainedPath()`（`path.relative` + `fs.realpathSync`）、許可リストに登録された `buildSafeSubprocessEnv()` + `__proto__` ブロッキング + `8 KiB`/`16 MiB` LSP キャップ、およびタイミングセーフな SHA-256 CSRF + 厳密な CSP（`z.config({ jitless: true })`）を使用します。`play` サーバーは、起動時にプリロードされた許可リスト `Map` と宣言されたプロジェクトアンカーからのみ `dist/player/` を提供します（`0` CodeQL アラート、`405` での変更）。
- **ネットワークアウトバウンドと支出制限：** アウトバウンド呼び出しはデフォルトで無効です。オプションの `genie-4` クラウドバーストには、`GEMINI_API_KEY` と永続的な `SpendGuard` 制限が必要です。

| 信頼と検証の制御 | `v0.5.0` ステータス | 検証 |
|---|---|---|
| **OpenSSF スコアカードとベストプラクティス** | **`8.2 / 10`** · **`191%`** | グレード B スコアカード（`Signed-Releases: 9`、`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`：`10/10`）；`#17933` `100%` 合格 / **`91%` シルバー** |
| **Static analysis (CodeQL)** | **`0` オープンアラート** | `js/polynomial-redos`（`slugifyId`）と `js/stack-trace-exposure`（`studio-server.ts`）は修正済み。`init` は CLI のみ |
| **ランタイムサンドボックスと到達可能性テスト** | 合格（`143/143`） | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | 合格（`7` スイート） | 直接 `fast-check` スイート（`test/fuzz/*.fuzz.test.ts`、`parseSafeRoomHash` ファジング + 毎週 `fuzz.yml`） |
| **V8 code coverage gate** | `>= 90% / 80%` | 厳格な CI ゲート（`94.3%` ステートメント / `83.7%` ブランチ）で `src/{shared,server,adapters}/**/*.ts` を実行 |
| **実際のブラウザ CSP と WCAG 2.1 AA** | `0` 違反（`18` 監査） | ヘッドレス Chromium + `@axe-core/playwright` を Studio、3D ポータル、サブパスプレイヤー、および完全な 3 ルーム `/charter-worlds/demo/` ウォークスルーで実行 |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` を `dist/client`、`dist/player`、`dist/server`、および `npm pack` で実行 |
| **依存関係、SAST、およびアテステーション** | `0` CVE + 不変 | `npm audit`（ルート + `site/`）、ESLint + SPDX、Node 24 OIDC + CycloneDX SBOM + Sigstore + GitHub 不変リリース |
| **マルチ組織 OpenSSF ゴールドアイテム** | オープンマイルストーン | 単一のメンテナー組織（`bus factor = 1`）。マルチメンテナーパスは、[GOVERNANCE.md](GOVERNANCE.md) で公開されています。 |

任意のリリースを独立して検証します。

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性を非公開で報告するには、[GitHub セキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を使用するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[ライブインタラクティブ 3DGS デモ](https://charter-worlds.github.io/charter-worlds/demo/)** · **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、Studio & プレイモード、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼マトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[貢献ガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
