<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake commercial-safe Apache-2.0 rooms locally with <code>--max-splats</code> &amp; optional <code>pycolmap</code> global BA, stream-compact <code>.ply</code> scans up to 256 MiB (14× smaller <code>.spz</code> v3), publish a HiDPI <code>26.85 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Dual-360° Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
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

ローカルで、スマートフォンやタブレットから撮影したビデオや写真から、商用利用可能な Apache-2.0 形式の 3D ガウススプラッティングによる部屋をビルドします（`facebook/map-anything-apache` + オプションの BSD-3 `pycolmap` グローバルバンドル調整 + `Brush v0.3.0`）。または、任意の現実世界の `.spz` / `.ply` スキャンデータを最大 `256 MiB` までインポートし、自動 `14x` SH0 `.spz` v3 ストリーミング圧縮を適用します。60 FPS で `$0.00` ローカル優先の WCAG 2.1 AA 準拠のスタジオ（`127.0.0.1:4310`）で部屋のレベルとグレードを調整し、キャプチャを意識した 10 cm の歩行可能なコリジョン（`WalkGrid` + バイナリ glTF 2.0 `room.collision.glb`）を抽出し、軽量で React を使用しない HiDPI `26.85 KiB` のスタンドアロン Web Player を公開するか、**Godot 4、Unity 6、Unreal Engine 5、および glTF 2.0（`KHR_gaussian_splatting`、ネイティブ Blender 5.3.0 で検証済み）**で使用できる、再生可能なトリガー付きパッケージをエクスポートします。

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

