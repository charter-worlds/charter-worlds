<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural &amp; 3DGS room studio — import any <code>.spz</code>/<code>.ply</code> scan, place walkable 3D doorways &amp; inspectable hotspots with soft-lock auditing, publish a <code>23.8 kB</code> standalone Web Player (<a href="https://charter-worlds.github.io/charter-worlds/demo/">Try Live Demo →</a>), and run open-source world models or <code>@ai-rpg-engine/sidecar</code> Play Mode.</strong>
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

किसी भी वास्तविक दुनिया के 3D गॉसियन स्प्लेटिंग स्कैन (`.spz` / `.ply`) को आयात करें, 60 एफपीएस पर `$0.00` स्थानीय-प्रथम WCAG 2.1 AA स्टूडियो (`127.0.0.1:4310`) में गैर-विनाशकारी रूप से स्तर और स्केल करें, 3D डोरवे पोर्टल्स के साथ कमरों को जोड़ें और 3D हॉटस्पॉट्स/फ्लैग्स का निरीक्षण करें, जिसकी जांच एक मोनोटोन फिक्सपॉइंट **टाउन ऑडिट** द्वारा की जाती है, शून्य-रिएक्ट `23.8 kB` gzip संपीड़ित स्टैंडअलोन वेब प्लेयर (SVG टाउन मैप, वैकल्पिक एफपीएस पॉइंटर-लॉक, गुणवत्ता प्रीसेट, `#room=` डीप-लिंक्स और ध्वनिक रूम फोली के साथ) प्रकाशित करें, या सीधे अपने ब्राउज़र में **[लाइव 3-रूम इंटरैक्टिव डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** आज़माएँ।

---

## मुख्य क्षमताएँ

- **यूनिवर्सल 3DGS स्कैन सामान्यीकरण (`SplatTransform` + `FLAG_ANTIALIASED`):** गैर-विनाशकारी `opengl-y-up` (`.SPZ` / स्कैनिवर्स / वर्ल्ड लैब्स), `opencv-y-down` (`.PLY` / COLMAP / PostShot / ब्रश / पॉलीकैम), और `z-up` (ब्लेंडर / नर्फस्टूडियो) समन्वय प्रीसेट, लाइव 60 एफपीएस पिच/यॉ/रोल/स्केल/ऑफसेट स्लाइडर के साथ, नियांटिक एसपीजेड `FLAG_ANTIALIASED` मिप-स्प्लेटिंग अल्फा क्षतिपूर्ति, कठोर `ΔM` सह-परिवर्तन, जिससे रखे गए दरवाजों को ज्यामिति से लॉक रखा जा सके, और फ्लोटर-प्रतिरोधी `[Auto-Center & Floor]`।
- **3D डोरवे पोर्टल, इंटरैक्टिव हॉटस्पॉट और फिक्सपॉइंट टाउन ऑडिट:** प्रति-कमरे `portalAnchors[exitId]` और `hotspotAnchors[interactableId]` को 60-120 एफपीएस WebGL2 स्प्लेट (`PortalOverlayController` + `PortalTriggerGuard` हिस्टेरेसिस, लॉक-डोर `1.20 m` डेडबैंड और रेटिकल टाई-ब्रेकिंग के साथ) पर रखें, हल्के बूलियन डिस्कवरी फ्लैग (`setsFlag` / `requiresFlag` / `lockedMessage`) को वायर करें, और संयुक्त मोनोटोन फिक्सपॉइंट ऑडिटिंग (`src/shared/town-audit.ts`, स्टूडियो **टाउन ऑडिट**, और `bundle inspect`) के माध्यम से दुर्गम कमरों, लापता फ्लैग उत्पादकों या गोलाकार सॉफ्ट-लॉक को स्थिर रूप से पकड़ें।
- **इमर्सिव `23.8 kB` शून्य-रिएक्ट स्टैंडअलोन वेब प्लेयर (`init --demo`, `play`, `export player`):** किसी भी शहर को `23.8 kB` gzip संपीड़ित स्थिर फ़ोल्डर (`base: './'`) या रूट-`index.html` itch.io `.zip` (केवल-लेखन PKZIP) में एक्सएसएस-सुरक्षित `textContent`-केवल लोअर कार्ड, `Clues X/Y` डिस्कवरी काउंटर, फॉग-ऑफ-वार एसवीजी टाउन मैप (`M`), वैकल्पिक `[FPS Look (L)]` पॉइंटर-लॉक + केंद्र रेटिकल `[E]`, `64k`/`262k`/`524k` गुणवत्ता प्रीसेट, अनुमत `#room=<id>` डीप-लिंक्स, कमरे के ध्वनिक फोली प्रोफाइल, इन-मेमोरी `[Reset]` (शून्य वेब स्टोरेज), और 2D एंकर फॉलबैक के साथ निर्यात करें - या 3-रूम एमआईटी डेमो को तुरंत `charter-worlds init ./my-world --demo` के साथ बनाएं।
- **पोर्टेबल `.cwbundle.tgz` टाउन बंडल और SPDX लाइसेंस उत्पत्ति:** नियतात्मक POSIX `ustar` अभिलेखागार, जिनका निरीक्षण `tar -tzf` या `charter-worlds bundle inspect` से किया जा सकता है, प्रति-फ़ाइल SHA-256 सत्यापन, स्टूडियो **टाउन ऑडिट** ड्रॉअर, ईमानदार `NC — Non-Commercial` / `Commercial OK` बैज, और दोनों बंडलों और वेब प्लेयर निर्यात में `--commercial-only` / `--strip-nc` प्रवर्तन।
- **ओपन-सोर्स वर्ल्ड मॉडल, 4-स्तरीय हाइब्रिड एंकर और `@ai-rpg-engine/sidecar` प्ले मोड:** लूपबैक `ws://127.0.0.1:8090` पर Apache-2.0 `Zing-0.5` या `Iris-5B` को स्ट्रीम करें (या `$0/s` ऑफ़लाइन स्टब और वैकल्पिक `SpendGuard`-कैप्ड `genie-4` के साथ पूर्वाभ्यास करें), `<= 44 KB` 16:9 जेपीईजी एंकर को पिन करें, `.wfproject.json` को गैर-विनाशकारी रूप से आयात करें, और नियतात्मक `@ai-rpg-engine/sidecar` आरपीजी सत्रों को विहित `sha256:` सामग्री पैकों के साथ चलाएं।

---

## त्वरित शुरुआत (`$0.00` स्थानीय स्टूडियो और प्लेयर)

इसके लिए **Node.js `>= 22.0.0`** की आवश्यकता है (लिनक्स, macOS और विंडोज पर परीक्षण किया गया)।

```bash
# Scaffold the 3-room MIT interactive demo locally ($0, zero external downloads)
npx charter-worlds init ./my-world --demo

# Play the demo immediately in zero-chrome read-only Player Mode
npx charter-worlds play cloister-chapel-demo --data-dir ./my-world

# Start the local authoring Studio (http://127.0.0.1:4310)
npx charter-worlds --data-dir ./my-world

# Export a static Web Player folder + itch.io-ready .zip (commercial-safe)
charter-worlds export player ./my-world --out ./dist-player --zip ./demo-itch.zip --commercial-only --strip-nc

# Inspect a .cwbundle.tgz manifest, reachability audit, and asset licenses
charter-worlds bundle inspect ./chapel-threshold.cwbundle.tgz
```

### पूर्ण CLI सतह

```text
Usage:
  charter-worlds [options]
  charter-worlds init <dir> [--demo] [--force]
  charter-worlds play <bundle.cwbundle.tgz | project-id> [--port <n>] [--host <addr>] [--allow-non-loopback] [--data-dir <dir>]
  charter-worlds export player <project-id | init-dir> [--out <dir>] [--zip <itch.zip>] [--commercial-only] [--strip-nc]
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

- **स्पर्श किया गया डेटा बनाम अपरिवर्तित डेटा:** उपयोगकर्ता द्वारा बनाए गए वर्ल्ड JSON, JPEG एंकर, अपलोड किए गए `.spz`/`.ply` रूम स्प्लेट (`96 MiB` / `10M` गॉसियन कैप), `.cwbundle.tgz` अभिलेखागार (`256 MiB` gzip-बम कैप, केवल-नियमित-फ़ाइल टार गार्ड, SHA-256 सत्यापन), स्थिर वेब प्लेयर निर्यात (केवल-लेखन PKZIP, शून्य ZIP पार्सर सतह), और स्थानीय व्यय/सत्र लेज़र को सख्ती से `--data-dir` / स्पष्ट निर्यात लक्ष्यों के अंदर संग्रहीत करता है। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम:** जब तक `--allow-non-loopback` प्रदान नहीं किया जाता है, तब तक सख्ती से `127.0.0.1` से बंधा रहता है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`)। स्टूडियो `resolveContainedPath()` (`path.relative` + `fs.realpathSync`), अनुमत `buildSafeSubprocessEnv()` + `__proto__` अवरोधन + `8 KiB`/`16 MiB` एलएसपी कैप, और समय-सुरक्षित SHA-256 सीएसआरएफ + सख्त सीएसपी (`z.config({ jitless: true })`) का उपयोग करता है। `play` सर्वर स्टार्टअप-प्रीलोडेड अनुमत सूची `Map` और घोषित प्रोजेक्ट एंकर से ही `dist/player/` परोसता है (`0` CodeQL अलर्ट, `405` परिवर्तनों पर)।
- **नेटवर्क आउटगोइंग और व्यय सीमाएँ:** आउटबाउंड कॉल डिफ़ॉल्ट रूप से अक्षम हैं; वैकल्पिक `genie-4` क्लाउड बर्स्ट के लिए `GEMINI_API_KEY` और लगातार `SpendGuard` सीमाओं की आवश्यकता होती है।

