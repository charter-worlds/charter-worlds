<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

किसी भी वास्तविक दुनिया के 3D गॉसियन स्प्लेटिंग स्कैन (`.spz` / `.ply`) को आयात करें, 60 FPS पर `$0.00` स्थानीय-प्रथम WCAG 2.1 AA स्टूडियो (`127.0.0.1:4310`) में गैर-विनाशकारी रूप से स्तर और ग्रेड करें, छत-प्रतिरोधी 10 सेमी चलने योग्य टकराव (`WalkGrid` + बाइनरी glTF 2.0 `room.collision.glb`) निकालें, 3D दरवाजे के पोर्टल के साथ कमरों को जोड़ें और एक निश्चित **टाउन ऑडिट** द्वारा जांचे गए निरीक्षण योग्य हॉटस्पॉट, शून्य-रिएक्ट `26.0 kB` स्टैंडअलोन वेब प्लेयर प्रकाशित करें, या **Godot 4, Unity 6, Unreal Engine 5, और glTF 2.0 (`KHR_gaussian_splatting`)** के लिए 1-क्लिक सह-पंजीकृत पैक निर्यात करें। सीधे अपने ब्राउज़र में **[लाइव 3-रूम इंटरैक्टिव डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** आज़माएं।

---

## मुख्य क्षमताएं

- **चलने योग्य ज्यामिति (`WalkGrid` + `room.collision.glb`):** स्टूडियो 2D ब्लॉकर/ब्रिज ओवरराइड के साथ मनमानी 3DGS क्लाउड से छत-प्रतिरोधी 10 सेमी 2.5D चलने योग्य ऊंचाई क्षेत्र निकालें, वेब प्लेयर में सुचारू स्लाइडिंग-कैप्सूल दीवार टकराव और सीढ़ी चढ़ना, और नियतात्मक बाइनरी glTF 2.0 `room.collision.glb` मेश (`CW_Floor_Nav`, अंदर की ओर `CW_Wall_Collider`, साथ में एम्बेडेड `CW_Spawn`, `CW_Entry_*`, `CW_Portal_*`, और `CW_Hotspot_*` स्थानिक मार्कर)।
- **1-क्लिक मल्टी-इंजन निर्यात (`Web · Godot 4 · Unity 6 · UE5 · glTF`):** `charter-worlds export engine <project> --target <godot|unity|ue5|gltf>` चलाएं (या सीधे स्टूडियो से निर्यात करें) ताकि SH0-ईमानदार सामान्यीकृत स्प्लेट (`.spz` v3 रूबी मीटर में, विहित COLMAP `.ply` आरडीएफ मीटर में, या मान्य क्रोनोस `KHR_gaussian_splatting` `.splat.glb` `COLOR_0` फॉलबैक के साथ) को सह-पंजीकृत `room.collision.glb`, `world.cw.json` (`bakedCentroidRub`, ध्वनिकी, वातावरण, स्पॉन, पोर्टल, हॉटस्पॉट) के साथ जोड़ा जा सके, शून्य तीसरे पक्ष के प्लगइन निर्भरताओं के साथ संकलित-सुरक्षित इंजन ग्लू स्क्रिप्ट, और संक्षिप्त `IMPORT.md` मार्गदर्शिकाएं।
- **शेडर डेप्थ फॉग, ग्रेडिंग, AABB क्रॉप और स्कैन सामान्यीकरण:** गैर-विनाशकारी `opengl-y-up`, `opencv-y-down`, और `z-up` समन्वय प्रीसेट, नियांटिक SPZ `FLAG_ANTIALIASED` मिप-स्प्लेटिंग अल्फा मुआवजा, प्रीमल्टीप्लाइड-अल्फा-सुरक्षित एक्सपोजर, आरजीबी टिंट, घातीय गहराई फॉग, विश्व-स्थान AABB फ्लोटर क्रॉप बॉक्स, कठोर पोर्टल/हॉटस्पॉट सह-परिवर्तन, और `[Auto-Center & Floor]`।
- **इमर्सिव `26.0 kB` शून्य-रिएक्ट स्टैंडअलोन वेब प्लेयर (`init --demo`, `play`, `export player`):** किसी भी शहर को GitHub पेजों या एक itch.io `.zip` (केवल-लेखन PKZIP) में WalkGrid दीवार रोकथाम, सूक्ष्म कमरे की गहराई फॉग, XSS-सुरक्षित लोर कार्ड, `Clues X/Y` काउंटर, फॉग-ऑफ-वार SVG टाउन मैप (`M`), वैकल्पिक FPS पॉइंटर-लॉक (`L`) + रेटिकल `[E]`, `64k`/`262k`/`524k` गुणवत्ता प्रीसेट, अनुमत `#room=<id>` डीप-लिंक, ध्वनिक कमरे फोले, शून्य वेब स्टोरेज, और 2D एंकर फॉलबैक के साथ निर्यात करें।
- **3D दरवाजे, हॉटस्पॉट, फिक्सपॉइंट टाउन ऑडिट और पोर्टेबल बंडल:** वायर डिस्कवरी फ्लैग (`setsFlag` / `requiresFlag` / `lockedMessage`), **टाउन ऑडिट** और `bundle inspect` के माध्यम से स्थिर रूप से दुर्गम कमरों या सॉफ्ट-लॉक को पकड़ें, बंडलों, वेब प्लेयर और इंजन पैक में `--commercial-only` / `--strip-nc` SPDX लाइसेंस गेट लागू करें, या ओपन-सोर्स विश्व मॉडल (`Zing-0.5` / `Iris-5B`) और `@ai-rpg-engine/sidecar` प्ले मोड को स्ट्रीम करें।

---

## त्वरित शुरुआत (`$0.00` स्थानीय स्टूडियो, प्लेयर और मल्टी-इंजन निर्यात)

**Node.js `>= 22.0.0`** की आवश्यकता है (लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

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

### पूर्ण CLI सतह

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

## सुरक्षा, खतरा मॉडल और विश्वास मैट्रिक्स

- **स्पर्श किया गया डेटा बनाम अपरिवर्तित डेटा:** उपयोगकर्ता द्वारा बनाए गए विश्व JSON, JPEG एंकर, अपलोड किए गए `.spz`/`.ply` कमरे स्प्लेट (`96 MiB` / `10M` गॉसियन कैप), `.cwbundle.tgz` अभिलेखागार (`256 MiB` gzip-बम कैप, केवल-नियमित-फ़ाइल टार गार्ड, SHA-256 सत्यापन), स्थिर वेब प्लेयर और मल्टी-इंजन निर्यात (केवल-लेखन PKZIP, शून्य ZIP पार्सर सतह), और स्थानीय व्यय/सत्र लेज़र को सख्ती से `--data-dir` या स्पष्ट निर्यात पथ के अंदर संग्रहीत करता है। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम:** जब तक `--allow-non-loopback` प्रदान नहीं किया जाता है, तब तक सख्ती से `127.0.0.1` से बंधा रहता है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`)। स्टूडियो `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), `/export/engine.zip` पर एनम-अनुमत केवल-पढ़ने योग्य RAM स्ट्रीमिंग, अनुमत सबप्रोसेस एनवी + `__proto__` अवरोधन + एलएसपी फ्रेम कैप, समय-सुरक्षित SHA-256 सीएसआरएफ + सख्त सीएसपी (`z.config({ jitless: true })`), और ज़ोड-बाउंड `WalkGrid` आरएलई पेलोड को लागू करता है। `play` सर्वर स्टार्टअप-प्रीलोडेड अनुमत सूची और घोषित परियोजना एंकर से `dist/player/` परोसता है (`0` CodeQL अलर्ट, `405` परिवर्तनों पर)।
- **नेटवर्क आउटगोइंग और व्यय सीमा:** डिफ़ॉल्ट रूप से आउटबाउंड कॉल अक्षम हैं; वैकल्पिक `genie-4` क्लाउड बर्स्ट के लिए `GEMINI_API_KEY` और लगातार `SpendGuard` सीमाओं की आवश्यकता होती है।

| विश्वास और सत्यापन नियंत्रण | v0.6.0 स्थिति | सत्यापन |
|---|---|---|
| OpenSSF स्कोरकार्ड और सर्वोत्तम अभ्यास | 8.2 / 10 · 191% | ग्रेड बी स्कोरकार्ड (साइन किए गए रिलीज़ 9, फज़िंग, पिन किए गए-निर्भरताएं, कमजोरियां, SAST, CI-परीक्षण, पैकेजिंग 10/10); सर्वोत्तम अभ्यास #17933 100% पासिंग और 91% सिल्वर पर। |
| स्थैतिक विश्लेषण (CodeQL) | 0 खुले अलर्ट | सर्वर, क्लाइंट, प्लेयर, बेकर और इंजन निर्यात में शून्य खुले अलर्ट |
| स्वचालित इकाई, गणित और एकीकरण परीक्षण | पासिंग (169/169) | 33 विटेस्ट सूट WalkGrid निष्कर्षण, glTF 2.0 लेखक, सहसंबंध अपरिवर्तनशीलता, 4 इंजन लक्ष्य और सैंडबॉक्स नियंत्रण को कवर करते हैं। |
| गुण-आधारित फज़िंग | पासिंग (8 सूट) | प्रत्यक्ष फास्ट-चेक सूट WalkGrid आरएलई, कोडेक, परिवर्तन, पहुंच, टार, ज़िप, पथ और साइडकार आरपीसी को कवर करते हैं। |
| V8 कोड कवरेज गेट | >= 90% / 80% | कठोर CI गेट (94.4% कथन, 83.7% शाखाएं) साझा, सर्वर और एडाप्टर कोड पर। |
| वास्तविक ब्राउज़र CSP और WCAG 2.1 AA | 0 उल्लंघन (21 ऑडिट) | हेडलेस क्रोमियम और एक्स-कोर स्टूडियो, WalkGrid, एटमॉस्फेयर, इंजन निर्यात मोडल, सबपाथ प्लेयर और लाइव 3-रूम डेमो में। |
| पुनरुत्पादनीय निर्माण समानता | REPRODUCIBLE_BUILD_OK | क्लाइंट, प्लेयर, सर्वर और एनपीएम पैक आउटपुट में क्रॉस-प्लेटफ़ॉर्म निर्माण सत्यापन |
| निर्भरताएं, SAST और प्रमाणन | 0 CVE + अपरिवर्तनीय | रूट और साइट एनपीएम ऑडिट साफ़, ESLint + SPDX हेडर, नोड 24 ओआईडीसी, CycloneDX एसबीओएम, सिगस्टोर और GitHub अपरिवर्तनीय रिलीज़ |
| मल्टी-ऑर्ग OpenSSF गोल्ड आइटम | खुला मील का पत्थर | एकल रखरखावकर्ता संगठन (बस कारक 1); बहु-रखरखावकर्ता पथ GOVERNANCE.md में प्रलेखित है। |

किसी भी रिलीज़ को स्वतंत्र रूप से सत्यापित करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.6.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

सुरक्षा संबंधी कमजोरियों की निजी तौर पर [GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से रिपोर्ट करें या [SECURITY.md](SECURITY.md) देखें।

---

## दस्तावेज़

- **[लाइव इंटरैक्टिव 3DGS डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** · **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, मल्टी-इंजन एक्सपोर्ट गाइड (गॉडोट 4 · यूनिटी 6 · UE5 · glTF), CLI/प्रोटोकॉल संदर्भ, आर्किटेक्चर, और सुरक्षा और विश्वास मैट्रिक्स
- **[गवर्नेंस](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[योगदान मार्गदर्शिका](CONTRIBUTING.md)** · **[आचरण संहिता](CODE_OF_CONDUCT.md)** · **[परिवर्तन लॉग](CHANGELOG.md)**

---

## लाइसेंस

एमआईटी — [लाइसेंस](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
