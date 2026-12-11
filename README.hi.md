<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

स्थानीय रूप से हैंडहेल्ड वीडियो या फ़ोटो से व्यावसायिक रूप से सुरक्षित Apache-2.0 3D गॉसियन स्प्लेटिंग रूम बनाएं (`facebook/map-anything-apache` + वैकल्पिक BSD-3 `pycolmap` वैश्विक बंडल समायोजन + `Brush v0.3.0`), या किसी भी वास्तविक दुनिया के `.spz` / `.ply` स्कैन को `256 MiB` तक आयात करें, जिसमें स्वचालित `14x` SH0 `.spz` v3 स्ट्रीमिंग संपीड़न हो। 60 FPS पर `$0.00` स्थानीय-प्रथम WCAG 2.1 AA स्टूडियो (`127.0.0.1:4310`) में कमरों को समतल और वर्गीकृत करें, कैप्चर-जागरूक 10 सेमी चलने योग्य टकराव (`WalkGrid` + बाइनरी glTF 2.0 `room.collision.glb`) निकालें, एक सरल शून्य-रिएक्ट HiDPI `26.85 KiB` स्टैंडअलोन वेब प्लेयर प्रकाशित करें, या **Godot 4, Unity 6, Unreal Engine 5, और glTF 2.0 (`KHR_gaussian_splatting`, मूल Blender 5.3.0 में सत्यापित)** के लिए चलाने योग्य ट्रिगर-वायर्ड पैक निर्यात करें।

