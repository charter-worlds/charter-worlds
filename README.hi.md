<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, align and connect rooms with walkable 3D doorway portals, publish a <code>19 KB</code> standalone Web Player for GitHub Pages or itch.io, and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

किसी भी वास्तविक दुनिया के 3डी गॉसियन स्प्लेटिंग स्कैन (`.spz` / `.ply`) को आयात करें, इसे 60 एफपीएस पर गैर-विनाशकारी तरीके से समायोजित और स्केल करें, और इसे `$0.00` स्थानीय-प्रथम डब्ल्यूसीएजी 2.1 एए स्टूडियो (`127.0.0.1:4310`) में रखें, कमरों के बीच चलने योग्य 3डी द्वार पोर्टल स्थापित करें, एक शून्य-रिएक्ट `19 KB` स्टैंडअलोन वेब प्लेयर प्रकाशित करें (स्थानीय रूप से `charter-worlds play` के माध्यम से, स्थिर GitHub पृष्ठों के उपपथों के माध्यम से, या एक क्लिक पर itch.io `.zip` के माध्यम से), SHA-256 सत्यापित `.cwbundle.tgz` शहर के अभिलेखागार को पैकेज करें, या लाइव ओपन-वेट दुनिया मॉडल और `@ai-rpg-engine/sidecar` प्ले मोड चलाएं।

---

## प्रमुख क्षमताएँ

- **यूनिवर्सल 3DGS स्कैन नॉर्मलाइज़ेशन (`SplatTransform` + `FLAG_ANTIALIASED`):** गैर-विनाशकारी `opengl-y-up` (`.SPZ` / स्कैनिवर्स / वर्ल्ड लैब्स), `opencv-y-down` (`.PLY` / COLMAP / PostShot / ब्रश / पॉलीकैम), और `z-up` (ब्लेंडर / नर्फस्टूडियो) निर्देशांक प्रीसेट, जिसमें लाइव 60 FPS पिच/याव/रोल/स्केल/ऑफसेट स्लाइडर, नियांटिक SPZ `FLAG_ANTIALIASED` मिप-स्प्लैटिंग अल्फा क्षतिपूर्ति, कठोर `ΔM` सह-परिवर्तन शामिल है, जो रखे गए दरवाजों को ज्यामिति से लॉक रखता है, और फ्लोटर-प्रतिरोधी `[Auto-Center & Floor]`।
- **इन-वर्ल्ड 3D डोरवे पोर्टल और मल्टी-रूम 60-120 FPS WebGL2:** ऑफ-मेन-थ्रेड मॉड्यूल वेब वर्कर (`splat-decode.worker.ts`) जिसमें एकीकृत `O(N)` `256`-बिन ओपेसिटी डेसीमेशन (`4.05M` गॉसियन → `262,144` स्प्लैट्स), 3-रूम / `<= 36 MiB` सीपीयू एलआरयू कैश, 1-नेबर प्रीफ़ेच, दिशात्मक `entryPoses[fromRoomId]`, और प्रति-रूम `portalAnchors[exitId]` ज़ीरो-रिएक्ट `PortalOverlayController` के माध्यम से प्रक्षेपित, जिसमें `PortalTriggerGuard` स्थानिक हिस्टेरेसिस और सुचारू थ्रेशोल्ड संक्रमण शामिल हैं।
- **ज़ीरो-रिएक्ट स्टैंडअलोन वेब प्लेयर (`play`, `export player`, itch.io `.zip`):** किसी भी शहर को `19 KB` gzip संपीड़ित स्थिर वेब फ़ोल्डर (`base: './'`) या रूट-`index.html` itch.io `.zip` (केवल-लेखन, शून्य-निर्भरता PKZIP) में निर्यात करें, जिसमें एक iframe-फ़ोकसिंग `[ Enter ]` बूट प्लाक, टच ड्रैग-लुक/वॉक, WebAudio फ़ॉली, और बिना बेक किए कमरों के लिए 2D एंकर विगनेट फ़ॉलबैक शामिल है — या किसी भी `.cwbundle.tgz` / स्थानीय शहर को तुरंत `charter-worlds play` के माध्यम से चलाएं।
- **पोर्टेबल `.cwbundle.tgz` टाउन बंडल और SPDX लाइसेंस उत्पत्ति:** नियतात्मक POSIX `ustar` अभिलेखागार, जिनका `tar -tzf` या `charter-worlds bundle inspect` के साथ निरीक्षण किया जा सकता है, प्रति-फ़ाइल SHA-256 सत्यापन, स्टूडियो **टाउन ऑडिट** ड्रॉअर, ईमानदार `NC — Non-Commercial` / `Commercial OK` बैज, और दोनों बंडलों और वेब प्लेयर निर्यात में `--commercial-only` / `--strip-nc` प्रवर्तन।
- **ओपन-सोर्स वर्ल्ड मॉडल, 4-टियर हाइब्रिड एंकर और `@ai-rpg-engine/sidecar` प्ले मोड:** लूपबैक `ws://127.0.0.1:8090` पर अपाचे-2.0 `Zing-0.5` या `Iris-5B` स्ट्रीम करें (या `$0/s` ऑफ़लाइन स्टब के साथ पूर्वाभ्यास करें और `SpendGuard`-सीमित `genie-4` में शामिल हों), `<= 44 KB` 16:9 JPEG एंकर पिन करें, गैर-विनाशकारी रूप से `.wfproject.json` आयात करें, और मानकीकृत `sha256:` सामग्री पैकों के साथ नियतात्मक `@ai-rpg-engine/sidecar` आरपीजी सत्र चलाएं।

