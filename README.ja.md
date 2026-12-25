<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable 3DGS &amp; Living Worlds studio — bake commercial-safe Apache-2.0 rooms locally or on Colab, populate scenes with floor-snapped 3D standees, multi-state props, tactical combat, peaceful parley, 5-slot equipment, NPC memory, quests, 4-tier sandboxed saves &amp; <code>-18 LUFS</code> offline-baked voices, publish a HiDPI <code>26.39 KiB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Play The Chapel Threshold Living Demo →</a>), and export frozen <code>cw_schema_version: "1.0"</code> packs for Godot 4, Unity 6, Unreal Engine 5, and glTF / Blender 5.3.</strong>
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

手持ちの動画や写真から商用利用可能な Apache-2.0 の 3D Gaussian Splatting ルームをローカル環境（`facebook/map-anything-apache` + オプションの BSD-3 `pycolmap` グローバルバンドル調整 + `Brush v0.3.0`、単一ルームまたは `--batch`）や Google Colab（`bake --colab`）でベイクしたり、最大 `256 MiB` の実世界の `.spz` / `.ply` スキャンを自動 `14x` SH0 `.spz` v3 ストリーミング圧縮でインポートしたりできます。`$0.00` のローカルファースト WCAG 2.1 AA スタジオ（`127.0.0.1:4310`、`Ctrl+K` クイックジャンプ、`25` 段階の元に戻す/やり直し、ライブ 8 方向ターンテーブルプレビュー搭載）で 60 FPS でルームの水平調整や色調補正を行い、床スナップ 3D キャラクタースタンディや多状態 `prop-strip` プロップ（`<= 128 KiB` ストレート RGBA 境界拡張 WebP）の作成または CLI インポート（`import-sprite`）、ターン制エンカウント、平和的交渉、5 スロット装備ロードアウト、NPC の態度/記憶、アイテム、商人の物々交換、複数段階クエスト、および 5 パス到達可能性監査（`charter-worlds audit`）付きの `-18 LUFS` オフラインベイク Kokoro ボイスステム（`bake-voices`）をオーサリングできます。さらに、軽量なゼロ React HiDPI `26.39 KiB` スタンドアロン Web プレイヤー（4 層サンドボックスセーブ、訪問済みルームへのタウンマップ高速移動、標準ゲームパッド操作、`?` ヘルプオーバーレイ、WebAudio 環境音ダッキング & RPG スティンガー、WCAG 2.1 AA キャプション、および厳格に遅延ロードされる `5.49 KiB` スタンディ + `123.20 KiB` ブラウザ純粋 RPG チャンク搭載）を公開したり、**Godot 4、Unity 6、Unreal Engine 5、および glTF 2.0（`KHR_gaussian_splatting`、ネイティブ Blender 5.3.0 で検証済み）** 向けの追加的フリーズ済み `cw_schema_version: "1.0"` トリガー配線済みパックをエクスポートしたりできます。

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*ライブのデュアル 360° Apache-2.0/MIT 形式の **[The Chapel Threshold Living Showcase](https://charter-worlds.github.io/charter-worlds/demo/)** を WebGL2（`huggingface.co/datasets/charter-worlds/demo-showcase` @ 不変の SHA `f2b1fdbc`）で再生したり、オフラインの Living RPG Showcase を `npx charter-worlds init ./my-world --demo --living` で作成したり、厳選されたマルチジャンルのスタータータウンを `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town` で作成したり、純粋なゼロ RPG ウォークスルーを `npx charter-worlds init ./my-world --demo` で作成したりできます。*

**リリースチャンネル:** npm 上の安定版 `@latest` は `0.12.0`（`npx charter-worlds`）です。**`v1.0.0-rc.2`** リリース候補（`v1.0.0` の正式リリースに向けて自動的な安定化テストを実施中）は、**`npx charter-worlds@next`** から入手できます。

---

## 主な機能

- **生きている世界（`v1.0.0-rc.2` / `v0.12.0`）—遭遇、ターン制バトル、NPCの認知、5つの装備スロット、および『礼拝堂の入り口』の紹介：** ターン制バトル、`pacify-hostile`平和的な交渉、派閥に配慮したNPCの認知、および限定された範囲での記憶（`attitudeDelta`、`minAttitude`）、5つの装備スロット（`effectiveStat()`スキルチェックボーナス）、敗北時の巻き戻し、消耗品、商人`barter-swap`、多段階クエスト、1/4/8方向の回転可能なスタンド、1〜8フレームの`prop-strip`3Dオブジェクト（`import-sprite`）、および`-18 LUFS`オフラインでレンダリングされたKokoroボイス（オプションのピア`@mcptoolshop/voice-soundboard-core`経由で`bake-voices`）。ブラウザで動作する純粋な`CharterRpgSession`（`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`）は、WCAG 2.1 AAに準拠した遭遇HUD + バトルログを備え、遅延ロード（`123.20 KiB` gz9、純粋なウォークスルーでは`0 B`）で動作し、`Bag (I)`の装備、`Quests (J)`、`Prop Choice`、`Dialogue`、`Saves`、ディスポジション・ピル、WebAudioの特殊効果/回避、および4段階のサンドボックス化されたセーブ（`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.`コード、ウォークスルー/`ephemeral`の世界ではストレージへのアクセスなし）。
- **ローカルおよびColab環境でのApache-2.0ライセンスのルームおよびタウンのレンダリング（`--max-splats`、`pycolmap` BA、`--batch`および`--colab`）：** CLIのみで動作する`charter-worlds doctor --bake [--colab]`、`charter-worlds inspect colmap <dir>`、および`charter-worlds bake`（単一のルームまたは`--batch <room=dir>`）をローカルまたは`@mcptoolshop/colab-compute`（`T4` / `2x T4`シャーディング）経由で実行し、`facebook/map-anything-apache`、オプションのBSD-3 `pycolmap`グローバルバンドル調整（`1.74–2.56 cm` 360° ATE）、`OPPOSITE_VIEW_COLLAPSE`ゲーティング、および3段階のスプラットキャッピング（`Brush v0.3.0`）を使用。
- **256 MiBストリーミング `.ply`圧縮およびキャプチャ対応 `WalkGrid`：** プログレッシブスラブストリーミングインジェストは、動的に`f_rest_*`を処理し、標準的なRUB `.spz` v3（`~14x`より小さい）に変換します。COLMAP `images.{bin,txt}`または`capture.json`のポーズをインポートして`captureEnvelope`の境界を導き出し、指向性のある半球状のフラストゥムファン`WalkGrid`衝突を、`0.55 m`のスポーンクリアランスディスクと組み合わせて使用し、スタジオのソフトなヨー角ロック、およびフリーズされた`cw_schema_version: "1.0"`バイナリglTF 2.0 `room.collision.glb`（`CW_Floor_Nav`、`CW_Wall_Collider`、`CW_Spawn`、`CW_Entry_*`、`CW_Portal_*`、`CW_Hotspot_*`、`CW_Occupant_*`）を適用します。
- **HiDPI `26.39 KiB`スタンドアロンWebプレイヤーおよびライブデュアル360°の生きている世界の紹介：** `ResizeObserver`によって駆動されるHiDPI WebGL2プレイヤー（`27,026 B` gz9 `<= 27.5 KiB`コア；遅延ロードのチャンク：`foley-synth`、`town-map`、`player-help`、`gamepad-input`、`standee-pass`、および`rpg-engine`；`preserveDrawingBuffer: false`）を、GitHub Pagesまたはitch.ioの`.zip`（書き込み専用のPKZIP）にエクスポートし、`WalkGrid`の壁と固体NPC/オブジェクトの封じ込め、不透明なサンドボックス化されたiframe互換性、モバイルの`44x44`pxタッチパッド、標準ゲームパッドのサポート、`?`コントロールヘルプオーバーレイ、ルームの奥行きフォグ、XSSセーフなLore & RPGドロワー、`Clues X/Y`カウンター、訪問済みのルームへの高速移動機能を備えたフォグ・オブ・ウォーSVGタウンマップ（`M`）、オプションのFPSポインターロック（`L`）、品質プリセット、許可リストに登録された`#room=<id>`ディープリンク、アコースティックルームの Foley効果とWebAudioのボイスダッキングおよびRPGの特殊効果、ウォークスルー/`ephemeral`の世界でのWebストレージへのアクセスなし、および2Dアンカーフォールバックを使用します。
- **フリーズされた`cw_schema_version: "1.0"`マルチエンジンパック（`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`）：** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>`を実行して、SH0に正直な正規化されたスプラット（`.spz` v3、COLMAP `.ply`、または承認された`KHR_gaussian_splatting` `.splat.glb`）をネイティブに**Blender 5.3.0**で検証し、共同登録された`room.collision.glb`（`CW_Occupant_*`、追加の戦闘/派閥要素、多状態の`CW_Hotspot_*` `propMachine`および`prop-strip`、`cw_schema_version: "1.0"`）、`world.cw.json`（追加の`propStates[]`、`questsSummary[]`、`equipmentSummary`、`voiceStems[]`）、宣言された`sprites/*`および`voices/*`、オプションの`rpg/content-pack.json`、およびプラグインに依存しないランタイムトリガー（`CharterRoomController.gd`、`Scripts/CharterRoomTriggers.cs`、およびUE5 `import_charter_world.py`）を生成します。
- **5段階の多項式タウン監査（`charter-worlds audit`）、SPDXゲートおよび検証可能なサプライチェーン：** スタジオ、`charter-worlds audit`、および`bundle inspect`で、ルーム/フラグ/アイテムラティス/クエスト/Tarjan-SCC-オブジェクト/RNG/戦闘/WalkGrid-NPCの到達可能性を静的に検証し、バンドル、Webプレイヤー、スプライト、ボイス、およびエンジンパック全体で、`--commercial-only` / `--strip-nc` SPDXライセンスゲートを適用し、`13`によって厳密に許可されたランタイム依存関係（`0` React、オプションの`@google/genai`および`@mcptoolshop/voice-soundboard-core`ピア）によってサポートされ、オフラインのロックファイルで固定された`45`コンポーネントCycloneDX SBOM（`scripts/generate-prod-sbom.mjs`）、[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)、`@dogfood-lab/atlas@1.29.0`境界チェック、およびSHAで固定された`dependency-review.yml`を使用します。

---

## クイックスタート（`$0.00` ローカルスタジオ、ビルド、プレイヤー、およびエンジンエクスポート）

**Node.js `>= 22.0.0`** が必要です（Linux、macOS、および Windows でテスト済み）。

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds@next init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds@next init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds@next audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds@next play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds@next --data-dir ./my-world

# Optional: import 1/4/8-direction turnaround standees or prop-strip sheets from CLI
charter-worlds import-sprite ./my-world --room chapel-nave --occupant oathbound-sentinel --frames-dir ./sentinel-8dir --license MIT

# Optional: check local Apache-2.0 baking toolchain (or Google Colab T4 / 2x T4 sharded baking)
charter-worlds doctor --bake
charter-worlds doctor --bake --colab --json
charter-worlds inspect colmap ./my-scan/sparse/0 --json
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000
charter-worlds bake --batch cloister-courtyard=./courtyard-frames --batch chapel-nave=./nave-frames --data-dir ./my-world --colab --colab-gpu T4 --colab-cap 5.0 --dry-run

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
  charter-worlds init <dir> [--demo] [--living] [--town] [--genre <gothic|frontier|scifi|noir>] [--name <title>] [--force] [--pretty] [--json]
  charter-worlds audit <project-id | init-dir> [--data-dir <dir>] [--commercial-only] [--strict] [--json]
  charter-worlds import-sprite <project-id | init-dir> [--data-dir <dir>] (--room <id> (--occupant <id> | --hotspot <id> [--state <id>]) (--sheet <file> | --frames-dir <dir>) | --manifest <batch.json>) [--kind <kind>] [--frame-count <1..8>] [--license <SPDX>] [--attribution <text>] [--generator <id>] [--dry-run] [--json]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>] [--log-level <level>] [--debug]
  charter-worlds inspect colmap <dir> [--json]
  charter-worlds doctor --bake [--colab] [--colab-gpu <T4|auto|L4,T4>] [--colab-shape <standard|high-mem>] [--json]
  charter-worlds bake <framesDir|video> --room <id> [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake --batch <room=dir> [--batch <room=dir>...] [--project <id>] [--data-dir <dir>] [--preset fast-5k|balanced-10k] [--max-splats <n>] [--colab] [--colab-gpu <chain>] [--colab-cap <cu>] [--colab-workers <n>] [--dry-run] [--force-collapse] [--json]
  charter-worlds bake-voices <project-id | init-dir> [--data-dir <dir>] [--backend python|http|synthetic] [--url <http://127.0.0.1:...>] [--voice <id>] [--speed <0.5..2.0>] [--voice-license <SPDX>] [--format auto|mp3|wav] [--force] [--dry-run] [--json]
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
  --json                   Emit machine-readable JSON output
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

ローカルの RTX 5090 / CUDA GPU または Colab SSH トンネル（`Python >= 3.11`）の場合：

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

スタジオの上部にある **Worker Probe**（`GET /api/worker/probe`）を使用して、アクティブな GPU 状態を妨げることなく、`worker.hello` の機能を検査します。

---

## セキュリティ、脅威モデル、および信頼マトリックス

- **データが参照されたか、参照されなかったか:** ユーザーが作成したワールドの JSON、JPEG アンカー、アップロードされた `.spz` (`96 MiB` キャップ)、ストリーミングされた `.ply` ルームスプラット (`256 MiB` プログレッシブスラブバイナリ LE キャップ、`32 MiB` ASCII キャップ、`16 KiB` ヘッダー スキャン境界、シングルフライトミューテックス、`30 s` ストリームタイムアウト)、COLMAP ポーズファイル (`16 MiB` キャップ)、`.cwbundle.tgz` アーカイブ (`256 MiB` gzip-bomb キャップ、通常ファイルのみの tar ガード、SHA-256 検証)、静的な Web Player、およびマルチエンジンエクスポート (書き込み専用 PKZIP、ゼロ ZIP パーサーサーフェス)、および `--data-dir` または明示的なエクスポートパス内に厳密に配置されたローカルの消費/セッション台帳。**ゼロのテレメトリー**を収集します。
- **ランタイムサンドボックスによる隔離と CLI のみを使用するベーカーの分離:** 厳密に `127.0.0.1` にバインドされ、`--allow-non-loopback` が指定された場合にのみ例外 (`PERM_NON_LOOPBACK_HOST`、終了 `1`)。`bake-runner.ts`、`colab-bake.ts`、`sprite-importer.ts`、および `voice-baker.ts` は、排他的に `src/server/cli.ts` によってインポートされます (`studio-server.ts` からのトランジティブなインポートはゼロ)。先頭の `-` フラグとシンボリックリンクを拒否し、`realpathSync` + 実行可能ファイル名の許可リストを適用し、`shell: false` で実行し、`PYTHONNOUSERSITE=1` を設定し、子環境からすべての環境変数を削除します。Studio は `resolveContainedPath()` (`path.relative` + `fs.realpathSync`) を適用し、`/export/engine.zip` で列挙型許可リストによる読み取り専用 RAM ストリーミング、秘密情報を含まない `GET /api/health`、許可リストによるサイドカー環境 + `__proto__` ブロッキング + LSP フレームキャップ、タイミングセーフな SHA-256 CSRF + 厳密な CSP (`z.config({ jitless: true })`)、および Zod で制限された `WalkGrid` RLE ペイロードを使用します。`play` サーバーは、起動時にプリロードされた許可リストと宣言されたプロジェクトアンカーからのみ `dist/player/` を提供します (`0` CodeQL アラート、`405` 変更時)。
- **ネットワークからのデータ送信、サプライチェーンの衛生管理、および消費制限:** アウトバウンド呼び出しはデフォルトで無効になっています。オプトインによる `genie-4` クラウドバーストには、`GEMINI_API_KEY`、オプションの `@google/genai` ピア、および永続的な `SpendGuard` 制限が必要です。認証情報のローテーション (`OSPS-BR-07.02`) と SCA/ライセンス管理 (`OSPS-VM-05`) は、[SECURITY.md](SECURITY.md) および [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) に記載されています。

| 信頼と検証の制御 | v1.0.0-rc.2 の状態 | 検証 |
|---|---|---|
| OpenSSF のベストプラクティスと OSPS ベースライン | #17933: 100% 達成 · シルバー 98% | OSPS ベースライン L1 100% および L2 100%。スコアカードは、ピン留めされた依存関係、ファジング、脆弱性、SAST、CI テスト、パッケージング、および連続的な不変リリースを対象としています。 |
| 静的分析と境界マップ | 0 CodeQL アラート · 13 個の Atlas パーツ | サーバー、クライアント、プレイヤー、コーデック、RPG ランタイム、ベーカー、およびエクスポートにわたって、オープンされた CodeQL アラートはゼロ。@dogfood-lab/atlas 1.29.0 チェック (未割り当て 0)。 |
| 自動化されたユニット、数学、およびランタイムテスト | 合格 (429/429 + 26 py) | 65 個の Vitest スイート (jsdom はゼロ) + 26 個の Python CPU ベンチテスト。対象は、Living Showcase ルート、戦闘/認知/装備/メモリ、v0.9.0–v0.12.0 互換性フィクスチャ、監査/インポートスプライト CLI、固定スキーマ 1.0 エクスポート、およびサンドボックス制御です。 |
| プロパティベースのファジングと負荷テスト | 合格 (13 スイート + 7 日間の負荷テスト) | 直接的な高速チェックスイート + 毎日の soak.yml (1,000 ペイロードの敵対的パーサー DoS および 500 セッションのメモリリーク負荷テスト < 32 MiB)。対象は、Living Worlds、コーデック、WalkGrid RLE、到達可能性、tar、zip、パス、およびサイドカー RPC です。 |
| 統合された V8 コードカバレッジゲート | >= 90% / 80% | 厳格な CI ゲート (ステートメント 91.41%、ブランチ 80.82%、関数 92.96%、行 92.68%)。対象は、共有、サーバー、アダプター、およびブラウザ/プレイヤーランタイムモジュールです。 |
| 3 つのブラウザでの WebGL2 と WCAG 2.1 AA CI | 0 件の違反 (80 件の監査) | Playwright WebGL2 + axe-core。対象は、Chromium および Firefox (ubuntu-24.04) と WebKit (macos-15)。4 つのランタイム stateHash + 不透明なサンドボックス化された iframe CW1。リロード。26.39 KiB コアプレイヤー gz9。ネイティブ Blender 5.3.0 インポートの検証済み。 |
| 許容的なランタイムとオフライン CycloneDX SBOM | 13 個の許容的な依存関係 · 45 個の SBOM ノード | 純粋な MIT/Apache-2.0 ランタイム (React 0、@google/genai 0、voice-soundboard-core 0)。ロックファイルにピン留めされた scripts/generate-prod-sbom.mjs、THIRD_PARTY_NOTICES.md、SHA にピン留めされた dependency-review.yml。 |
| 再現可能なビルドとアテステーション | REPRODUCIBLE_BUILD_OK | クライアント、プレイヤー、サーバー、および npm パックにわたるクロスプラットフォームのビルドのパリティ。Node 24 OIDC、Sigstore プロビナンス、SHA256SUMS、および GitHub 不変リリース。 |
| 複数の組織による OpenSSF ゴールドアイテム | オープンマイルストーン | 単一のメンテナー組織 (バスファクター 1)。複数のメンテナーのパスは、GOVERNANCE.md に記載されています。 |

リリースを独立して検証します。

```bash
npm audit signatures
gh attestation verify charter-worlds-1.0.0-rc.2.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

脆弱性を [GitHub セキュリティアドバイザリー](https://github.com/charter-worlds/charter-worlds/security/advisories/new) を通じて非公開で報告するか、[SECURITY.md](SECURITY.md) を参照してください。

---

## ドキュメント

- **[ライブデュアル 360° 3DGS デモ](https://charter-worlds.github.io/charter-worlds/demo/)** · **[ランディングページ](https://charter-worlds.github.io/charter-worlds/)**
- **[Starlight Handbook](https://charter-worlds.github.io/charter-worlds/handbook/)** — 概要、Studio & Play モード、ローカル Apache-2.0 ルームベイク、マルチエンジンエクスポートガイド (Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3)、CLI/プロトコルリファレンス、アーキテクチャ、およびセキュリティと信頼のマトリックス
- **[ガバナンス](GOVERNANCE.md)** · **[ロードマップ](ROADMAP.md)** · **[サードパーティの通知](THIRD_PARTY_NOTICES.md)** · **[コントリビューティングガイド](CONTRIBUTING.md)** · **[行動規範](CODE_OF_CONDUCT.md)** · **[変更履歴](CHANGELOG.md)**

---

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