| [Cloister Courtyard — 113k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/) | [Chapel Nave — 128k cropped 3DGS @ 60 FPS](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |
|---|---|
| [![Cloister Courtyard live 360° 3DGS WebGL2 showcase](site/public/showcase/cloister-courtyard.webp)](https://charter-worlds.github.io/charter-worlds/demo/) | [![Chapel Nave live 360° 3DGS WebGL2 showcase](site/public/showcase/chapel-nave.webp)](https://charter-worlds.github.io/charter-worlds/demo/#room=chapel-nave) |

*लाइव डुअल-360° Apache-2.0/MIT **[क्लोइस्टर चैपल डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** को WebGL2 में (`huggingface.co/datasets/charter-worlds/demo-showcase` @ अपरिवर्तनीय SHA `f2b1fdbc`) में चलाएं, या अपग्रेड किए गए `20.4k–21.8k` पतले-सरफेल `.spz` v3 कमरों को ऑफ़लाइन `npx charter-worlds init ./my-world --demo` के साथ बनाएं।*

---

## मुख्य क्षमताएं

- **स्थानीय Apache-2.0 रूम बेकिंग (`--max-splats` और वैकल्पिक `pycolmap` वैश्विक BA):** व्यावसायिक रूप से सुरक्षित SH0 कमरों को `facebook/map-anything-apache`, स्वचालित वैकल्पिक BSD-3 `pycolmap` वैश्विक बंडल समायोजन (`1.74–2.56 cm` 360° ATE), `OPPOSITE_VIEW_COLLAPSE` गेटिंग और 3-चरण स्प्लेट कैपिंग (`0.60x` `points3D.bin` सीड सबसैंपलिंग + मूल `Brush v0.3.0 --max-splats` + पोस्ट-ब्रश क्लैंप) के साथ पुनर्निर्मित करने के लिए केवल CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` और `charter-worlds bake <framesDir|clip.mp4> --room <id> --max-splats <N>` चलाएं।
- **256 MiB स्ट्रीमिंग `.ply` संपीड़न और कैप्चर-जागरूक `WalkGrid`:** प्रगतिशील-स्लैब स्ट्रीमिंग इनजेस्ट स्ट्रिप्स `f_rest_*` को कैनोनिकल RUB `.spz` v3 (`~14x` छोटा) में तुरंत परिवर्तित करता है। COLMAP `images.{bin,txt}` या `capture.json` पोज़ आयात करें ताकि `captureEnvelope` सीमाओं, उन्मुख फ्रंट-हेमिसफ़ेयर फ्रस्टम-फ़ैन `WalkGrid` टकराव को एक `0.55 m` स्पॉन क्लीयरेंस डिस्क, स्टूडियो सॉफ्ट यॉ कोन लॉक और नियतात्मक बाइनरी glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`) प्राप्त किया जा सके।
- **HiDPI `26.85 KiB` स्टैंडअलोन वेब प्लेयर और लाइव डुअल-360° शोकेस:** `ResizeObserver`-संचालित HiDPI WebGL2 प्लेयर (`preserveDrawingBuffer: false`, स्केल किया गया HiDPI EWA क्लैंप, CSS-px रेटिना `dpr=2` / मोबाइल 3D पिन संरेखण) GitHub पेजों या itch.io `.zip` (केवल-लेखन PKZIP) पर निर्यात करता है, जिसमें `WalkGrid` दीवार रोकथाम, मोबाइल `44x44` px टच पैड, कमरे की गहराई का कोहरा, XSS-सुरक्षित लोर कार्ड, `Clues X/Y` काउंटर, कोहरे-की-युद्ध SVG टाउन मैप (`M`), वैकल्पिक FPS पॉइंटर-लॉक (`L`), गुणवत्ता प्रीसेट, अनुमत `#room=<id>` डीप-लिंक, ध्वनिक कमरे का फोले, शून्य वेब स्टोरेज और 2D एंकर फ़ॉलबैक शामिल हैं।
- **चलाने योग्य मल्टी-इंजन रनटाइम ग्लू (`Web · Godot 4 · Unity 6 · UE5 · glTF / Blender 5.3`):** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` चलाएं ताकि SH0-ईमानदार सामान्यीकृत स्प्लेट (`.spz` v3, COLMAP `.ply`, या मान्य `KHR_gaussian_splatting` `.splat.glb` मूल रूप से **Blender 5.3.0** में सत्यापित) को उत्सर्जित किया जा सके, सह-पंजीकृत `room.collision.glb`, `world.cw.json`, और शून्य-प्लगइन-निर्भरता रनटाइम ट्रिगर (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, और UE5 `import_charter_world.py` स्पॉनिंग `PlayerStart` + टैग किए गए `TriggerBox` अभिनेता)।
- **सरल 3-डीप रनटाइम और सत्यापन योग्य आपूर्ति श्रृंखला:** सख्ती से **3 रनटाइम निर्भरता** (`sharp`, `ws`, `zod`) — रिएक्ट केवल निर्माण के लिए है (`devDependencies`) और `@google/genai` एक वैकल्पिक सहकर्मी निर्भरता है जिसे `GENIE_SDK_NOT_INSTALLED` के साथ आलसी रूप से लोड किया जाता है और शून्य `.d.ts` प्रकार का रिसाव होता है — एक ऑफ़लाइन लॉकफ़ाइल-पिन किए गए 34-घटक CycloneDX SBOM (`scripts/generate-prod-sbom.mjs`), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), और SHA-पिन किए गए `dependency-review.yml` द्वारा समर्थित।
- **3D दरवाजे, हॉटस्पॉट, फिक्सपॉइंट टाउन ऑडिट और पोर्टेबल बंडल:** वायर डिस्कवरी फ़्लैग (`setsFlag` / `requiresFlag` / `lockedMessage`), **टाउन ऑडिट** और `bundle inspect` के माध्यम से दुर्गम कमरों या सॉफ्ट-लॉक को स्थिर रूप से पकड़ें, बंडलों, वेब प्लेयर और इंजन पैक में `--commercial-only` / `--strip-nc` SPDX लाइसेंस गेट लागू करें, या ओपन-सोर्स दुनिया के मॉडल (`Zing-0.5` / `Iris-5B`) और `@ai-rpg-engine/sidecar` प्ले मोड को स्ट्रीम करें।

---

## त्वरित शुरुआत (`$0.00` स्थानीय स्टूडियो, बेकिंग, प्लेयर और इंजन निर्यात)

**Node.js `>= 22.0.0`** की आवश्यकता है (लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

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

### पूर्ण CLI सतह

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

- **स्पर्श किया गया डेटा बनाम अपरिवर्तित डेटा:** उपयोगकर्ता द्वारा बनाए गए विश्व JSON, JPEG एंकर, अपलोड किए गए `.spz` (`96 MiB` कैप), और स्ट्रीम किए गए `.ply` रूम स्प्लेट (`256 MiB` प्रगतिशील-स्लैब बाइनरी-LE कैप, `32 MiB` ASCII कैप, `16 KiB` हेडर स्कैन बाउंड, सिंगल-फ़्लाइट म्यूटेक्स, `30 s` स्ट्रीम टाइमआउट), COLMAP पोज़ फ़ाइलें (`16 MiB` कैप), `.cwbundle.tgz` अभिलेखागार (`256 MiB` gzip-बॉम्ब कैप, केवल-नियमित-फ़ाइल टार गार्ड, SHA-256 सत्यापन), स्थिर वेब प्लेयर और मल्टी-इंजन निर्यात (केवल-लेखन PKZIP, शून्य ZIP पार्सर सतह), और स्थानीय व्यय/सत्र लेज़र सख्ती से `--data-dir` या स्पष्ट निर्यात पथ के अंदर। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम और केवल-CLI बेकर अलगाव:** सख्ती से `127.0.0.1` तक सीमित है जब तक कि `--allow-non-loopback` प्रदान नहीं किया जाता है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`)। `src/server/bake-runner.ts` को विशेष रूप से `src/server/cli.ts` द्वारा आयात किया जाता है (`studio-server.ts` से शून्य पारगमन आयात), प्रमुख `-` फ़्लैग और प्रतीकात्मक लिंक को अस्वीकार करता है, `realpathSync` + निष्पादन योग्य बेसनेम अनुमत सूचियों को लागू करता है, `shell: false` के साथ चलता है, `PYTHONNOUSERSITE=1` सेट करता है, और चाइल्ड वातावरण से सभी परिवेश टोकन को हटा देता है। स्टूडियो `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), एनम-अनुमत केवल-पढ़ने योग्य RAM स्ट्रीमिंग `/export/engine.zip`, अनुमत साइडकार env + `__proto__` अवरोधन + एलएसपी फ्रेम कैप, समय-सुरक्षित SHA-256 सीएसआरएफ + सख्त सीएसपी (`z.config({ jitless: true })`), और ज़ोड-बाउंड `WalkGrid` आरएलई पेलोड को लागू करता है। `play` सर्वर स्टार्टअप-प्रीलोडेड अनुमत सूची और घोषित प्रोजेक्ट एंकर से `dist/player/` परोसता है (`0` CodeQL अलर्ट, `405` उत्परिवर्तन पर)।
- **नेटवर्क आउटगोइंग, आपूर्ति-श्रृंखला स्वच्छता और व्यय सीमा:** आउटबाउंड कॉल डिफ़ॉल्ट रूप से अक्षम हैं; वैकल्पिक `genie-4` क्लाउड बर्स्ट के लिए `GEMINI_API_KEY`, वैकल्पिक `@google/genai` सहकर्मी और लगातार `SpendGuard` सीमा की आवश्यकता होती है। क्रेडेंशियल रोटेशन (`OSPS-BR-07.02`) और SCA/लाइसेंस शासन (`OSPS-VM-05`) [SECURITY.md](SECURITY.md) और [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) में प्रलेखित हैं।

| विश्वास और सत्यापन नियंत्रण | v0.8.0 स्थिति | सत्यापन |
|---|---|---|
| OpenSSF सर्वोत्तम अभ्यास और OSPS बेसलाइन | #17933: 100% उत्तीर्ण · सिल्वर 98% | OSPS बेसलाइन L1 100% और L2 100%; स्कोरकार्ड पिन किए गए-निर्भरता, फज़िंग, कमजोरियां, SAST, CI-परीक्षण, पैकेजिंग और लगातार पांचवां अपरिवर्तनीय रिलीज़ |
| स्थिर विश्लेषण (CodeQL) | 0 खुले अलर्ट | सर्वर, क्लाइंट, प्लेयर, स्ट्रीमिंग इनजेस्टर, COLMAP गेट, CLI बेकर, ओवरले स्क्रिप्ट और इंजन निर्यात में शून्य खुले अलर्ट |
| स्वचालित इकाई, गणित और रनटाइम परीक्षण | पासिंग (221/221) | 39 विटेस्ट सूट (शून्य jsdom), जिसमें 4 ब्राउज़र/प्लेयर रनटाइम स्टेट मशीन, बेक --मैक्स-स्प्लाट्स, फेल-क्लोज्ड एचएफ ओवरले और सैंडबॉक्स नियंत्रण शामिल हैं। |
| प्रॉपर्टी-आधारित फ़ज़िंग | पास (9 सूट) | डायरेक्ट फास्ट-चेक सूट, जिसमें WalkGrid आरएलई, कोडेक, ट्रांसफ़ॉर्म, रीचेबिलिटी, टार, ज़िप, पाथ और साइडकार आरपीसी शामिल हैं। |
| एकीकृत V8 कोड कवरेज गेट | >= 90% / 80% | कठोर सीआई गेट (92.9% स्टेटमेंट, 82.6% शाखाएँ) साझा, सर्वर, एडेप्टर और ब्राउज़र/प्लेयर रनटाइम मॉड्यूल में |
| 3-ब्राउज़र WebGL2 और WCAG 2.1 AA CI | 0 उल्लंघन (23 ऑडिट) | प्लेराइट WebGL2 + एक्स-कोर क्रोमियम और फ़ायरफ़ॉक्स (उबंटू-24.04) और WebKit (मैकओएस-15) में; मूल ब्लेंडर 5.3.0 .splat.glb/.collision.glb आयात सत्यापित |
| लीन रनटाइम और ऑफ़लाइन CycloneDX एसबीओएम | 3 रनटाइम निर्भरताएँ · 34 एसबीओएम नोड | केवल शार्प, डब्ल्यूएस, ज़ोड रनटाइम पर (0 रिएक्ट, 0 @google/genai); लॉकफ़ाइल-पिन्ड स्क्रिप्ट/जेनरेट-प्रोड-एसबीओएम.एमजेएस, THIRD_PARTY_NOTICES.एमडी, एसएचए-पिन्ड डिपेंडेंसी-रिव्यू.वाईएमएल |
| पुनरुत्पादनीय बिल्ड और एटेस्टेशन | REPRODUCIBLE_BUILD_OK | क्रॉस-प्लेटफ़ॉर्म बिल्ड समानता क्लाइंट, प्लेयर, सर्वर और एनपीएम पैक में; नोड 24 ओआईडीसी, सिगस्टोर प्रोवेनैंस, SHA256SUMS और GitHub अपरिवर्तनीय रिलीज़ |
| मल्टी-ऑर्ग OpenSSF गोल्ड आइटम | खुला माइलस्टोन | एकल मेंटेनर संगठन (बस फैक्टर 1); मल्टी-मेंटेनर पथ GOVERNANCE.md में प्रलेखित |

किसी भी रिलीज़ को स्वतंत्र रूप से सत्यापित करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.8.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

सुरक्षा कमजोरियों की निजी तौर पर रिपोर्ट करें [GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से या [SECURITY.md](SECURITY.md) देखें।

---

## प्रलेखन

- **[लाइव डुअल-360° 3डीजीएस डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** · **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, स्थानीय अपाचे-2.0 रूम बेकिंग, मल्टी-इंजन एक्सपोर्ट गाइड (गॉडोट 4 · यूनिटी 6 · UE5 · glTF / ब्लेंडर 5.3), सीएलआई/प्रोटोकॉल संदर्भ, आर्किटेक्चर और सुरक्षा और विश्वास मैट्रिक्स
- **[गवर्नेंस](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[थर्ड-पार्टी नोटिस](THIRD_PARTY_NOTICES.md)** · **[योगदान गाइड](CONTRIBUTING.md)** · **[आचार संहिता](CODE_OF_CONDUCT.md)** · **[चेंजलॉग](CHANGELOG.md)**

---

## लाइसेंस

एमआईटी — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
