<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>चलने योग्य 3DGS और जीवंत दुनिया स्टूडियो — स्थानीय रूप से या Colab पर व्यावसायिक रूप से सुरक्षित Apache-2.0 कमरे बनाएं, फ़र्श से जुड़े 3D स्टैंडी, बहु-अवस्था प्रॉप्स, सामरिक मुकाबला, शांतिपूर्ण बातचीत, 5-स्लॉट उपकरण, NPC स्मृति, खोज, 4-स्तरीय सैंडबॉक्स्ड सेव और <code>-18 LUFS</code> ऑफ़लाइन-बेक्ड आवाज़ों से दृश्य सजाएं, एक HiDPI <code>26.39 KiB</code> स्टैंडअलोन वेब प्लेयर प्रकाशित करें (<a href="https://charter-worlds.github.io/charter-worlds/demo/">The Chapel Threshold जीवंत डेमो खेलें →</a>), और Godot 4, Unity 6, Unreal Engine 5 तथा glTF / Blender 5.3 के लिए जमे हुए <code>cw_schema_version: "1.0"</code> पैक निर्यात करें।</strong>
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

स्थानीय रूप से हाथ में रखे वीडियो या तस्वीरों से व्यावसायिक रूप से सुरक्षित Apache-2.0 3D गॉसियन स्प्लेटिंग कमरों को बनाएं (`facebook/map-anything-apache` + वैकल्पिक BSD-3 `pycolmap` वैश्विक बंडल समायोजन + `Brush v0.3.0`, एकल-कमरा या `--batch`) या Google Colab (`bake --colab`) पर, या किसी भी वास्तविक दुनिया के `.spz` / `.ply` स्कैन को `256 MiB` तक स्वचालित `14x` SH0 `.spz` v3 स्ट्रीमिंग संपीड़न के साथ आयात करें। 60 FPS पर `$0.00` स्थानीय-प्रथम WCAG 2.1 AA स्टूडियो (`127.0.0.1:4310` जिसमें `Ctrl+K` त्वरित-जंप, `25`-चरण पूर्ववत/फिर से करें, और लाइव 8-दिशात्मक टर्नटेबल पूर्वावलोकन हों) में कमरों को समतल और वर्गीकृत करें, या CLI-आयात (`import-sprite`) फर्श-संरेखित 3D चरित्र स्टैंडी और बहु-अवस्था `prop-strip` प्रॉप्स (`<= 128 KiB` सीधे-RGBA बॉर्डर-विस्तारित WebP), टर्न-आधारित मुठभेड़, शांतिपूर्ण बातचीत, 5-स्लॉट उपकरण लोडआउट, NPC स्वभाव/स्मृति, आइटम, व्यापारी सौदेबाजी, बहु-चरणीय खोज, और `-18 LUFS` ऑफ़लाइन-बेक्ड कोकोरो वॉयस स्टेम (`bake-voices`) 5-पास पहुंच क्षमता ऑडिट (`charter-worlds audit`) के साथ बनाएं, एक सरल शून्य-रिएक्ट HiDPI `26.39 KiB` स्टैंडअलोन वेब प्लेयर (4-स्तरीय सैंडबॉक्स्ड सेव, देखी गई-कमरा टाउन मैप फास्ट-ट्रैवल, स्टैंडर्ड गेमपैड नियंत्रण, `?` हेल्प ओवरले, WebAudio परिवेशीय डकिंग और RPG स्टिंगर्स, WCAG 2.1 AA कैप्शन, और सख्ती से आलसी `5.49 KiB` स्टैंडी + `123.20 KiB` ब्राउज़र-शुद्ध RPG चंक्स) प्रकाशित करें, या **Godot 4, Unity 6, Unreal Engine 5, और glTF 2.0 (`KHR_gaussian_splatting`, मूल ब्लेंडर 5.3.0 में सत्यापित)** के लिए योज्य जमे हुए `cw_schema_version: "1.0"` ट्रिगर-वायर्ड पैक निर्यात करें।

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](https://raw.githubusercontent.com/charter-worlds/charter-worlds/main/site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*लाइव डुअल-360° Apache-2.0/MIT **[द चैपल थ्रेसहोल्ड लिविंग शोकेस](https://charter-worlds.github.io/charter-worlds/demo/)** को WebGL2 में (`huggingface.co/datasets/charter-worlds/demo-showcase` @ अपरिवर्तनीय SHA `f2b1fdbc`) चलाएं, ऑफ़लाइन लिविंग RPG शोकेस को `npx charter-worlds init ./my-world --demo --living` के साथ बनाएं, `npx charter-worlds init ./my-town --genre <gothic|frontier|scifi|noir> --town` के साथ एक क्यूरेटेड मल्टी-शैली स्टार्टर टाउन बनाएं, या `npx charter-worlds init ./my-world --demo` के साथ एक शुद्ध शून्य-RPG वॉकथ्रू बनाएं।*

---

## मुख्य क्षमताएं

- **कमरे की योजना** — अंतिम रूप देने से पहले टकराव, निरीक्षण बिंदुओं और दरवाजों के खुलने-बंद होने की क्रिया का परीक्षण करें। `charter-worlds export engine ./my-world --target godot --blockout ./plan.json --out ./pack` के साथ [एक कमरे की योजना आजमाएं](site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking)।

- **लिविंग वर्ल्ड्स (`v1.2.0`) — मुठभेड़, टर्न-आधारित मुकाबला, NPC अनुभूति, 5-स्लॉट उपकरण और *द चैपल थ्रेसहोल्ड* शोकेस:** टर्न-आधारित मुकाबला मुठभेड़, `pacify-hostile` शांतिपूर्ण बातचीत, गुट-सुरक्षित NPC अनुभूति और सीमित साक्षी स्मृति (`attitudeDelta`, `minAttitude`), 5-स्लॉट उपकरण लोडआउट (`effectiveStat()` कौशल-जांच बोनस), हार-पुनर्प्राप्ति, उपभोग्य वस्तुएं, व्यापारी `barter-swap`, बहु-चरणीय खोज, 1/4/8-दिशात्मक टर्नअराउंड स्टैंडी और 1–8 फ्रेम `prop-strip` 3D प्रॉप्स (`import-sprite`), और `-18 LUFS` ऑफ़लाइन-बेक्ड कोकोरो आवाजें (`bake-voices` वैकल्पिक सहकर्मी `@mcptoolshop/voice-soundboard-core` के माध्यम से) बनाएं। ब्राउज़र-शुद्ध `CharterRpgSession` (`@ai-rpg-engine/*@4.1.0` + `@mcptoolshop/roll@2.1.7`) आलसी रूप से लोड होता है (`123.20 KiB` gz9, `0 B` शुद्ध वॉकथ्रू पर) WCAG 2.1 AA मुठभेड़ HUD + मुकाबला लॉग, `Bag (I)` लोडआउट, `Quests (J)`, `Prop Choice`, `Dialogue`, `Saves`, स्वभाव पिल, WebAudio स्टिंगर्स/डकिंग, और 4-स्तरीय सैंडबॉक्स्ड सेव (`IndexedDB` -> `localStorage` -> `.cwsave.json` -> `CW1.` कोड, वॉकथ्रू/`ephemeral` दुनिया पर शून्य भंडारण स्पर्श)।
- **स्थानीय और कोलाब Apache-2.0 कमरा और टाउन बेकिंग (`--max-splats`, `pycolmap` BA, `--batch` और `--colab`):** CLI-केवल `charter-worlds doctor --bake [--colab]`, `charter-worlds inspect colmap <dir>`, और `charter-worlds bake` (एकल-कमरा या `--batch <room=dir>`) को स्थानीय रूप से या `@mcptoolshop/colab-compute` (`T4` / `2x T4` शार्डिंग) के माध्यम से `facebook/map-anything-apache`, वैकल्पिक BSD-3 `pycolmap` वैश्विक बंडल समायोजन (`1.74–2.56 cm` 360° ATE), `OPPOSITE_VIEW_COLLAPSE` गेटिंग, और 3-चरण स्प्लेट कैपिंग (`Brush v0.3.0`) के साथ चलाएं।
- **256 MiB स्ट्रीमिंग `.ply` संपीड़न और कैप्चर-जागरूक `WalkGrid`:** प्रगतिशील-स्लैब स्ट्रीमिंग इनजेस्ट स्ट्रिप्स `f_rest_*` को फ्लाई पर कैनोनिकल RUB `.spz` v3 (`~14x` छोटा) में बदल देता है। COLMAP `images.{bin,txt}` या `capture.json` पोज़ आयात करें ताकि `captureEnvelope` सीमाओं, उन्मुख फ्रंट-हेमिसफ़ेयर फ्रस्टम-फ़ैन `WalkGrid` टकराव और `0.55 m` स्पॉन क्लीयरेंस डिस्क, स्टूडियो सॉफ्ट यॉ कोन लॉक और जमे हुए `cw_schema_version: "1.0"` बाइनरी glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`, `CW_Occupant_*`) प्राप्त की जा सके।
- **HiDPI `26.39 KiB` स्टैंडअलोन वेब प्लेयर और लाइव डुअल-360° लिविंग शोकेस:** `ResizeObserver`-संचालित HiDPI WebGL2 प्लेयर (`27,026 B` gz9 `<= 27.5 KiB` कोर; आलसी `foley-synth`, `town-map`, `player-help`, `gamepad-input`, `standee-pass`, और `rpg-engine` चंक्स; `preserveDrawingBuffer: false`) को GitHub पेजों या एक itch.io `.zip` (केवल-लेखन PKZIP) में निर्यात करें जिसमें `WalkGrid` दीवार + ठोस-NPC/प्रोप रोकथाम, अपारदर्शी सैंडबॉक्स्ड iframe संगतता, मोबाइल `44x44` px टच पैड, स्टैंडर्ड गेमपैड समर्थन, `?` नियंत्रण सहायता ओवरले, कमरे की गहराई का कोहरा, XSS-सुरक्षित विद्या और RPG ड्रॉअर, `Clues X/Y` काउंटर, कोहरे-की-युद्ध SVG टाउन मैप (`M`) जिसमें देखी गई-कमरा फास्ट-ट्रैवल, वैकल्पिक FPS पॉइंटर-लॉक (`L`), गुणवत्ता प्रीसेट, अनुमत `#room=<id>` डीप-लिंक, ध्वनिक कमरे की फोली WebAudio आवाज डकिंग और RPG स्टिंगर्स, वॉकथ्रू/`ephemeral` दुनिया पर शून्य वेब स्टोरेज, और 2D एंकर फॉलबैक शामिल हैं।
- **जमे हुए `cw_schema_version: "1.0"` मल्टी-इंजन पैक (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` चलाएं ताकि SH0-ईमानदार सामान्यीकृत स्प्लेट (`.spz` v3, COLMAP `.ply`, या मान्य `KHR_gaussian_splatting` `.splat.glb` मूल ब्लेंडर 5.3.0 में सत्यापित) का उत्सर्जन किया जा सके, सह-पंजीकृत `room.collision.glb` (`CW_Occupant_*` में योज्य मुकाबला/गुट अतिरिक्त, बहु-अवस्था `CW_Hotspot_*` `propMachine` और `prop-strip`, `cw_schema_version: "1.0"`), `world.cw.json` (योज्य `propStates[]`, `questsSummary[]`, `equipmentSummary`, `voiceStems[]`), घोषित `sprites/*` और `voices/*`, वैकल्पिक `rpg/content-pack.json`, और शून्य-प्लगइन-निर्भरता रनटाइम ट्रिगर (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, और UE5 `import_charter_world.py`)।
- **5-पास बहुपद टाउन ऑडिट (`charter-worlds audit`), SPDX गेट और सत्यापन योग्य आपूर्ति श्रृंखला:** स्टूडियो, `charter-worlds audit` और `bundle inspect` में कमरे/ध्वज/आइटम-जाली/खोज/टारजान-SCC-प्रोप/RNG/मुकाबला/WalkGrid-NPC पहुंच क्षमता को स्थिर रूप से सत्यापित करें, बंडलों, वेब प्लेयर्स, स्प्राइट्स, आवाजों और इंजन पैकों में `--commercial-only` / `--strip-nc` SPDX लाइसेंस गेट लागू करें, `13` सख्ती से अनुमति देने वाले रनटाइम डिप्स (`0` रिएक्ट, वैकल्पिक `@google/genai` और `@mcptoolshop/voice-soundboard-core` सहकर्मी), एक ऑफ़लाइन लॉकफ़ाइल-पिन `48`-घटक CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), `@dogfood-lab/atlas@1.29.0` सीमा जांच, और SHA-पिन `dependency-review.yml` द्वारा समर्थित।

---

## त्वरित शुरुआत (`$0.00` स्थानीय स्टूडियो, बेकिंग, प्लेयर और इंजन निर्यात)

इसके लिए **Node.js `>= 22.0.0`** की आवश्यकता है (लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

```bash
# Scaffold The Chapel Threshold Living RPG Showcase ($0, 7 MIT WebP standees & 2-frame props, combat + parley)
npx charter-worlds init ./my-world --demo --living

# Or scaffold a curated multi-genre 3-room starter town (gothic | frontier | scifi | noir)
npx charter-worlds init ./frontier-town --genre frontier --town --name "Redrock Crossing" --pretty

# Audit reachability, quests, combat & commercial-safe SPDX provenance headlessly
npx charter-worlds audit ./my-world --commercial-only

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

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

### पूर्ण CLI सतह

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

### स्रोत से बनाएं, सत्यापित करें और ऑडिट करें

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

## वैकल्पिक ओपन-सोर्स GPU वर्कर (`ws://127.0.0.1:8090`)

स्थानीय RTX 5090 / CUDA GPU या Colab SSH टनल (`Python >= 3.11`) के लिए:

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

सक्रिय GPU स्थिति को बाधित किए बिना `worker.hello` क्षमताओं का निरीक्षण करने के लिए स्टूडियो के अंदर शीर्ष बार **वर्कर प्रोब** (`GET /api/worker/probe`) का उपयोग करें।

---

## सुरक्षा, खतरे का मॉडल और विश्वास मैट्रिक्स

- **उपयोगकर्ता द्वारा बनाए गए डेटा बनाम अपरिवर्तित डेटा:** उपयोगकर्ता द्वारा बनाए गए विश्व JSON, JPEG एंकर, अपलोड किए गए `.spz` (`96 MiB` सीमा), और स्ट्रीम किए गए `.ply` रूम स्प्लैट्स (`256 MiB` प्रगतिशील-स्लैब बाइनरी-LE सीमा, `32 MiB` ASCII सीमा, `16 KiB` हेडर स्कैन सीमा, सिंगल-फ़्लाइट म्यूटेक्स, `30 s` स्ट्रीम टाइमआउट), COLMAP पोज़ फ़ाइलें (`16 MiB` सीमा), `.cwbundle.tgz` अभिलेखागार (`256 MiB` gzip-बॉम्ब सीमा, केवल-नियमित-फ़ाइल टार गार्ड, SHA-256 सत्यापन), स्थिर वेब प्लेयर और मल्टी-इंजन निर्यात (केवल-लेखन PKZIP, शून्य ZIP पार्सर सतह), और स्थानीय व्यय/सत्र लेज़र को सख्ती से `--data-dir` के अंदर या स्पष्ट निर्यात पथों में संग्रहीत करता है। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम और केवल-CLI बेकर अलगाव:** सख्ती से `127.0.0.1` से बंधा है जब तक कि `--allow-non-loopback` प्रदान नहीं किया जाता है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`)। `bake-runner.ts`, `colab-bake.ts`, `sprite-importer.ts`, और `voice-baker.ts` को विशेष रूप से `src/server/cli.ts` द्वारा आयात किया जाता है (`studio-server.ts` से शून्य पारगमन आयात), प्रमुख `-` फ़्लैग और प्रतीकात्मक लिंक को अस्वीकार करें, `realpathSync` + निष्पादन योग्य बेसनेम अनुमत सूचियों को लागू करें, `shell: false` के साथ चलाएं, `PYTHONNOUSERSITE=1` सेट करें, और चाइल्ड वातावरण से सभी परिवेशीय टोकन को हटा दें। स्टूडियो `resolveContainedPath()` (`path.relative` + `fs.realpathSync`) को लागू करता है, `/export/engine.zip` पर एनम-अनुमत सूची वाली केवल-पढ़ने योग्य RAM स्ट्रीमिंग, गुप्त-मुक्त `GET /api/health`, अनुमत सूची वाली साइडकार पर्यावरण + `__proto__` अवरोधन + एलएसपी फ्रेम सीमाएं, समय-सुरक्षित SHA-256 CSRF + सख्त CSP (`z.config({ jitless: true })`), और ज़ोड-बाउंड `WalkGrid` RLE पेलोड। `play` सर्वर स्टार्टअप-प्रीलोडेड अनुमत सूची और घोषित प्रोजेक्ट एंकर से `dist/player/` प्रदान करता है (`0` CodeQL अलर्ट, `405` परिवर्तनों पर)।
- **नेटवर्क आउटगोइंग, आपूर्ति-श्रृंखला स्वच्छता और व्यय सीमाएं:** डिफ़ॉल्ट रूप से आउटबाउंड कॉल अक्षम हैं; `genie-4` क्लाउड बर्स्ट में ऑप्ट-इन करने के लिए `GEMINI_API_KEY`, वैकल्पिक `@google/genai` सहकर्मी और स्थायी `SpendGuard` सीमाएं आवश्यक हैं। क्रेडेंशियल रोटेशन (`OSPS-BR-07.02`) और SCA/लाइसेंस शासन (`OSPS-VM-05`) को [SECURITY.md](SECURITY.md) और [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) में प्रलेखित किया गया है।

| विश्वास और सत्यापन नियंत्रण | v1.2.0 स्थिति | सत्यापन |
|---|---|---|
| OpenSSF सर्वोत्तम अभ्यास और OSPS बेसलाइन | #17933: 100% उत्तीर्ण · सिल्वर 98% | OSPS बेसलाइन L1 100% और L2 100%; स्कोरकार्ड पिन किए गए-निर्भरताएं, फज़िंग, कमजोरियां, SAST, CI-परीक्षण, पैकेजिंग और लगातार अपरिवर्तनीय रिलीज़ |
| स्थैतिक विश्लेषण और सीमा मानचित्र | 0 CodeQL अलर्ट · 14 एटलस भाग | सर्वर, क्लाइंट, प्लेयर, कोडेक, RPG रनटाइम, बेकर और निर्यातकर्ता में शून्य खुले CodeQL अलर्ट; @dogfood-lab/atlas 1.29.0 जांच (0 असाइन नहीं)। |
| स्वचालित इकाई, गणित और रनटाइम परीक्षण | उत्तीर्ण (590/590 + 30 पाय) | 86 विटेस्ट सूट (शून्य jsdom) + 30 पायथन CPU बेंच परीक्षण जो लिविंग शोकेस मार्गों, मुकाबला/संज्ञान/उपकरण/स्मृति, v0.9.0–v0.12.0 संगतता फिक्स्चर, ऑडिट/इम्पोर्ट-स्प्राइट CLI, जमे हुए स्कीमा 1.0 निर्यात और सैंडबॉक्स नियंत्रण को कवर करते हैं। |
| प्रॉपर्टी-आधारित फज़िंग और सोक परीक्षण | उत्तीर्ण (18 सूट + 7 दिन सोक) | प्रत्यक्ष फास्ट-चेक सूट + दैनिक soak.yml (1,000-पेलोड प्रतिकूल पार्सर DoS और 500-सत्र मेमोरी-लीक सोक < 32 MiB) लिविंग वर्ल्ड, कोडेक, WalkGrid RLE, पहुंच, टार, ज़िप, पथ और साइडकार RPC में। |
| एकीकृत V8 कोड कवरेज गेट | >= 90% / 80% | कठोर CI गेट (89.61% कथन, 80.65% शाखाएं, 88.75% फ़ंक्शन, 90.91% पंक्तियाँ) साझा, सर्वर, एडेप्टर और ब्राउज़र/प्लेयर रनटाइम मॉड्यूल में। |
| 3-ब्राउज़र WebGL2 और WCAG 2.1 AA CI | 0 उल्लंघन (87 ऑडिट) | प्लेराइट WebGL2 + एक्स-कोर क्रोमियम, फ़ायरफ़ॉक्स और WebKit (उबंटू-24.04 + मैकओएस-15 सोक) में; 4-रनटाइम stateHash + अपारदर्शी सैंडबॉक्स iframe CW1. रीलोड; 26.39 KiB कोर प्लेयर gz9; मूल ब्लेंडर 5.3.0 आयात सत्यापित। |
| अनुमति देने वाला रनटाइम और ऑफ़लाइन CycloneDX SBOM | 13 अनुमति देने वाली निर्भरताएं · 48 SBOM नोड | शुद्ध MIT/Apache-2.0 रनटाइम (0 रिएक्ट, 0 @google/genai, 0 वॉयस-साउंडबोर्ड-कोर); लॉकफ़ाइल-पिन स्क्रिप्ट/जेनरेट-प्रोड-sbom.mjs, THIRD_PARTY_NOTICES.md, SHA-पिन निर्भरता-समीक्षा.yml। |
| पुनरुत्पादनीय निर्माण और प्रमाणीकरण | REPRODUCIBLE_BUILD_OK | क्लाइंट, प्लेयर, सर्वर और npm पैक में क्रॉस-प्लेटफ़ॉर्म निर्माण समानता; नोड 24 OIDC, सिगस्टोर प्रोवेनेंस, SHA256SUMS और GitHub अपरिवर्तनीय रिलीज़। |
| मल्टी-ऑर्ग OpenSSF गोल्ड आइटम | खुला मील का पत्थर | एकल रखरखावकर्ता संगठन (बस कारक 1); बहु-रखरखावकर्ता पथ GOVERNANCE.md में प्रलेखित। |

किसी भी रिलीज़ को स्वतंत्र रूप से सत्यापित करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-1.2.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

[GitHub सुरक्षा सलाहकार](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से निजी तौर पर कमजोरियों की रिपोर्ट करें या [SECURITY.md](SECURITY.md) देखें।

---

## प्रलेखन

- **[लाइव डुअल-360° 3DGS डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** · **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, स्थानीय Apache-2.0 रूम बेकिंग, मल्टी-इंजन निर्यात गाइड (गॉडोट 4 · यूनिटी 6 · UE5 · glTF / ब्लेंडर 5.3), CLI/प्रोटोकॉल संदर्भ, आर्किटेक्चर और सुरक्षा और विश्वास मैट्रिक्स।
- **[शासन](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[तृतीय-पक्ष सूचनाएं](THIRD_PARTY_NOTICES.md)** · **[योगदान गाइड](CONTRIBUTING.md)** · **[आचरण संहिता](CODE_OF_CONDUCT.md)** · **[परिवर्तन लॉग](CHANGELOG.md)**

---

## लाइसेंस

MIT — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
