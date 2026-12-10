<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/charter-worlds/readme.png" alt="Charter Worlds" width="400">
</p>

<p align="center">
  <strong>Walkable neural room &amp; town authoring studio — multi-room 60–120 FPS WebGL2 baked 3DGS (<code>.spz</code> / <code>.ply</code>), portable license-verified <code>.cwbundle.tgz</code> town bundles, open-source world models first, and an <code>@ai-rpg-engine/sidecar</code> Play Mode bridge.</strong>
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

जुड़े हुए कमरों, सड़कों, जिलों, कलाकारों और कारण-आधारित नियमों को `$0.00` स्थानीय-प्रथम WCAG 2.1 AA स्टूडियो (`127.0.0.1:4310`) में डिज़ाइन करें, `<= 44 KB` 16:9 JPEG दृश्य एंकर को बार-बार देखने के लिए पिन करें, मल्टी-रूम बेक्ड `.spz`/`.ply` 3D गॉसियन स्प्लेट स्पेस को `60–120 FPS` ऑफ-मेन-थ्रेड पर चलाएं, लाइसेंस-सत्यापित `.cwbundle.tgz` शहर अभिलेखागार को पैकेज करें, एक एकीकृत बाइनरी WebSocket स्टेज पर ओपन-वेट वर्ल्ड मॉडल को स्ट्रीम करें, और `@ai-rpg-engine/sidecar` के लिए कैनोनिकल `sha256:` सामग्री पैक निर्यात करें।

---

## मुख्य क्षमताएं

- **मल्टी-रूम बेक्ड 3DGS व्यूअर (`.spz` / `.ply`, `60–120 FPS` WebGL2, `$0/s`):** शून्य-निर्भरता ब्राउज़र और नोड कोडेक (`charter-worlds/splat-codec`) `.ply` (`binary_little_endian` / `ascii`) और नियांटिक/स्कैनिवर्स `NGSP` `.spz` (`v1`/`v2`/`v3`) को एकीकृत `O(N)` `256`-बिन ओपेसिटी हिस्टोग्राम डीसीमेशन (`4.05M` गॉसियन → `262,144` स्प्लेट) के साथ डिकोड करता है। यह एक मॉड्यूल वेब वर्कर (`splat-decode.worker.ts`) के अंदर ट्रांसफर करने योग्य टाइप किए गए ऐरे के साथ डिकोडिंग चलाता है, जिसमें 3-कमरे / `<= 36 MiB` CPU LRU कैश, `requestIdleCallback` 1-नेबर प्रीफ़ेच, स्पष्ट WebGL2 `disposeGpuResources()` + संदर्भ-हानि रिकवरी और दिशात्मक `entryPoses[fromRoomId]` + `[Capture Entry Pose]` द्वार निरंतरता होती है।
- **पोर्टेबल `.cwbundle.tgz` टाउन बंडल और SPDX लाइसेंस उत्पत्ति:** नियतात्मक POSIX `ustar` + `node:zlib` अभिलेखागार (`src/server/tar-bundle.ts`) जिन्हें मानक `tar -tzf` के साथ जांचा जा सकता है, जिसमें प्रति-फ़ाइल SHA-256 डाइजेस्ट और SPDX एसेट उत्पत्ति (`CC-BY-NC-SA-4.0` बनाम `Apache-2.0`/`MIT`) ईमानदार UI बैज (`NC — Non-Commercial` / `Commercial OK`) और `--commercial-only` / `--strip-nc` प्रवर्तन के साथ शामिल हैं।
- **ओपन-सोर्स वर्ल्ड मॉडल फर्स्ट (`$0/s`):** लूपबैक WebSocket (`ws://127.0.0.1:8090`) पर या ऑफ़लाइन में निर्मित **ऑफ़लाइन स्टब** (`$0.00/s`) के साथ अभ्यास करते हुए, Apache-2.0 ओपन-वेट मॉडल (`seedleap/zing-0.5` `832×480` पर मध्य-स्ट्रीम टेक्स्ट स्टीयरिंग के साथ, या `acvlab/ABot-World-0-5-5B-Iris` `1280×704` पर) स्ट्रीम करें।
- **4-स्तरीय हाइब्रिड विज़ुअल एंकर (`<= 44 KB`):** `variant-directional` > `variant-state` > `entry-directional` > `$0` शून्य-घोस्ट `architectural` > `canonical` का उपयोग करके कमरे के प्रवेश छवियों को नियतात्मक रूप से हल करें, `44,000`-बाइट लिफाफे के नीचे सर्वर-साइड `sharp` संपीड़न का उपयोग करें।
- **एकीकृत बाइनरी WS स्टेज (`/api/stage`) और `@ai-rpg-engine/sidecar` प्ले मोड:** एक वायर प्रोटोकॉल (`0x01` JPEG फ्रेम, `0x02` वैकल्पिक 48 kHz Int16 PCM ऑडियो, JSON नियंत्रण प्लेन) जो **ऑफ़लाइन स्टब**, **ओपन-सोर्स वर्कर** और **जेनी 4 क्लाउड** (`opt-in`, `SpendGuard` संरक्षित) में साझा किया जाता है, जो कैनोनिकल `sha256:` `@ai-rpg-engine/content-schema` `4.5.0` पैक्स और बाइट-सटीक एलएसपी stdio JSON-RPC टर्न के साथ जोड़ा जाता है।
- **ट्रैक बी RTX 5090 / कोलाब मूल्यांकन (`bench/colab/`) और `world-forge` आयात:** 5-गेट CV मूल्यांकनकर्ता (`metrics_cv.py`), SM120 FP8 FFN परिमाणीकरण + टाइल्ड/चंक `Wan2.2` VAE डिकोड (`zing_optim.py`), कम-रैम `Iris-5B` स्टेज लोडर, स्थानीय FlashWorld `.spz` बेंचमार्किंग (`gpu_flashworld.py`), 2-सेकंड `vitals_monitor.py` सॉफ्ट-एबॉर्ट गार्ड और गैर-विनाशकारी `.wfproject.json` आयात।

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