ライブのデュアル 360° Apache-2.0/MIT **[Cloister Chapel Demo](https://charter-worlds.github.io/charter-worlds/demo/)** を WebGL2 (`huggingface.co/datasets/charter-worlds/demo-showcase` @ 不変の SHA `f2b1fdbc`) で体験するか、アップグレードされた `20.4k–21.8k` の薄型サーフェル `.spz` v3 部屋をオフラインで作成します（`npx charter-worlds init ./my-world --demo`）。

---

## 主な機能

- **ローカル Apache-2.0 ルームベイク（`--max-splats` & オプションの `pycolmap` グローバル BA）：** 商業利用可能な SH0 ルームを、`facebook/map-anything-apache`、自動オプションの BSD-3 `pycolmap` グローバルバンドル調整（`1.74–2.56 cm` 360° ATE）、`OPPOSITE_VIEW_COLLAPSE` ゲーティング、および3段階のスプラットキャッピング（`0.60x` `points3D.bin` シードサブサンプリング + ネイティブ `Brush v0.3.0 --max-splats` + ポストブラシクランプ）を使用して再構築するために、CLIのみの `charter-worlds doctor --bake`、`charter-worlds inspect colmap <dir>`、および `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>` を実行します。
- **256 MiB ストリーミング `.ply` コンパクト化 & キャプチャー対応 `WalkGrid`：** プログレッシブスラブストリーミングインジェストストリップ `f_rest_*` を、標準の RUB `.spz` v3（`~14x` より小さい）にリアルタイムで変換します。COLMAP `images.{bin,txt}` または `capture.json` のポーズをインポートして、`captureEnvelope` 境界を導き出し、指向性のある半球状のフラスタムファン `WalkGrid` を使用して、`0.55 m` スポーンクリアランスディスクとの衝突を検出し、スタジオのソフトヨーコーンロック、および決定的なバイナリ glTF 2.0 `room.collision.glb`（`CW_Floor_Nav`、`CW_Wall_Collider`、`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、`CW_Hotspot_*`）を適用します。
- **HiDPI `26.85 KiB` スタンドアロンWebプレイヤー & ライブデュアル360°ショーケース：** `ResizeObserver` を使用した HiDPI WebGL2 プレイヤー（`preserveDrawingBuffer: false`、スケールされた HiDPI EWAクランプ、CSS-px Retina `dpr=2` / モバイル3Dピンアライメント）を、GitHub Pagesまたはitch.io `.zip`（書き込み専用PKZIP）にエクスポートします。この際、`WalkGrid` の壁による囲い込み、モバイル `44x44` pxタッチパッド、ルームの奥行きフォグ、XSS対策済みのLore Cards、`Clues X/Y` カウンター、フォグ・オブ・ウォーSVGタウンマップ（`M`）、オプトインFPSポインターロック（`L`）、品質プリセット、許可リストに登録された `#room=<id>` ディープリンク、アコースティックルームの Foley、ゼロWebストレージ、および2Dアンカーフォールバックを使用します。
- **プレイ可能なマルチエンジンランタイムグルー（`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`）：** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` を実行して、SH0 準拠の正規化されたスプラット（`.spz` v3、COLMAP `.ply`、または承認された `KHR_gaussian_splatting` `.splat.glb` でネイティブに検証されたもの（**Blender 5.3.0**内））を出力し、共同登録された `room.collision.glb`、`world.cw.json`、およびゼロプラグイン依存のランタイムトリガー（`CharterRoomController.gd`、`Scripts/CharterRoomTriggers.cs`、および UE5 `import_charter_world.py` スポーン `PlayerStart` + タグ付けされた `TriggerBox` アクター）を適用します。
- **軽量な3次元ランタイム & 検証可能なサプライチェーン：** 厳密に **3つのランタイム依存関係**（`sharp`、`ws`、`zod`）のみを搭載します。Reactはビルド時にのみ使用され（`devDependencies`）、`@google/genai` はオプションのピア依存関係であり、`GENIE_SDK_NOT_INSTALLED` を使用して遅延ロードされ、ゼロ `.d.ts` 型リークが発生します。オフラインロックファイルで固定された34コンポーネントの CycloneDX SBOM（`scripts/generate-prod-sbom.mjs`）、[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)、およびSHAで固定された `dependency-review.yml` によってサポートされます。
- **3Dドアウェイ、ホットスポット、フィックスポイントタウン監査 & ポータブルバンドル：** ワイヤ検出フラグ（`setsFlag` / `requiresFlag` / `lockedMessage`）、**タウン監査**および `bundle inspect` を使用して、到達不能なルームまたはソフトロックを静的に検出します。バンドル、Webプレイヤー、およびエンジンパック全体で、`--commercial-only` / `--strip-nc` SPDXライセンスゲートを適用するか、オープンソースの世界モデル（`Zing-0.5` / `Iris-5B`）と `@ai-rpg-engine/sidecar` プレイモードをストリーミングします。

---

## クイックスタート（`$0.00` ローカルスタジオ、ビルド、プレイヤー & エンジンエクスポート）

**Node.js `>= 22.0.0`** が必要です（Linux、macOS、および Windows でテスト済み）。

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, 20.4k-21.8k thin-surfel .spz v3)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a splat-capped room
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF / Blender 5.3)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### 完全な CLI 表面

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--dry-run] [--force-collapse] [--json]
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

### ソースからのビルド、検証、および監査

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/generate-prod-sbom.mjs > /dev/null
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

スタジオ内の上部の **Worker Probe**（`GET /api/worker/probe`）を使用して、アクティブな GPU 状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル & 信頼マトリックス

- **アクセスされたデータとアクセスされていないデータ：** ユーザーが作成したワールド JSON、JPEG アンカー、アップロードされた `.spz`（`96 MiB` 制限）、およびストリーミングされた `.ply` 部屋のスプラット（`256 MiB` プログレッシブスラブバイナリ LE 制限、`32 MiB` ASCII 制限、`16 KiB` ヘッダーのスキャン境界、シングルフライトミューテックス、`30 s` ストリームタイムアウト）、COLMAP ポーズファイル（`16 MiB` 制限）、`.cwbundle.tgz` アーカイブ（`256 MiB` gzip-bomb 制限、通常ファイルのみの tar ガード、SHA-256 検証）、静的な Web Player、およびマルチエンジンエクスポート（書き込み専用 PKZIP、ゼロ ZIP パーサー表面）、および `--data-dir` または明示的なエクスポートパス内のローカルの支出/セッション台帳を保存します。**ゼロのテレメトリ**を収集します。
- **ランタイムサンドボックス封じ込め & CLI 専用のベーカー分離：** 厳密に `127.0.0.1` にバインドされます（`--allow-non-loopback` が指定された場合を除く）（`PERM_NON_LOOPBACK_HOST`、終了 `1`）。`src/server/bake-runner.ts` は `src/server/cli.ts` によってのみインポートされます（`studio-server.ts` からのトランジティブなインポートはゼロ）、先頭の `-` フラグとシンボリックリンクを拒否し、`realpathSync` + 実行可能ファイル名許可リストを強制し、`shell: false` で実行し、`PYTHONNOUSERSITE=1` を設定し、子環境からすべての環境変数を削除します。スタジオは `resolveContainedPath()`（`path.relative` + `fs.realpathSync`）を強制し、列挙型許可リストによる読み取り専用 RAM ストリーミングを `/export/engine.zip` で実行し、許可リストに登録されたサイドカー環境 + `__proto__` ブロッキング + LSP フレーム制限、タイミングセーフな SHA-256 CSRF + 厳密な CSP（`z.config({ jitless: true })`）、および Zod で制限された `WalkGrid` RLE ペイロードを適用します。`play` サーバーは、起動時にプリロードされた許可リストと宣言されたプロジェクトアンカーからのみ `dist/player/` を提供します（`0` CodeQL アラート、`405` 変更時）。
- **ネットワークアウトバウンド、サプライチェーンの衛生管理 & 支出制限：** アウトバウンド呼び出しはデフォルトで無効になっています。オプションの `genie-4` クラウドバーストには、`GEMINI_API_KEY`、オプションの `@google/genai` ピア、および永続的な `SpendGuard` 制限が必要です。資格情報のローテーション（`OSPS-BR-07.02`）と SCA/ライセンスガバナンス（`OSPS-VM-05`）は、[SECURITY.md](SECURITY.md) および [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) に記載されています。

| 信頼と検証の制御 | v0.8.0 ステータス | 検証 |
|---|---|---|
| OpenSSF ベストプラクティス & OSPS ベースライン | #17933：100% 達成 · シルバー 98% | OSPS ベースライン L1 100% & L2 100%。ピン留めされた依存関係、ファジング、脆弱性、SAST、CI テスト、パッケージング、および 5 回連続の不変リリース。 |
| 静的分析（CodeQL） | 0 件の未解決のアラート | サーバー、クライアント、プレイヤー、ストリーミングインジェスト、COLMAP ゲート、CLI ベーカー、オーバーレイスクリプト、およびエンジンエクスポートのすべてで、未解決のアラートはゼロ。 |
| 自動化されたユニット、数学、およびランタイムテスト | 合格（221/221） | 39個のVitestスイート（jsdomは使用せず）、これには4つのブラウザ/プレイヤーランタイム状態マシン、bake --max-splats、フェイルクローズドHFオーバーレイ、およびサンドボックスコントロールが含まれます。 |
| プロパティベースのファジング | 合格（9つのスイート） | WalkGrid RLE、コーデック、変換、到達可能性、tar、zip、パス、およびサイドカーRPCをカバーする、直接的な高速チェックスイート |
| 統合されたV8コードカバレッジゲート | >= 90% / 80% | 厳格なCIゲート（共有、サーバー、アダプター、およびブラウザ/プレイヤーランタイムモジュール全体で、ステートメントの92.9%、ブランチの82.6%） |
| 3つのブラウザでのWebGL2およびWCAG 2.1 AA CI | 違反0件（23回の監査） | Playwright WebGL2 + axe-core（Chromium & Firefox（ubuntu-24.04）およびWebKit（macos-15））、ネイティブBlender 5.3.0 .splat.glb/.collision.glbインポートの検証 |
| 軽量なランタイムとオフラインのCycloneDX SBOM | 3つのランタイム依存関係、34個のSBOMノード | ランタイムではsharp、ws、zodのみ（React 0、@google/genai 0）；lockfileで固定されたscripts/generate-prod-sbom.mjs、THIRD_PARTY_NOTICES.md、SHAで固定されたdependency-review.yml |
| 再現可能なビルドとアテステーション | REPRODUCIBLE_BUILD_OK | クライアント、プレイヤー、サーバー、およびnpmパック全体でのクロスプラットフォームビルドのパリティ；Node 24 OIDC、Sigstore provenance、SHA256SUMS、およびGitHubによる不変リリース |
| 複数の組織にわたるOpenSSFゴールドアイテム | オープンマイルストーン | 単一のメンテナー組織（バスファクター1）；複数のメンテナーへのパスはGOVERNANCE.mdに記載 |

任意のリリースを独立して検証します。

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性を非公開で[GitHubセキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new)を通じて報告するか、[SECURITY.md](SECURITY.md)を参照してください。

---

## ドキュメント

- **[ライブデュアル360° 3DGSデモ](https://charter-worlds.github.io/charter-worlds/demo/)** · **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、スタジオとプレイモード、ローカルApache-2.0ルームベイク、マルチエンジンエクスポートガイド（Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3）、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼のマトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[サードパーティ通知](THIRD_PARTY_NOTICES.md)** · **[コントリビューティングガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE)を参照。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
