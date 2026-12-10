<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — bake Apache-2.0 rooms locally in under 60 s, stream-compact <code>.ply</code> scans up to 256 MiB (14x smaller <code>.spz</code> v3), extract capture-aware 10 cm collision, publish a <code>27 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export playable packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

手持ちの動画や写真から商用利用可能な Apache-2.0 の 3D Gaussian Splatting ルームをローカルでベイク（`facebook/map-anything-apache` + `Brush v0.3.0`）したり、最大 `256 MiB` の実世界の `.spz` / `.ply` スキャンを自動 `14x` SH0 `.spz` v3 ストリーミング圧縮付きでインポートできます。`$0.00` のローカルファースト WCAG 2.1 AA スタジオ（`127.0.0.1:4310`）で 60 FPS のままルームの水平調整・グレーディングを行い、COLMAP ポーズをインポートしてキャプチャ対応の 10 cm 歩行可能コリジョン（`WalkGrid` + バイナリ glTF 2.0 `room.collision.glb`）を生成し、不動点検査 **Town Audit** で検証される 3D ドアウェイポータルと調査可能ホットスポットで部屋同士を接続できます。モバイルタッチ対応のゼロ React `27.0 kB` スタンドアロン Web プレイヤーを公開したり、**Godot 4、Unity 6、Unreal Engine 5、glTF 2.0（`KHR_gaussian_splatting`）** 向けのトリガー配線済みプレイアブルパックをエクスポートできます。ブラウザ上で **[ライブ 3 ルーム対話型デモ](https://charter-worlds.github.io/charter-worlds/demo/)** を今すぐ体験できます。

---

## 主な機能

- **ローカル Apache-2.0 ルームベイク＆COLMAP ポーズヘルスゲート:** 商業利用可能なSH0のルームを、60秒以内に`facebook/map-anything-apache` + `Brush v0.3.0`を使用して再構築し、自動的な`OPPOSITE_VIEW_COLLAPSE`ゲート処理を行い、Studio HTTPサブプロセス表面をゼロにするために、CLI専用の`charter-worlds doctor --bake`、`charter-worlds inspect colmap <dir>`、および`charter-worlds bake <framesDir|clip.mp4> --room <id>`を実行します。
- **256 MiBストリーミング`.ply`コンパクト化＆キャプチャー対応`WalkGrid`:** プログレッシブスラブストリーミングにより、動的にストリップ`f_rest_*`を標準的なRUB`.spz`v3（`~14x`小さい）に変換します。COLMAP`images.{bin,txt}`または`capture.json`のポーズをインポートして、`captureEnvelope`の境界を導き出し、向きのある半球状のフラスタムファン`WalkGrid`衝突を、`0.55 m`のスポーンクリアランスディスク、Studioのソフトヨー角ロック、および決定的なバイナリglTF2.0`room.collision.glb`（`CW_Floor_Nav`、`CW_Wall_Collider`、`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、`CW_Hotspot_*`）と組み合わせます。
- **再生可能なマルチエンジンランタイムグルー（`Web · Godot 4 · Unity 6 · UE5 · glTF`）:** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>`を実行（またはStudioから直接エクスポート）して、SH0に準拠した正規化されたスプラット（`.spz`v3、COLMAP`.ply`、または承認された`KHR_gaussian_splatting``.splat.glb`）を生成し、共登録された`room.collision.glb`、`world.cw.json`を組み合わせ、コンパイル可能なランタイムトリガーグルーを、サードパーティプラグインのインポートなし（`CharterRoomController.gd`、`Scripts/CharterRoomTriggers.cs`、およびUE5`import_charter_world.py`のスポーン`PlayerStart` + タグ付けされた`TriggerBox`アクター）で作成します。
- **シェーダー深度フォグ、グレーディング、AABBクロップ＆スキャン正規化:** 非破壊的な`opengl-y-up`、`opencv-y-down`、および`z-up`の座標プリセット、Niantic SPZ`FLAG_ANTIALIASED`ミップスプラッティングアルファ補正、乗算アルファ対応の露出、RGB色調、指数関数的深度フォグ、ワールド空間AABBフロータークロップボックス、剛体ポータル/ホットスポット/`captureEnvelope`の共同変換、および`[Auto-Center & Floor]`。
- **没入感のある`27.0 kB`ゼロリアクトスタンドアロンWebプレイヤー（`init --demo`、`play`、`export player`）:** 任意の町をGitHub Pagesまたはitch.io`.zip`（書き込み専用PKZIP）にエクスポートし、`WalkGrid`の壁封じ込め、モバイル`44x44`pxタッチパッド、ルーム深度フォグ、XSS対応のLore Cards、`Clues X/Y`カウンター、フォグ・オブ・ウォーSVGタウンマップ（`M`）、オプトインFPSポインターロック（`L`）+レチクル`[E]`、`64k`/`262k`/`524k`の品質プリセット、許可リストに登録された`#room=<id>`のディープリンク、音響ルームの Foley、ゼロのWebストレージ、および2Dアンカーフォールバックを適用します。
- **3Dドアウェイ、ホットスポット、フィックスポイントタウン監査＆ポータブルバンドル:** ワイヤ検出フラグ（`setsFlag` / `requiresFlag` / `lockedMessage`）、**タウン監査**および`bundle inspect`を通じて、到達不能なルームまたはソフトロックを静的に検出します。バンドル、Webプレイヤー、およびエンジンパック全体で、`--commercial-only` / `--strip-nc` SPDXライセンスゲートを強制し、オープンソースの世界モデル（`Zing-0.5` / `Iris-5B`）と`@ai-rpg-engine/sidecar`プレイモードをストリーミングします。

---

## クイックスタート（`$0.00` ローカルStudio、生成、プレイヤー、およびエンジンエクスポート）

**Node.js `>= 22.0.0`**が必要です（Linux、macOS、およびWindowsでテスト済み）。

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Optional: check local Apache-2.0 baking toolchain and bake a room from video or photos
charter-worlds doctor --bake
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset fast-5k

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export playable co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
charter-worlds export engine ./my-world --target godot --out ./godot-pack --commercial-only
charter-worlds export engine ./my-world --target unity --zip ./unity-pack.zip --commercial-only
charter-worlds export engine ./my-world --target ue5 --out ./ue5-pack --commercial-only
charter-worlds export engine ./my-world --target gltf --out ./gltf-pack --commercial-only
```

### 完全なCLIサーフェス

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--dry-run] [--force-collapse] [--json]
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
node scripts/verify-reproducible-build.mjs
```

---

## オプションのオープンソースGPUワーカー（`ws://127.0.0.1:8090`）

ローカルRTX 5090 / CUDA GPUまたはColab SSHトンネル（`Python >= 3.11`）の場合：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Studio内の上部の**ワーカープローブ**（`GET /api/worker/probe`）を使用して、アクティブなGPU状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル、および信頼マトリックス

- **触れられたデータと触れられていないデータ:** ユーザーが作成したワールドJSON、JPEGアンカー、アップロードされた `.spz`（`96 MiB` 制限）、およびストリーミングされた `.ply` ルームスプラット（`256 MiB` プログレッシブスラブバイナリLE制限、`32 MiB` ASCII制限、`16 KiB` ヘッダーのスキャンバウンド、シングルフライトミューテックス、`30 s` ストリームタイムアウト）、COLMAPポーズファイル（`16 MiB` 制限）、`.cwbundle.tgz` アーカイブ（`256 MiB` gzip-bomb制限、通常ファイルのみのtarガード、SHA-256 検証）、静的なWebプレイヤーおよびマルチエンジンエクスポート（書き込み専用PKZIP、ゼロZIPパーサーサーフェス）、および `--data-dir` または明示的なエクスポートパス内のローカルの支出/セッション台帳を保存します。**ゼロのテレメトリ**を収集します。
- **ランタイムサンドボックス封じ込めとCLI専用のベーカー分離:** 厳密に `127.0.0.1` にバインドされ、`--allow-non-loopback` が提供された場合にのみ、それ以外の動作は行いません（`PERM_NON_LOOPBACK_HOST`、終了 `1`）。`src/server/bake-runner.ts` は、`src/server/cli.ts` によってのみインポートされます（`studio-server.ts` からのトランジティブなインポートはゼロ）、先頭の `-` フラグとシンボリックリンクを拒否し、`realpathSync` + 実行可能ファイル名許可リストを強制し、`shell: false` で実行し、`PYTHONNOUSERSITE=1` を設定し、子環境からすべての環境変数を削除します。Studioは、`resolveContainedPath()`（`path.relative` + `fs.realpathSync`）、ストリーミング中の `/export/engine.zip` での列挙型許可リストによる読み取り専用RAMストリーミングを強制し、許可リストに登録されたサイドカー環境 + `__proto__` ブロッキング + LSPフレーム制限、タイミングセーフな SHA-256 CSRF + 厳密なCSP（`z.config({ jitless: true })`）、およびZodで制限された `WalkGrid` RLEペイロードを使用します。 `play` サーバーは、起動時にプリロードされた許可リストと宣言されたプロジェクトアンカーからのみ `dist/player/` を提供します（`0` CodeQL アラート、`405` 変更時）。
- **ネットワークアウトバウンドと支出制限:** アウトバウンド呼び出しはデフォルトで無効になっています。オプトインの `genie-4` クラウドバーストには、`GEMINI_API_KEY` と永続的な `SpendGuard` 制限が必要です。

| 信頼と検証の制御 | v0.7.0 ステータス | 検証 |
|---|---|---|
| OpenSSF スコアカードとベストプラクティス | 8.2 / 10 · 191% | グレードBスコアカード（署名付きリリース9、ファジング、ピン留めされた依存関係、脆弱性、SAST、CIテスト、パッケージング10/10）。ベストプラクティス#17933は、100％合格、91％シルバーです。 |
| 静的分析（CodeQL） | 0件の未解決のアラート | サーバー、クライアント、プレイヤー、ストリーミングインジェスト、COLMAPゲート、CLIベーカー、およびエンジンエクスポートのすべてで、未解決のアラートはゼロ件です。 |
| 自動化されたユニット、数学、および統合テスト | 合格（195/195） | 37個のVitestスイートは、ストリーミング.plyインジェスト、captureEnvelope、COLMAP健全性、CLIベーカー分離、WalkGrid、glTF 2.0ライター、4つのエンジンターゲット+ランタイムグルー、およびサンドボックス制御をカバーしています。 |
| プロパティベースのファジング | 合格（9スイート） | 直接的な高速チェックスイートは、WalkGrid RLE、コーデック、変換、到達可能性、tar、zip、パス、およびサイドカーRPCをカバーしています。 |
| V8 コードカバレッジゲート | >= 90% / 80% | 共有コード、サーバーコード、アダプターコードに対する厳格なCIゲート（ステートメントの92.6%、ブランチの81.5%） |
| 実際のブラウザでのCSPおよびWCAG 2.1 AA準拠 | 違反件数：0件（監査回数：23回） | ヘッドレスChromiumとaxe-coreを、Studio、COLMAP Pose Import、WalkGrid、Atmosphere、Engine Exportモーダル、サブパスPlayer、およびライブ3ルームデモで使用 |
| 再現可能なビルドの一貫性 | REPRODUCIBLE_BUILD_OK | クライアント、プレイヤー、サーバー、npmパッケージ出力に対するクロスプラットフォームビルド検証 |
| 依存関係、SAST、およびアテステーション | CVEの件数：0件 + 不変性 | ルートおよびサイトのnpm監査で問題なし、ESLint + SPDXヘッダー、Node 24 OIDC、CycloneDX SBOM、Sigstore、およびGitHub 不変リリース |
| 複数組織のOpenSSF Goldアイテム | オープンマイルストーン | 単一のメンテナー組織（バスファクター1）。複数のメンテナーがいる場合のパスは、GOVERNANCE.mdに記載 |

リリースを個別に検証します。

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性を非公開で報告するには、[GitHub セキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を使用するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[ライブインタラクティブ3DGSデモ](https://charter-worlds.github.io/charter-worlds/demo/)** · **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、StudioとPlayモード、ローカルApache-2.0ルームベイク、マルチエンジンエクスポートガイド（Godot 4 · Unity 6 · UE5 · glTF）、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼のマトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[コントリビューティングガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