---

## त्वरित शुरुआत (`$0.00` लोकल स्टूडियो और प्लेयर)

इसके लिए **नोड.जेएस `>= 22.0.0`** की आवश्यकता है (इसे लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

```bash
# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-worlds

# Play a town or .cwbundle.tgz in zero-chrome read-only Player Mode
charter-worlds play chapel-threshold --data-dir ./my-worlds
charter-worlds play ./chapel-threshold.cwbundle.tgz

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player chapel-threshold --out ./dist-player --zip ./chapel-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, SHA-256 digests, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### पूर्ण कमांड लाइन इंटरफ़ेस

```text
Usage:
  charter-worlds [options]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

### स्रोत से ही निर्माण, सत्यापन और ऑडिट करें।

```bash
git clone https://github.com/charter-worlds/charter-worlds.git
cd charter-worlds
npm ci
npm run verify
npm run test:coverage
node scripts/verify-reproducible-build.mjs
```

---

## वैकल्पिक ओपन-सोर्स जीपीयू वर्कर (`ws://127.0.0.1:8090`)

स्थानीय RTX 5090/CUDA GPU या कोलैब SSH टनल के लिए (`Python >= 3.11`):

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

स्टूडियो के अंदर शीर्ष पट्टी में दिए गए **वर्कर प्रोब** (`GET /api/worker/probe`) का उपयोग करके सक्रिय जीपीयू स्थिति में व्यवधान डाले बिना `worker.hello` क्षमताओं का निरीक्षण करें।

---

## सुरक्षा, खतरे का मॉडल और विश्वास मैट्रिक्स।

- **उपयोग किए गए डेटा बनाम अप्रयुक्त डेटा:** उपयोगकर्ता द्वारा बनाए गए विश्व JSON, JPEG एंकर, अपलोड किए गए `.spz`/`.ply` रूम स्प्लैट्स (`96 MiB` / `10M` गॉसियन कैप), `.cwbundle.tgz` अभिलेखागार (`256 MiB` gzip-बॉम्ब कैप, केवल नियमित-फ़ाइल टार गार्ड, SHA-256 सत्यापन), स्थिर वेब प्लेयर निर्यात (केवल-लेखन PKZIP, शून्य ZIP पार्सर सतह), और स्थानीय व्यय/सत्र लेज़र को सख्ती से `--data-dir` / स्पष्ट निर्यात लक्ष्यों के भीतर संग्रहीत करता है। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम:** जब तक `--allow-non-loopback` प्रदान नहीं किया जाता (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`), तब तक सख्ती से `127.0.0.1` से बंधा रहता है। स्टूडियो `resolveContainedPath()` (`path.relative` + `fs.realpathSync`) का उपयोग करता है, अनुमत `buildSafeSubprocessEnv()` + `__proto__` अवरोधन + `8 KiB`/`16 MiB` एलएसपी कैप, और समय-सुरक्षित SHA-256 सीएसआरएफ + सख्त सीएसपी (`z.config({ jitless: true })`)। `play` सर्वर स्टार्टअप-प्रीलोडेड अनुमत सूची `Map` से और घोषित परियोजना एंकर से `dist/player/` प्रदान करता है (`0` CodeQL अलर्ट, `405` परिवर्तनों पर)।
- **नेटवर्क आउटगोइंग और व्यय सीमाएँ:** डिफ़ॉल्ट रूप से आउटबाउंड कॉल अक्षम हैं; वैकल्पिक `genie-4` क्लाउड बर्स्ट के लिए `GEMINI_API_KEY` और स्थायी `SpendGuard` सीमाओं की आवश्यकता होती है।

| विश्वास और सत्यापन नियंत्रण | `v0.4.0` स्थिति | सत्यापन |
|---|---|---|
| **OpenSSF स्कोरकार्ड और सर्वोत्तम अभ्यास** | **`8.1 / 10`** · **`189%`** | ग्रेड बी स्कोरकार्ड (`Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` उत्तीर्ण / `89%` रजत / `74%` स्वर्ण |
| **रनटाइम-सैंडबॉक्स और रिसाव परीक्षण** | पास करना (`118/118`) | `test/security-and-leaks.test.ts`, `test/tar-bundle.test.ts`, `test/player-export-and-zip.test.ts` (वास्तविक `tar` + पायथन `zipfile`) |
| **Property-based fuzzing** | सफलतापूर्वक परीक्षण (`6` परीक्षणों में) | सीधे `fast-check` सुइट्स (`test/fuzz/*.fuzz.test.ts` + साप्ताहिक `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | कठोर सीआई गेट (`93.5%` कथन/`82.3%` शाखाएँ) `src/{shared,server,adapters}/**/*.ts` पर। |
| वास्तविक ब्राउज़र सामग्री सुरक्षा नीति और वेब सामग्री अभिगम्यता दिशानिर्देश 2.1 एए | `0` उल्लंघन (`14` ऑडिट) | हेडलेस क्रोमियम + स्टूडियो, 3डी पोर्टल और गैर-रूट सबपाथ `/demo-town/index.html` में स्टैटिक प्लेयर के लिए `@axe-core/playwright`। |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs`, `dist/client`, `dist/player`, `dist/server` और `npm pack` में |
| **निर्भरताएँ, स्थैतिक विश्लेषण और प्रमाणीकरण** | `0` CVE + Sigstore | `npm audit` (रूट + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` + एटॉमिक इम्यूटेबल रिलीज़ प्रवाह |
| **कई संगठनों से संबंधित OpenSSF गोल्ड आइटम** | महत्वपूर्ण पड़ाव | एकल अनुरक्षक संगठन (`bus factor = 1`); बहु-अनुरक्षक पथ [GOVERNANCE.md](GOVERNANCE.md) में स्पष्ट रूप से बताया गया है। |

किसी भी रिलीज़ की स्वतंत्र रूप से पुष्टि करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.4.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

सुरक्षा संबंधी कमजोरियों की जानकारी गोपनीय रूप से [GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से दें या [SECURITY.md](SECURITY.md) देखें।

---

## दस्तावेज़ीकरण

- **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, सीएलआई/प्रोटोकॉल संदर्भ, आर्किटेक्चर, और सुरक्षा और विश्वास मैट्रिक्स
- **[शासन](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[योगदान मार्गदर्शिका](CONTRIBUTING.md)** · **[आचरण संहिता](CODE_OF_CONDUCT.md)** · **[परिवर्तन लॉग](CHANGELOG.md)**

---

## लाइसेंस

MIT — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