`Chapel Threshold` (`chiaroscuro-oil-impasto`) और `Harbor Crossing` (`storybook-gouache`) को बनाने, मल्टी-रूम बेक्ड 3DGS स्पेस को चलाने, `.cwbundle.tgz` अभिलेखागार निर्यात करने और प्ले मोड में प्रवेश करने के लिए **`http://127.0.0.1:4310`** खोलें।

### CLI और बंडल कमांड

```text
Usage:
  charter-worlds [options]
  charter-worlds bundle export <project-id> --out <file.cwbundle.tgz> [--commercial-only] [--strip-nc]
  charter-worlds bundle import <file.cwbundle.tgz> [--project-id <id>] [--overwrite]

Options:
  --port <n>               TCP port to listen on (default: 4310 or $CHARTER_STUDIO_PORT)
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

स्थानीय RTX 5090 / CUDA GPU या कोलाब SSH टनल (`Python >= 3.11`) के लिए:

```bash
# Offline $0 CPU smoke check
python bench/colab/run_eval.py --mode local-cpu --max-cells 4

# Live Zing-0.5 streaming WebSocket worker on loopback :8090
python bench/colab/ws_worker.py --backend zing-0.5 --precision auto
```

सक्रिय GPU स्थिति को बाधित किए बिना `worker.hello` क्षमताओं का निरीक्षण करने के लिए स्टूडियो के अंदर शीर्ष बार **वर्कर प्रोब** (`GET /api/worker/probe`) का उपयोग करें।

---

## सुरक्षा, खतरे का मॉडल और विश्वास मैट्रिक्स

- **स्पर्श किया गया डेटा बनाम गैर-स्पर्श किया गया डेटा:** उपयोगकर्ता द्वारा बनाए गए वर्ल्ड JSON, JPEG एंकर, अपलोड किए गए `.spz`/`.ply` रूम स्प्लेट (`96 MiB` / `10M` गॉसियन कैप), `.cwbundle.tgz` बंडल (`256 MiB` gzip-बॉम्ब कैप, केवल-नियमित-फ़ाइल टार प्रकार ध्वज गार्ड, SHA-256 सत्यापन), और स्थानीय व्यय/सत्र लेज़र को सख्ती से `--data-dir` के अंदर संग्रहीत करता है। **शून्य टेलीमेट्री** एकत्र करता है।
- **रनटाइम-सैंडबॉक्स रोकथाम:** जब तक `--allow-non-loopback` पास नहीं किया जाता है (`PERM_NON_LOOPBACK_HOST`, बाहर निकलें `1`), तब तक सख्ती से `127.0.0.1:4310` तक सीमित है, डिस्क एक्सेस को `resolveContainedPath()` (`path.relative` + `fs.realpathSync`) के माध्यम से रूट करता है, `@ai-rpg-engine/sidecar` को `buildSafeSubprocessEnv()` अनुमति सूची + `__proto__` पैच ब्लॉकिंग + `8 KiB`/`16 MiB` एलएसपी कैप के माध्यम से अलग करता है, और समय-सुरक्षित SHA-256 `X-Charter-Token` CSRF, लूपबैक `Origin` और सख्त CSP (`z.config({ jitless: true })`, `0` क्रोमियम CSP उल्लंघन) को लागू करता है।
- **नेटवर्क आउटगोइंग और व्यय सीमाएं:** डिफ़ॉल्ट रूप से आउटबाउंड कॉल अक्षम हैं; वैकल्पिक `genie-4` क्लाउड बर्स्ट के लिए `GEMINI_API_KEY` और स्थायी `SpendGuard` सीमाएं आवश्यक हैं।

| विश्वास और सत्यापन नियंत्रण | `v0.3.0` स्थिति | सत्यापन |
|---|---|---|
| **रनटाइम-सैंडबॉक्स और लीक परीक्षण** | पास | `test/security-and-leaks.test.ts` + `test/tar-bundle.test.ts` |
| **Property-based fuzzing** | पास | प्रत्यक्ष `fast-check` सूट (`test/fuzz/*.fuzz.test.ts` + साप्ताहिक `fuzz.yml`) |
| **V8 code coverage gate** | `>= 90% / 80%` | `vitest.config.ts` `src/{shared,server,adapters}/**/*.ts` पर सख्त गेट |
| **वास्तविक ब्राउज़र CSP और WCAG 2.1 AA** | `0` उल्लंघन | हेडलेस क्रोमियम + `@axe-core/playwright` (`e2e-browser-smoke` में `ci.yml`) |
| **Reproducible build parity** | `REPRODUCIBLE_BUILD_OK` | `node scripts/verify-reproducible-build.mjs` (`git archive HEAD` से 2 अस्थायी निर्देशिका) |
| **Dependencies, SAST & SBOM** | `0` CVE + Sigstore | `npm audit` (रूट + `site/`), ESLint + SPDX, CodeQL, Node 24 OIDC + CycloneDX SBOM + `actions/attest-build-provenance` |
| **मल्टी-ऑर्ग OpenSSF गोल्ड आइटम** | खुला मील का पत्थर | एकल रखरखाव संगठन (`bus factor = 1`); बहु-रखरखाव पथ [GOVERNANCE.md](GOVERNANCE.md) में स्पष्ट रूप से प्रकटीकृत। |

किसी भी रिलीज़ को स्वतंत्र रूप से सत्यापित करें:

```bash
npm audit signatures
gh attestation verify charter-worlds-0.3.0.tgz --repo charter-worlds/charter-worlds
sha256sum -c SHA256SUMS
```

[GitHub सुरक्षा सलाह](https://github.com/charter-worlds/charter-worlds/security/advisories/new) के माध्यम से कमजोरियों की निजी तौर पर रिपोर्ट करें या [SECURITY.md](SECURITY.md) देखें।

---

## प्रलेखन

- **[लैंडिंग पेज](https://charter-worlds.github.io/charter-worlds/)**
- **[स्टारलाइट हैंडबुक](https://charter-worlds.github.io/charter-worlds/handbook/)** — आरंभ करना, स्टूडियो और प्ले मोड, CLI/प्रोटोकॉल संदर्भ, आर्किटेक्चर और सुरक्षा और विश्वास मैट्रिक्स
- **[शासन](GOVERNANCE.md)** · **[रोडमैप](ROADMAP.md)** · **[योगदान मार्गदर्शिका](CONTRIBUTING.md)** · **[आचार संहिता](CODE_OF_CONDUCT.md)** · **[परिवर्तन लॉग](CHANGELOG.md)**

---

## लाइसेंस

MIT — [LICENSE](LICENSE) देखें।

<p align="center">
  Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
</p>