| विश्वास और सत्यापन नियंत्रण | `v0.5.0` स्थिति | सत्यापन |
|---|---|---|
| **OpenSSF स्कोरकार्ड और सर्वोत्तम अभ्यास** | **`8.2 / 10`** · **`191%`** | ग्रेड बी स्कोरकार्ड (`Signed-Releases: 9`, `Fuzzing`/`Pinned-Deps`/`Vulns`/`SAST`/`CI-Tests`/`Packaging`: `10/10`); `#17933` `100%` पासिंग / **`91%` सिल्वर** |
| **Static analysis (CodeQL)** | **`0` खुले अलर्ट** | `js/polynomial-redos` (`slugifyId`) और `js/stack-trace-exposure` (`studio-server.ts`) को ठीक किया गया; `init` सख्ती से CLI-केवल |
| **रनटाइम-सैंडबॉक्स और पहुंच परीक्षण** | पासिंग (`143/143`) | `test/security-and-leaks.test.ts`, `test/town-audit.test.ts`, `test/player-immersion.test.ts`, `test/demo-init.test.ts` |
| **Property-based fuzzing** | पासिंग (`7` सूट) | प्रत्यक्ष `fast-check` सूट (`test/fuzz/*.fuzz.test.ts`, `parseSafeRoomHash` फज़िंग + साप्ताहिक `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | कठोर CI गेट (`94.3%` कथन / `83.7%` शाखाएँ) पर `src/{shared,server,adapters}/**/*.ts` |
| **वास्तविक ब्राउज़र CSP और WCAG 2.1 AA** | `0` उल्लंघन (`18` ऑडिट) | हेडलेस क्रोमियम + `@axe-core/playwright`, स्टूडियो, 3D पोर्टल्स, सबपाथ प्लेयर और पूर्ण 3-रूम `/charter-worlds/demo/` वॉकथ्रू में |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs`, `dist/client`, `dist/player`, `dist/server` और `npm pack` में |
| **निर्भरताएँ, SAST और प्रमाणन** | `0` CVEs + अपरिवर्तनीय | `npm audit` (रूट + `site/`), ESLint + SPDX, नोड 24 OIDC + CycloneDX SBOM + सिगस्टोर + GitHub अपरिवर्तनीय रिलीज़ |
| **मल्टी-ऑर्ग OpenSSF गोल्ड आइटम** | खुला मील का पत्थर | एकल रखरखावकर्ता संगठन (`bus factor = 1`); मल्टी-रखरखावकर्ता पथ [GOVERNANCE.md](GOVERNANCE.md) में स्पष्ट रूप से प्रकटीकृत |

किसी भी रिलीज़ को स्वतंत्र रूप से सत्यापित करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.5.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

[GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से कमजोरियों की निजी तौर पर रिपोर्ट करें या [SECURITY.md](SECURITY.md) देखें।

---

## प्रलेखन

- **[लाइव इंटरैक्टिव 3DGS डेमो](https://charter-worlds.github.io/charter-worlds/demo/)** · **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, CLI/प्रोटोकॉल संदर्भ, आर्किटेक्चर और सुरक्षा और विश्वास मैट्रिक्स
- **[शासन](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[योगदान मार्गदर्शिका](CONTRIBUTING.md)** · **[आचरण संहिता](CODE_OF_CONDUCT.md)** · **[परिवर्तन लॉग](CHANGELOG.md)**

---

## लाइसेंस

MIT — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
