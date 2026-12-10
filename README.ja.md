<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; neural room studio — normalize any <code>.spz</code>/<code>.ply</code> scan, extract walkable geometry &amp; shader mood, publish a <code>26.0 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and export co-registered 1-click packs for Godot 4, Unity 6, Unreal Engine 5, and glTF.</strong>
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

任意の現実世界の 3D ガウススプラッティングスキャン（`.spz` / `.ply`）をインポートし、60 FPS で `$0.00` ローカル優先 WCAG 2.1 AA スタジオ（`127.0.0.1:4310`）で非破壊的にレベルとグレードを調整し、天井の影響を受けない 10 cm の歩行可能なコリジョン（`WalkGrid` + バイナリ glTF 2.0 `room.collision.glb`）を抽出し、3D のドアウェイポータルで部屋を接続し、フィックスポイント **タウン監査** によってチェックされた検査可能なホットスポットを配置し、ゼロ React `26.0 kB` のスタンドアロン Web プレイヤーを公開するか、ワンクリックで共同登録されたパックを **Godot 4、Unity 6、Unreal Engine 5、および glTF 2.0（`KHR_gaussian_splatting`）** 用にエクスポートします。**[ライブ 3 ルームインタラクティブデモ](https://charter-worlds.github.io/charter-worlds/demo/)** をブラウザで直接試してください。

---

## 主な機能

- **歩行可能なジオメトリ（`WalkGrid` + `room.collision.glb`）：** Studio 2Dのブロッカー/ブリッジのオーバーライドを使用して、任意の3DGSクラウドから、天井の影響を受けない10cmの2.5D歩行可能な高さマップを抽出。Web Playerで、滑らかなスライディングカプセル型の壁との衝突判定とステップでの移動を実現。決定的なバイナリ形式のglTF 2.0 `room.collision.glb`メッシュ（`CW_Floor_Nav`、内向きの`CW_Wall_Collider`、および埋め込まれた`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、および`CW_Hotspot_*`の空間マーカー）を使用。
- **ワンクリック・マルチエンジン・エクスポート（`Web · Godot 4 · Unity 6 · UE5 · glTF`）：** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>`を実行（またはStudioから直接エクスポート）して、SH0に準拠した正規化されたスプラット（`.spz` v3 RUBメートル、標準的なCOLMAP `.ply` RDFメートル、または承認済みのKhronos `KHR_gaussian_splatting` `.splat.glb`、および`COLOR_0`のフォールバック）を、共同登録された`room.collision.glb`、`world.cw.json`（`bakedCentroidRub`、音響、雰囲気、スポーン、ポータル、ホットスポット）とともに焼き付け。コンパイルしても安全なエンジン用スクリプトを、サードパーティのプラグインへの依存なしで作成。簡潔な`IMPORT.md`のガイドを提供。
- **シェーダーによる深度フォグ、グレーディング、AABBクロップ＆スキャン正規化：** 非破壊的な`opengl-y-up`、`opencv-y-down`、および`z-up`の座標プリセット、Niantic SPZ `FLAG_ANTIALIASED`ミップスプラッティングアルファ補正、乗算アルファに対応した露出、RGBティント、指数関数的な深度フォグ、ワールド空間のAABBフロータークロップボックス、剛体ポータル/ホットスポットの共同変換、および`[Auto-Center & Floor]`。
- **没入感のある`26.0 kB`、反応なしのスタンドアロンWeb Player（`init --demo`、`play`、`export player`）：** 任意の町をGitHub Pagesまたはitch.io `.zip`（書き込み専用のPKZIP）にエクスポート。WalkGridの壁による囲い込み、控えめな部屋の深度フォグ、XSSに対応したLore Cards、`Clues X/Y`カウンター、フォグ・オブ・ウォーSVGタウンマップ（`M`）、オプションのFPSポインターロック（`L`）+レチクル`[E]`、`64k`/`262k`/`524k`の品質プリセット、許可リストに登録された`#room=<id>`のディープリンク、音響的な部屋の Foley、Webストレージなし、および2Dアンカーのフォールバック。
- **3Dのドアウェイ、ホットスポット、固定点タウン監査＆ポータブルバンドル：** ワイヤー検出フラグ（`setsFlag` / `requiresFlag` / `lockedMessage`）、**タウン監査**および`bundle inspect`を通じて、到達不能な部屋やソフトロックを静的に検出。バンドル、Web Player、およびエンジンパック全体で、`--commercial-only` / `--strip-nc` SPDXライセンスゲートを強制。オープンソースの世界モデル（`Zing-0.5` / `Iris-5B`）と`@ai-rpg-engine/sidecar`プレイモードをストリーミング。

---

## クイックスタート（`$0.00` ローカルスタジオ、プレイヤー、およびマルチエンジンエクスポート）

**Node.js `>= 22.0.0`** が必要です（Linux、macOS、および Windows でテスト済み）。

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, with WalkGrid & room fog)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only

# Export 1-click co-registered game engine packs (Godot 4, Unity 6, UE5, or glTF)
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

