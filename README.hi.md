<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

स्थानीय रूप से हैंडहेल्ड वीडियो या फ़ोटो (`facebook/map-anything-apache` + `Brush v0.3.0`) से व्यावसायिक रूप से सुरक्षित Apache-2.0 3D गॉसियन स्प्लेटिंग कमरों को बनाएं, या किसी भी वास्तविक दुनिया के `.spz` / `.ply` स्कैन को `256 MiB` तक स्वचालित `14x` SH0 `.spz` v3 स्ट्रीमिंग संपीड़न के साथ आयात करें। 60 FPS पर `$0.00` स्थानीय-प्रथम WCAG 2.1 AA स्टूडियो (`127.0.0.1:4310`) में कमरों को समतल और वर्गीकृत करें, कैप्चर-जागरूक 10 सेमी चलने योग्य टकराव (`WalkGrid` + बाइनरी glTF 2.0 `room.collision.glb`) के लिए COLMAP पोज़ आयात करें, 3D दरवाज़े के पोर्टल के साथ कमरों को जोड़ें और निरीक्षण योग्य हॉटस्पॉट को एक निश्चित **टाउन ऑडिट** द्वारा जांचें, एक शून्य-रिएक्ट `27.0 kB` स्टैंडअलोन वेब प्लेयर को मोबाइल टच के साथ प्रकाशित करें, या **Godot 4, Unity 6, Unreal Engine 5, और glTF 2.0 (`KHR_gaussian_splatting`)** के लिए चलाने योग्य ट्रिगर-वायर्ड पैक निर्यात करें। सीधे अपने ब्राउज़र में **[लाइव 3-रूम इंटरैक्टिव डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** आज़माएं।

---

## मुख्य क्षमताएं

- **स्थानीय Apache-2.0 रूम बेकिंग और COLMAP पोज़-स्वास्थ्य गेट:** व्यावसायिक रूप से सुरक्षित SH0 कमरों को 60 सेकंड से कम समय में `facebook/map-anything-apache` + `Brush v0.3.0`, स्वचालित `OPPOSITE_VIEW_COLLAPSE` गेटिंग और शून्य स्टूडियो HTTP सबप्रोसेस सतह के साथ पुनर्निर्मित करने के लिए केवल CLI `charter-worlds doctor --bake`, `charter-worlds inspect colmap <dir>` और `charter-worlds bake <framesDir|clip.mp4> --room <id>` चलाएं।
- **256 MiB स्ट्रीमिंग `.ply` संपीड़न और कैप्चर-जागरूक `WalkGrid`:** प्रगतिशील-स्लैब स्ट्रीमिंग इनजेस्ट स्ट्रिप्स `f_rest_*` को फ्लाई पर कैनोनिकल RUB `.spz` v3 (`~14x` छोटा) में बदल देता है। `captureEnvelope` सीमाएँ प्राप्त करने के लिए COLMAP `images.{bin,txt}` या `capture.json` पोज़ आयात करें, उन्मुख फ्रंट-हेमिस्फीयर फ्रस्टम-फैन `WalkGrid` टकराव को `0.55 m` स्पॉन क्लीयरेंस डिस्क, स्टूडियो सॉफ्ट यॉ कोन लॉक और नियतात्मक बाइनरी glTF 2.0 `room.collision.glb` (`CW_Floor_Nav`, `CW_Wall_Collider`, `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, `CW_Hotspot_*`) के साथ करें।
- **प्ले करने योग्य मल्टी-इंजन रनटाइम ग्लू (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** SH0-ईमानदार सामान्यीकृत स्प्लेट (`.spz` v3, COLMAP `.ply`, या मान्य `KHR_gaussian_splatting` `.splat.glb`) को उत्सर्जित करने के लिए `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` चलाएं (या सीधे स्टूडियो से निर्यात करें), सह-पंजीकृत `room.collision.glb`, `world.cw.json`, और संकलन-सुरक्षित रनटाइम ट्रिगर ग्लू को शून्य तृतीय-पक्ष प्लगइन आयात (`CharterRoomController.gd`, `Scripts/CharterRoomTriggers.cs`, और UE5 `import_charter_world.py` स्पॉनिंग `PlayerStart` + टैग्ड `TriggerBox` अभिनेता) के साथ करें।
- **शेडर डेप्थ फॉग, ग्रेडिंग, AABB क्रॉप और स्कैन सामान्यीकरण:** गैर-विनाशकारी `opengl-y-up`, `opencv-y-down`, और `z-up` समन्वय प्रीसेट, Niantic SPZ `FLAG_ANTIALIASED` मिप-स्प्लेटिंग अल्फा मुआवजा, प्रीमल्टीप्लाइड-अल्फा-सुरक्षित एक्सपोज़र, RGB टिंट, घातीय गहराई फॉग, विश्व-स्थान AABB फ्लोटर क्रॉप बॉक्स, कठोर पोर्टल/हॉटस्पॉट/`captureEnvelope` सह-परिवर्तन, और `[Auto-Center & Floor]`।
- **इमर्सिव `27.0 kB` शून्य-रिएक्ट स्टैंडअलोन वेब प्लेयर (`init --demo`, `play`, `export player`):** किसी भी शहर को GitHub पेजों या एक itch.io `.zip` (केवल-लेखन PKZIP) में `WalkGrid` दीवार रोकथाम, मोबाइल `44x44` px टच पैड, कमरे की गहराई फॉग, XSS-सुरक्षित लोर कार्ड, `Clues X/Y` काउंटर, फॉग-ऑफ-वार SVG टाउन मैप (`M`), वैकल्पिक FPS पॉइंटर-लॉक (`L`) + रेटिकल `[E]`, `64k`/`262k`/`524k` गुणवत्ता प्रीसेट, अनुमत `#room=<id>` डीप-लिंक, ध्वनिक कमरे फोले, शून्य वेब स्टोरेज और 2D एंकर फॉलबैक के साथ निर्यात करें।
- **3D दरवाजे, हॉटस्पॉट, निश्चित टाउन ऑडिट और पोर्टेबल बंडल:** वायर डिस्कवरी फ्लैग (`setsFlag` / `requiresFlag` / `lockedMessage`), **टाउन ऑडिट** और `bundle inspect` के माध्यम से अप्रप्य कमरों या सॉफ्ट-लॉक को स्थिर रूप से पकड़ें, बंडलों, वेब प्लेयर और इंजन पैक में `--commercial-only` / `--strip-nc` SPDX लाइसेंस गेट लागू करें, या ओपन-सोर्स विश्व मॉडल (`Zing-0.5` / `Iris-5B`) और `@ai-rpg-engine/sidecar` प्ले मोड को स्ट्रीम करें।

---

## त्वरित शुरुआत (`$0.00` स्थानीय स्टूडियो, बेकिंग, प्लेयर और इंजन निर्यात)

**Node.js `>= 22.0.0`** की आवश्यकता है (लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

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

### पूर्ण CLI सतह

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

### स्रोत से बनाएं, सत्यापित करें और ऑडिट करें

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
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

- **स्पर्श किया गया डेटा बनाम अपरिवर्तित डेटा:** उपयोगकर्ता-लिखित विश्व JSON, JPEG एंकर, अपलोड किए गए `.spz` (`96 MiB` कैप), और स्ट्रीम किए गए `.ply` कमरे स्प्लेट (`256 MiB` प्रगतिशील-स्लैब बाइनरी-LE कैप, `32 MiB` ASCII कैप, `16 KiB` हेडर स्कैन बाउंड, सिंगल-फ़्लाइट म्यूटेक्स, `30 s` स्ट्रीम टाइमआउट), COLMAP पोज़ फ़ाइलें (`16 MiB` कैप), `.cwbundle.tgz` अभिलेखागार (`256 MiB` gzip-बॉम्ब कैप, केवल-नियमित-फ़ाइल टार गार्ड, SHA-256 सत्यापन), स्थिर वेब प्लेयर और मल्टी-इंजन निर्यात (केवल-लेखन PKZIP, शून्य ZIP पार्सर सतह), और `--data-dir` या स्पष्ट निर्यात पथ के अंदर स्थानीय खर्च/सत्र लेज़र। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम और केवल-CLI बेकर अलगाव:** सख्ती से `127.0.0.1` तक सीमित है जब तक कि `--allow-non-loopback` प्रदान नहीं किया जाता है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`)। `src/server/bake-runner.ts` को विशेष रूप से `src/server/cli.ts` द्वारा आयात किया जाता है (`studio-server.ts` से शून्य पारगमन आयात), प्रमुख `-` झंडे और प्रतीकात्मक लिंक को अस्वीकार करता है, `realpathSync` + निष्पादन योग्य बेसनेम अनुमत सूचियों को लागू करता है, `shell: false` के साथ चलता है, `PYTHONNOUSERSITE=1` सेट करता है, और चाइल्ड वातावरण से सभी परिवेश टोकन को हटा देता है। स्टूडियो `resolveContainedPath()` (`path.relative` + `fs.realpathSync`) को लागू करता है, `/export/engine.zip` पर एनम-अनुमत सूची केवल-पढ़ने योग्य RAM स्ट्रीमिंग, अनुमत साइडकार env + `__proto__` अवरुद्ध + एलएसपी फ्रेम कैप, समय-सुरक्षित SHA-256 सीएसआरएफ + सख्त सीएसपी (`z.config({ jitless: true })`), और ज़ोड-बाउंड `WalkGrid` आरएलई पेलोड। `play` सर्वर स्टार्टअप-प्रीलोडेड अनुमत सूची और घोषित परियोजना एंकर से `dist/player/` परोसता है (`0` CodeQL अलर्ट, `405` परिवर्तनों पर)।
- **नेटवर्क आउटगोइंग और खर्च सीमाएं:** डिफ़ॉल्ट रूप से आउटबाउंड कॉल अक्षम हैं; वैकल्पिक `genie-4` क्लाउड बर्स्ट के लिए `GEMINI_API_KEY` और लगातार `SpendGuard` सीमाओं की आवश्यकता होती है।

| विश्वास और सत्यापन नियंत्रण | v0.7.0 स्थिति | सत्यापन |
|---|---|---|
| OpenSSF स्कोरकार्ड और सर्वोत्तम अभ्यास | 8.2 / 10 · 191% | ग्रेड बी स्कोरकार्ड (हस्ताक्षरित-रिलीज़ 9, फज़िंग, पिन किए गए-निर्भरताएं, कमजोरियां, SAST, CI-परीक्षण, पैकेजिंग 10/10); 100% पासिंग और 91% सिल्वर पर सर्वोत्तम अभ्यास #17933। |
| स्थैतिक विश्लेषण (CodeQL) | 0 खुले अलर्ट | सर्वर, क्लाइंट, प्लेयर, स्ट्रीमिंग इनजेस्टर, COLMAP गेट, CLI बेकर और इंजन निर्यात में शून्य खुले अलर्ट |
| स्वचालित इकाई, गणित और एकीकरण परीक्षण | पासिंग (195/195) | 37 विटेस्ट सूट स्ट्रीमिंग .ply इनजेस्ट, captureEnvelope, COLMAP स्वास्थ्य, CLI बेकर अलगाव, WalkGrid, glTF 2.0 लेखक, 4 इंजन लक्ष्य + रनटाइम ग्लू और सैंडबॉक्स नियंत्रण को कवर करते हैं। |
| प्रॉपर्टी-आधारित फज़िंग | पासिंग (9 सूट) | प्रत्यक्ष फास्ट-चेक सूट WalkGrid RLE, कोडेक, परिवर्तन, पहुंच, टार, ज़िप, पथ और साइडकार RPC को कवर करते हैं। |
| V8 कोड कवरेज गेट | >= 90% / 80% | साझा, सर्वर और एडेप्टर कोड पर सख्त सीआई गेट (92.6% स्टेटमेंट, 81.5% शाखाएँ) |
| वास्तविक ब्राउज़र सीएसपी और डब्ल्यूसीएजी 2.1 एए | 0 उल्लंघन (23 ऑडिट) | हेडलेस क्रोमियम और एक्स-कोर, स्टूडियो, सीओएलएमएपी पोज़ इम्पोर्ट, WalkGrid, एटमॉस्फेयर, इंजन एक्सपोर्ट मोडल, सबपाथ प्लेयर और लाइव 3-रूम डेमो में |
| पुनरुत्पादनीय बिल्ड समानता | REPRODUCIBLE_BUILD_OK | क्लाइंट, प्लेयर, सर्वर और एनपीएम पैक आउटपुट में क्रॉस-प्लेटफ़ॉर्म बिल्ड सत्यापन |
| निर्भरताएँ, एसएएसटी और प्रमाणन | 0 सीवीई + अपरिवर्तनीय | रूट और साइट एनपीएम ऑडिट साफ़, ESLint + एसपीडीएक्स हेडर, नोड 24 ओआईडीसी, CycloneDX एसबीओएम, सिगस्टोर और GitHub अपरिवर्तनीय रिलीज़ |
| मल्टी-ऑर्ग OpenSSF गोल्ड आइटम | खुला माइलस्टोन | एकल मेंटेनर संगठन (बस फैक्टर 1); मल्टी-मेंटेनर पथ GOVERNANCE.md में प्रलेखित |

किसी भी रिलीज़ को स्वतंत्र रूप से सत्यापित करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.7.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

सुरक्षा कमजोरियों की निजी तौर पर रिपोर्ट करें [GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से या [SECURITY.md](SECURITY.md) देखें।

---

## दस्तावेज़

- **[लाइव इंटरैक्टिव 3डीजीएस डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** · **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, स्थानीय अपाचे-2.0 रूम बेकिंग, मल्टी-इंजन एक्सपोर्ट गाइड (गॉडोट 4 · यूनिटी 6 · UE5 · glTF), सीएलआई/प्रोटोकॉल संदर्भ, आर्किटेक्चर और सुरक्षा और विश्वास मैट्रिक्स
- **[गवर्नेंस](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[योगदान गाइड](CONTRIBUTING.md)** · **[आचार संहिता](CODE_OF_CONDUCT.md)** · **[चेंजलॉग](CHANGELOG.md)**

---

## लाइसेंस

एमआईटी — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
