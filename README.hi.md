<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — open-source world models first, 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>) rooms, a swappable cloud option, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

जुड़े हुए कमरों, सड़कों, क्षेत्रों, कलाकारों और कारण-आधारित नियमों को `$0.00` स्थानीय-प्रथम स्टूडियो (`127.0.0.1:4310`) में डिज़ाइन करें, `<= 44 KB` 16:9 JPEG दृश्य एंकरों को बार-बार देखने के लिए पिन करें, `.spz`/`.ply` 3D गॉसियन स्प्लेट कमरों को स्थानीय रूप से `60–120 FPS` पर या एक एकीकृत बाइनरी WebSocket चरण पर लाइव दुनिया के मॉडल को स्ट्रीम करें, और `@ai-rpg-engine/sidecar` के लिए मानक `sha256:` सामग्री पैक निर्यात करें।

---

## मुख्य क्षमताएं

- **बेक्ड 3DGS रूम व्यूअर (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** शून्य-निर्भरता ब्राउज़र और नोड कोडेक (`charter-worlds/splat-codec`) मानक 3DGS `.ply` (`binary_little_endian` / `ascii`) और gzip-संपीड़ित Niantic/Scaniverse `NGSP` `.spz` (`v1`/`v2`/`v3`, जिसमें v3 सबसे छोटे तीन चतुर्भुज अनपैकिंग शामिल हैं) को डिकोड करता है। `O(N)` `256`-बिन अस्पष्टता हिस्टोग्राम डिसीमेशन का उपयोग `4.05M`-गॉसियन FlashWorld `.spz` क्लाउड (`63–64 MiB`) को `262,144` क्रमबद्ध स्प्लेट में `~1.3 s` में लोड करने के लिए करता है, ताकि `#version 300 es` इंस्टेंस्ड EWA वॉकथ्रू (`WASD`, पॉइंटर-लॉक/ड्रैग लुक, `KeyR` स्पॉन रीसेट, संपादन योग्य `moveRadiusMeters` क्लैंप, `1`-क्लिक सिंथेटिक गोथिक चैपल `.ply` फिक्स्चर, WebGL2 `Pin Frame (<= 44 KB)`, `sourceAnchorSha256` पुरानी जानकारी का पता लगाना, और `/api/projects/:id/rooms/:roomId/splat` `GET`/`POST`/`DELETE`) किया जा सके।
- **ओपन-सोर्स वर्ल्ड मॉडल फर्स्ट (`$0/s`):** लूपबैक WebSocket (`ws://127.0.0.1:8090`) पर Apache-2.0 ओपन-वेट मॉडल (`seedleap/zing-0.5` `832×480` पर, मध्य-स्ट्रीम टेक्स्ट स्टीयरिंग के साथ, या `acvlab/ABot-World-0-5-5B-Iris` `1280×704` पर) स्ट्रीम करें, या अंतर्निहित **ऑफलाइन स्टब** (`$0.00/s`) के साथ ऑफ़लाइन अभ्यास करें।
- **4-स्तरीय हाइब्रिड दृश्य एंकर (`<= 44 KB`):** `44,000`-बाइट लिफाफे के नीचे सर्वर-साइड `sharp` संपीड़न का उपयोग करके कमरे के प्रवेश छवियों को नियतात्मक रूप से हल करें (`variant-directional` > `variant-state` > `entry-directional` > `$0` शून्य-घोस्ट `architectural` > `canonical`)।
- **एकीकृत बाइनरी WS चरण (`/api/stage`):** एक वायर प्रोटोकॉल (`0x01` JPEG फ्रेम, `0x02` वैकल्पिक 48 kHz Int16 PCM ऑडियो, JSON नियंत्रण प्लेन) जो **ऑफलाइन स्टब**, **ओपन-सोर्स वर्कर** और **जेनी 4 क्लाउड** (`opt-in`, `SpendGuard` संरक्षित) में साझा किया जाता है।
- **फेज 2 `@ai-rpg-engine/sidecar` लाइव प्ले मोड:** मानक `sha256:` मेनिफेस्ट के साथ `@ai-rpg-engine/content-schema` `4.5.0` पैक निर्यात करता है, बाइट-सटीक एलएसपी `Content-Length` stdio JSON-RPC (`submitAction` सख्त 5-कुंजी स्कीमा) चलाता है, आंतरिक `*-tick` क्रियाओं को फ़िल्टर करता है, और आरपीजी टर्न को बेक्ड 3DGS या लाइव स्ट्रीम चरणों के साथ कूलडाउन-गेटेड (`2.0 s`) चरण आवेगों में अनुवाद करता है।
- **ट्रैक बी RTX 5090 / कोलाब मूल्यांकन (`bench/colab/`):** 5-गेट CV मूल्यांकनकर्ता (`metrics_cv.py`), SM120 FP8 FFN परिमाणीकरण + टाइल्ड/चंक `Wan2.2` VAE डिकोड (`zing_optim.py`, चरम VRAM `21.2–23.3 GiB`), कम-RAM `Iris-5B` चरणबद्ध लोडर, स्थानीय FlashWorld 24-व्यू 3DGS `.spz` बेकिंग (`gpu_flashworld.py`, `21.6–29.4 s` प्रति कमरा RTX 5090 पर `25.6 GiB` चरम VRAM पर), और 2-सेकंड `vitals_monitor.py` सॉफ्ट-एबॉर्ट गार्ड।
- **गैर-विनाशकारी `world-forge` आयात:** आइडेंपोटेंट `.wfproject.json` आयात जो पिन किए गए एंकर और कस्टम रूम प्रॉम्प्ट को `sourceHash` + `lockOverride` के माध्यम से संरक्षित करता है।

---

## त्वरित शुरुआत (`$0.00` स्थानीय स्टूडियो)

### `npx` या ग्लोबल CLI के माध्यम से चलाएं

इसके लिए **Node.js `>= 22.0.0`** की आवश्यकता है (लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

```bash
npx charter-worlds --data-dir ./my-worlds
```

या इसे वैश्विक रूप से स्थापित करें:

```bash
npm install -g charter-worlds
charter-worlds --port 4310 --data-dir ./my-worlds
```

`Chapel Threshold` (`chiaroscuro-oil-impasto`) और `Harbor Crossing` (`storybook-gouache`) को बनाने, कमरों का निरीक्षण करने और प्ले मोड में प्रवेश करने के लिए **`http://127.0.0.1:4310`** खोलें।

### CLI विकल्प

```text
charter-worlds [options]

  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
  --host <addr>            Bind address (default: 127.0.0.1 or $CHARTER_STUDIO_HOST)
  --allow-non-loopback     Explicitly permit binding outside 127.0.0.1/localhost/::1
  --data-dir <dir>         Directory for worlds and spend ledger (default: ./data or $CHARTER_DATA_DIR)
  --log-level <level>      Log verbosity: silent|normal|verbose|debug (default: normal)
  --debug                  Include redacted stack traces on fatal errors
  -V, --version            Show version and exit
  -h, --help               Show this help message and exit
```

### स्रोत से बनाएं और सत्यापित करें

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm start
```

---

## वैकल्पिक ओपन-सोर्स GPU वर्कर (`ws://127.0.0.1:8090`)

स्थानीय RTX 5090 / CUDA GPU या कोलाब SSH टनल (`Python >= 3.11`) के लिए:

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

स्टूडियो के अंदर शीर्ष बार **वर्कर प्रोब** (`GET /api/worker/probe`) का उपयोग करके सक्रिय GPU स्थिति को बाधित किए बिना `worker.hello` क्षमताओं का निरीक्षण करें।

---

## सुरक्षा और खतरे का मॉडल

- **स्पर्श किया गया डेटा बनाम गैर-स्पर्श किया गया डेटा:** उपयोगकर्ता द्वारा बनाए गए विश्व JSON, JPEG एंकर, अपलोड किए गए `.spz`/`.ply` रूम स्प्लेट (`96 MiB` / `10M` गॉसियन कैप जिसमें मैजिक-हेडर सत्यापन और `3x` gzip डिकंप्रेशन बाध्य है), और स्थानीय खर्च/सत्र लेज़र को सख्ती से `--data-dir` (`./data` डिफ़ॉल्ट रूप से) के अंदर संग्रहीत करता है। यह एनालिटिक्स, उपयोग मेट्रिक्स या टेलीमेट्री (`zero telemetry`) एकत्र नहीं करता है।
- **डिफ़ॉल्ट रूप से लूपबैक अलगाव:** सर्वर `127.0.0.1:4310` पर बाध्य होता है और गैर-लूपबैक `--host` मानों को अस्वीकार करता है जब तक कि `--allow-non-loopback` स्पष्ट रूप से आपूर्ति नहीं की जाती है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`)।
- **CSRF, उत्पत्ति और बंडल अलगाव:** सभी राज्य-परिवर्तन HTTP मार्गों के लिए प्रति-बूट CSPRNG `X-Charter-Token` हेडर की आवश्यकता होती है; `/api/stage` WebSocket अपग्रेड दोनों टोकन और लूपबैक `Origin` की जांच करते हैं। `tsconfig.client.json` बिल्ड-टाइम पृथक्करण को लागू करता है (`types: []`, `src/server/**` को छोड़कर), जिसे CI में `dist/client` के विरुद्ध सत्यापित किया जाता है।
- **नेटवर्क आउटगोइंग और खर्च सीमाएं:** डिफ़ॉल्ट रूप से आउटबाउंड नेटवर्क कॉल बंद हैं (`Stub` और लूपबैक `:8090` वर्कर)। वैकल्पिक `genie-4` क्लाउड बर्स्ट केवल तभी सक्रिय होते हैं जब `GEMINI_API_KEY` कॉन्फ़िगर किया जाता है और लगातार `SpendGuard` सीमाओं (`src/server/spend-guard.ts`) द्वारा सीमित होते हैं।
- **निजी भेद्यता रिपोर्टिंग:** [GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से मुद्दों की रिपोर्ट करें या [SECURITY.md](SECURITY.md) देखें।

---

## प्रलेखन

- **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, CLI/प्रोटोकॉल संदर्भ, आर्किटेक्चर और सुरक्षा
- **[योगदान मार्गदर्शिका](CONTRIBUTING.md)** · **[परिवर्तन लॉग](CHANGELOG.md)**

---

## लाइसेंस

MIT — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