## オプションのオープンソース GPU ワーカー（`ws://127.0.0.1:8090`）

ローカル RTX 5090 / CUDA GPU または Colab SSH トンネル（`Python >= 3.11`）の場合：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

Studio 内の最上部の **ワーカープローブ**（`GET /api/worker/probe`）を使用して、アクティブな GPU 状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル、および信頼マトリックス

- **触れられたデータと触れられていないデータ：** ユーザーが作成したワールド JSON、JPEG アンカー、アップロードされた `.spz`/`.ply` 部屋のスプラット（`96 MiB` / `10M` ガウスキャップ）、`.cwbundle.tgz` アーカイブ（`256 MiB` gzip-bomb キャップ、通常ファイルのみの tar ガード、SHA-256 検証）、静的な Web プレイヤー、およびマルチエンジンエクスポート（書き込み専用 PKZIP、ゼロ ZIP パーサー表面）、および `--data-dir` または明示的なエクスポートパス内のローカルの支出/セッション台帳を保存します。**ゼロのテレメトリ**を収集します。
- **ランタイムサンドボックス封じ込め：** 厳密に `127.0.0.1` にバインドされ、`--allow-non-loopback` が提供された場合にのみ `PERM_NON_LOOPBACK_HOST`、終了 `1` となります。Studio は `resolveContainedPath()`（`path.relative` + `fs.realpathSync`）、列挙型許可リストの読み取り専用 RAM ストリーミングを `/export/engine.zip` で強制し、許可リストに登録されたサブプロセス環境 + `__proto__` ブロッキング + LSP フレームキャップ、タイミングに安全な SHA-256 CSRF + 厳密な CSP（`z.config({ jitless: true })`）、および Zod で制限された `WalkGrid` RLE ペイロードを提供します。 `play` サーバーは、起動時にプリロードされた許可リストと宣言されたプロジェクトアンカーからのみ `dist/player/` を提供します（`0` CodeQL アラート、`405` 変更時）。
- **ネットワークアウトバウンドと支出制限：** アウトバウンド呼び出しはデフォルトで無効になっています。オプションの `genie-4` クラウドバーストには、`GEMINI_API_KEY` と永続的な `SpendGuard` 制限が必要です。

| 信頼と検証の制御 | v0.6.0 ステータス | 検証 |
|---|---|---|
| OpenSSF スコアカードとベストプラクティス | 8.2 / 10 · 191% | グレード B スコアカード（署名付きリリース 9、ファジング、ピン留めされた依存関係、脆弱性、SAST、CI テスト、パッケージング 10/10）。ベストプラクティス #17933 は 100% 成功、91% シルバー。 |
| 静的分析（CodeQL） | 0 件の未解決のアラート | サーバー、クライアント、プレイヤー、ベーカー、およびエンジンエクスポート全体で、ゼロ件の未解決のアラート |
| 自動化されたユニット、数学、および統合テスト | 成功（169/169） | 33 個の Vitest スイートは、WalkGrid 抽出、glTF 2.0 ライター、共分散不変性、4 つのエンジンターゲット、およびサンドボックス制御をカバーします。 |
| プロパティベースのファジング | 成功（8 スイート） | 直接的な高速チェックスイートは、WalkGrid RLE、コーデック、変換、到達可能性、tar、zip、パス、およびサイドカー RPC をカバーします。 |
| V8 コードカバレッジゲート | >= 90% / 80% | ハード CI ゲート（94.4% ステートメント、83.7% ブランチ）は、共有、サーバー、およびアダプターコード全体に適用されます。 |
| 実際のブラウザ CSP と WCAG 2.1 AA | 0 件の違反（21 件の監査） | ヘッドレス Chromium と axe-core は、Studio、WalkGrid、Atmosphere、エンジンエクスポートモーダル、サブパスプレイヤー、およびライブ 3 ルームデモ全体で実行されます。 |
| 再現可能なビルドのパリティ | REPRODUCIBLE_BUILD_OK | クライアント、プレイヤー、サーバー、および npm パック出力全体でのクロスプラットフォームビルド検証 |
| 依存関係、SAST、およびアテステーション | 0 件の CVE + 不変 | ルートおよびサイト npm 監査はクリーン、ESLint + SPDX ヘッダー、Node 24 OIDC、CycloneDX SBOM、Sigstore、および GitHub 不変リリース |
| マルチ組織 OpenSSF ゴールドアイテム | オープンマイルストーン | 単一のメンテナーによる組織（バスファクター1）。複数のメンテナーによる運用方法は、GOVERNANCE.md に記載されています。 |

すべてのリリースを独立して検証してください。

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性については、[GitHub Security Advisories](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を通じて非公開で報告するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[インタラクティブな3DGSデモ](https://charter-worlds.github.io/charter-worlds/demo/)** · **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、スタジオとプレイモード、マルチエンジンエクスポートガイド（Godot 4 · Unity 6 · UE5 · glTF）、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼のマトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[コントリビューティングガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
