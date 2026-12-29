// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// scripts/run-soak-checks.mjs
// Deterministic 7-Day Stabilization Soak Harness:
// 1. Adversarial Parser DoS Soak (1,000 mutated/truncated/oversized payloads across 10 parsers)
// 2. 500-Session CharterRpgSession Memory Leak & Determinism Soak (under --expose-gc, < 32 MiB growth)

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(THIS_DIR, '..');

function createRng(seed) {
  let state = (Number(seed) >>> 0) || 0x13579bdf;
  return {
    nextUint32() {
      state ^= (state << 13) >>> 0;
      state ^= state >>> 17;
      state ^= (state << 5) >>> 0;
      return state >>> 0;
    },
    nextInt(maxExclusive) {
      if (maxExclusive <= 1) return 0;
      return this.nextUint32() % maxExclusive;
    },
    bytes(length) {
      const out = Buffer.allocUnsafe(length);
      for (let i = 0; i < length; i++) {
        out[i] = this.nextUint32() & 0xff;
      }
      return out;
    },
  };
}

function buildCraftedUstarTar(entries) {
  const blocks = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512, 0);
    const nameBytes = Buffer.from(entry.name, 'utf8');
    nameBytes.copy(header, 0, 0, Math.min(nameBytes.length, 100));
    Buffer.from('0000644\0', 'ascii').copy(header, 100);
    Buffer.from('0000000\0', 'ascii').copy(header, 108);
    Buffer.from('0000000\0', 'ascii').copy(header, 116);
    const sizeOctal = (entry.declaredSize ?? entry.content.length).toString(8).padStart(11, '0') + '\0';
    Buffer.from(sizeOctal, 'ascii').copy(header, 124);
    Buffer.from('00000000000\0', 'ascii').copy(header, 136);
    header.fill(0x20, 148, 156);
    header[156] = (entry.typeflag ?? '0').charCodeAt(0);
    if (entry.linkname) {
      Buffer.from(entry.linkname, 'utf8').copy(header, 157, 0, 100);
    }
    Buffer.from('ustar\0', 'ascii').copy(header, 257);
    Buffer.from('00', 'ascii').copy(header, 263);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    const chk = sum.toString(8).padStart(6, '0') + '\0 ';
    Buffer.from(chk, 'ascii').copy(header, 148);
    blocks.push(header);
    if (entry.content.length > 0) {
      const paddedLen = Math.ceil(entry.content.length / 512) * 512;
      const body = Buffer.alloc(paddedLen, 0);
      entry.content.copy(body, 0);
      blocks.push(body);
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
}

function buildOversizedPngIhdr(width, height) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width >>> 0, 0);
  ihdrData.writeUInt32BE(height >>> 0, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const crc = Buffer.alloc(4, 0);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc]);
}

async function loadDistModules(repoRoot) {
  const distDir = join(repoRoot, 'dist');
  const required = [
    join(distDir, 'shared', 'snapshot-codec.js'),
    join(distDir, 'server', 'tar-bundle.js'),
    join(distDir, 'server', 'project-store.js'),
    join(distDir, 'shared', 'splat-codec.js'),
    join(distDir, 'server', 'sprite-codec.js'),
    join(distDir, 'server', 'colmap-parser.js'),
    join(distDir, 'server', 'splat-stream-ingest.js'),
    join(distDir, 'server', 'stage-relay.js'),
    join(distDir, 'server', 'voice-audio.js'),
    join(distDir, 'server', 'anchor-codec.js'),
    join(distDir, 'shared', 'rpg-session.js'),
    join(distDir, 'server', 'demo-living.js'),
    join(distDir, 'server', 'project-init.js'),
  ];
  for (const p of required) {
    if (!existsSync(p)) {
      throw new Error(`Missing built artifact "${p}". Run "npm run build" before run-soak-checks.mjs.`);
    }
  }
  const [
    snapshotCodec,
    tarBundle,
    projectStore,
    splatCodec,
    spriteCodec,
    colmapParser,
    splatStreamIngest,
    stageRelay,
    voiceAudio,
    anchorCodec,
    rpgSession,
    demoLiving,
    projectInit,
  ] = await Promise.all(required.map((p) => import(pathToFileURL(p).href)));
  return {
    snapshotCodec,
    tarBundle,
    projectStore,
    splatCodec,
    spriteCodec,
    colmapParser,
    splatStreamIngest,
    stageRelay,
    voiceAudio,
    anchorCodec,
    rpgSession,
    demoLiving,
    projectInit,
  };
}

function allocateBucketCounts(totalPayloads, bucketCount) {
  const base = Math.floor(totalPayloads / bucketCount);
  const rem = totalPayloads % bucketCount;
  return Array.from({ length: bucketCount }, (_, idx) => base + (idx < rem ? 1 : 0));
}

export async function runAdversarialParserSoak(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const seed = Number(options.seed ?? process.env.CW_FUZZ_SEED ?? 20261213);
  const totalPayloads = Math.max(10, Math.floor(Number(options.totalPayloads ?? 1000)));
  const maxTotalMs = Math.max(5_000, Number(options.maxTotalMs ?? 30_000));

  const mods = await loadDistModules(repoRoot);
  const {
    parseAndValidateRpgSnapshot,
    encodeClipboardSaveCode,
    decodeClipboardSaveCode,
    SnapshotValidationError,
  } = mods.snapshotCodec;
  const { exportProjectBundle, importProjectBundle, TarBundleError } = mods.tarBundle;
  const { ProjectStore } = mods.projectStore;
  const { inspectSplatBytes, decodeSplatBytes, generateSyntheticChapelSplatPly } = mods.splatCodec;
  const { encodeStandeeSpriteWebp, SpriteCodecError } = mods.spriteCodec;
  const {
    POSE_IMPORT_MAX_BYTES,
    ColmapParseError,
    parseColmapCamerasBin,
    parseColmapImagesBin,
    parseColmapImagesTxt,
    parseColmapPoints3DBin,
    parseCaptureJsonPoses,
    parsePosePayload,
  } = mods.colmapParser;
  const {
    PLY_HEADER_MAX_BYTES,
    SplatIngestError,
    parseStreamingPlyHeader,
    createPlyStreamIngestor,
    ingestSplatStream,
  } = mods.splatStreamIngest;
  const {
    STAGE_WS_MAX_PAYLOAD_BYTES,
    StageFrameParseError,
    parseClientStageControlFrame,
    parseWorkerFrame,
  } = mods.stageRelay;
  const {
    VoiceAudioError,
    inspectVoiceAudioBytes,
    resampleMonoWav,
  } = mods.voiceAudio;
  const { encodeAnchorJpeg } = mods.anchorCodec;
  const { CharterRpgSession } = mods.rpgSession;
  const { initCharterWorkspace } = mods.projectInit;

  const rng = createRng(seed);
  const tmpRoot = mkdtempSync(join(tmpdir(), 'cw-soak-parsers-'));

  try {
    // Build real baseline fixtures for structure-preserving truncation & bitflip mutations
    const wsDir = join(tmpRoot, 'baseline-ws');
    await initCharterWorkspace({ targetDir: wsDir, demo: true, living: true, force: true });
    const baselineStore = new ProjectStore({ worldsDir: join(wsDir, 'worlds') });
    const project = baselineStore.getProject('cloister-chapel-demo');
    if (!project) {
      throw new Error('Failed to load baseline Living Showcase project for soak harness.');
    }

    const session = CharterRpgSession.create(project);
    if (!session) {
      throw new Error('Failed to initialize baseline CharterRpgSession.');
    }
    const { json: validSnapJson, snapshot: validSnapshot } = session.exportSnapshot({
      position: [0, 1.6, 3.2],
      yawDeg: 0,
      pitchDeg: 0,
    });
    const validCw1 = await encodeClipboardSaveCode(validSnapshot);
    session.dispose();

    const bundleExport = exportProjectBundle(baselineStore, project.id);
    const validBundleTgz = bundleExport.tgzBuffer;
    const validPly = generateSyntheticChapelSplatPly(42);
    const validSpz = readFileSync(
      join(wsDir, 'worlds', project.id, 'splats', 'cloister-courtyard.spz'),
    );

    // Reusable oversized & crafted adversarial payloads (allocated once to keep memory flat)
    const oversizedJson = `{"pad":"${'x'.repeat(520 * 1024)}"}`;
    const oversizedCw1 = `CW1.${'A'.repeat(90_000)}`;
    const gzipBombCw1 = `CW1.${gzipSync(Buffer.alloc(600 * 1024, 0x61)).toString('base64url')}`;
    const oversizedSplat = new Uint8Array(96 * 1024 * 1024 + 1);
    const oversizedSprite = Buffer.alloc(4 * 1024 * 1024 + 1, 0x89);
    const oversizedColmap = new Uint8Array(POSE_IMPORT_MAX_BYTES + 1);
    oversizedColmap[0] = 0x7b; // '{'
    const oversizedPlyHeader = Buffer.alloc(PLY_HEADER_MAX_BYTES + 32, 0x20);
    Buffer.from('ply\nformat binary_little_endian 1.0\ncomment ', 'ascii').copy(oversizedPlyHeader, 0);
    const oversizedStageFrame = Buffer.alloc(STAGE_WS_MAX_PAYLOAD_BYTES + 1, 0x20);
    oversizedStageFrame[0] = 0x7b;
    oversizedStageFrame[oversizedStageFrame.byteLength - 1] = 0x7d;
    const oversizedVoiceStem = Buffer.alloc(512 * 1024 + 1, 0);
    oversizedVoiceStem.write('RIFF', 0, 4, 'ascii');
    const zstdSpzV4 = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.alloc(64, 0x01)]);
    const pngHugeDims = buildOversizedPngIhdr(65535, 65535);
    const tarSymlinkTgz = gzipSync(
      buildCraftedUstarTar([
        { name: 'evil-link', typeflag: '2', linkname: '/etc/passwd', content: Buffer.alloc(0) },
      ]),
    );
    const tarHardlinkTgz = gzipSync(
      buildCraftedUstarTar([
        { name: 'evil-hard', typeflag: '1', linkname: 'project.charter.json', content: Buffer.alloc(0) },
      ]),
    );
    const tarTraversalTgz = gzipSync(
      buildCraftedUstarTar([
        { name: '../escape.json', typeflag: '0', content: Buffer.from('{}', 'utf8') },
      ]),
    );
    const tarHugeDeclaredTgz = gzipSync(
      buildCraftedUstarTar([
        { name: 'project.charter.json', typeflag: '0', declaredSize: 512 * 1024 * 1024, content: Buffer.from('{}') },
      ]),
    );
    const tarTamperedManifestTgz = gzipSync(
      buildCraftedUstarTar([
        {
          name: 'bundle-manifest.json',
          typeflag: '0',
          content: Buffer.from(
            JSON.stringify({
              schemaVersion: 1,
              projectId: 'x',
              exportedAt: '2026-12-13T00:00:00.000Z',
              commercialOnly: true,
              files: [
                {
                  path: 'project.charter.json',
                  byteLength: 2,
                  sha256: '0'.repeat(64),
                  license: 'MIT',
                  commercialUseAllowed: true,
                },
              ],
              omittedAssets: [],
            }),
            'utf8',
          ),
        },
        { name: 'project.charter.json', typeflag: '0', content: Buffer.from('{}', 'utf8') },
      ]),
    );
    const deepNestedJson = '['.repeat(24) + '0' + ']'.repeat(24);
    const tamperedSnapJson = validSnapJson.replace(
      validSnapshot.stateHash,
      (validSnapshot.stateHash[0] === '0' ? '1' : '0') + validSnapshot.stateHash.slice(1),
    );

    const importWorldsDir = join(tmpRoot, 'import-worlds');
    mkdirSync(importWorldsDir, { recursive: true });
    const importStore = new ProjectStore({ worldsDir: importWorldsDir });

    const [
      nSnap,
      nCw1,
      nBundle,
      nSplat,
      nSprite,
      nColmap,
      nSplatStream,
      nStageRelay,
      nVoiceAudio,
      nAnchor,
    ] = allocateBucketCounts(totalPayloads, 10);
    const byParser = {};
    let rejectedCount = 0;
    let unexpectedPassCount = 0;
    let uncaughtCrashCount = 0;
    let maxPayloadMs = 0;
    const tAllStart = performance.now();

    async function runBucket(name, count, generator, verifier) {
      const tStart = performance.now();
      let bucketRejected = 0;
      let bucketUnexpected = 0;
      let bucketUntyped = 0;
      let bucketMaxMs = 0;
      const errorCodes = new Map();

      for (let i = 0; i < count; i++) {
        const payload = generator(i);
        const t0 = performance.now();
        let threw = false;
        try {
          await verifier(payload, i);
        } catch (err) {
          threw = true;
          const elapsed = performance.now() - t0;
          if (elapsed > bucketMaxMs) bucketMaxMs = elapsed;
          if (elapsed > maxPayloadMs) maxPayloadMs = elapsed;
          const okTyped =
            name === 'parseAndValidateRpgSnapshot' || name === 'decodeClipboardSaveCode'
              ? err instanceof SnapshotValidationError && typeof err.code === 'string'
              : name === 'importProjectBundle'
                ? err instanceof TarBundleError && typeof err.code === 'string'
                : name === 'encodeStandeeSpriteWebp'
                  ? err instanceof SpriteCodecError && typeof err.code === 'string'
                  : name === 'parseColmapPoseAndModel'
                    ? err instanceof ColmapParseError && typeof err.code === 'string'
                    : name === 'ingestSplatStreamAndHeader'
                      ? err instanceof SplatIngestError && typeof err.code === 'string'
                      : name === 'parseStageRelayFrame'
                        ? err instanceof StageFrameParseError && typeof err.code === 'string'
                        : name === 'inspectVoiceAudioBytes'
                          ? err instanceof VoiceAudioError && typeof err.code === 'string'
                          : err instanceof Error &&
                            (err.message.length > 0 ||
                              ('code' in err && typeof err.code === 'string' && err.code.length > 0));
          if (okTyped) {
            bucketRejected++;
            rejectedCount++;
            const codeKey =
              err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
                ? err.code
                : err instanceof Error
                  ? err.name
                  : 'Error';
            errorCodes.set(codeKey, (errorCodes.get(codeKey) ?? 0) + 1);
          } else {
            bucketUntyped++;
            uncaughtCrashCount++;
          }
        }
        if (!threw) {
          bucketUnexpected++;
          unexpectedPassCount++;
        }
      }

      const durationMs = Number((performance.now() - tStart).toFixed(2));
      byParser[name] = {
        payloads: count,
        rejected: bucketRejected,
        unexpectedPass: bucketUnexpected,
        untypedCrash: bucketUntyped,
        durationMs,
        maxPayloadMs: Number(bucketMaxMs.toFixed(2)),
        distinctCodes: errorCodes.size,
      };
    }

    // 1. parseAndValidateRpgSnapshot
    await runBucket(
      'parseAndValidateRpgSnapshot',
      nSnap,
      (i) => {
        switch (i % 10) {
          case 0:
            return '';
          case 1:
            return oversizedJson;
          case 2:
            return `{"__proto__":{"polluted":${i}},"worldId":"x"}`;
          case 3:
            return `{"nested":{"constructor":{"prototype":{"x":${i}}}}}`;
          case 4:
            return deepNestedJson;
          case 5:
            return tamperedSnapJson;
          case 6: {
            const cut = Math.max(1, rng.nextInt(validSnapJson.length - 1));
            return validSnapJson.slice(0, cut);
          }
          case 7:
            return JSON.stringify({ schemaVersion: 99, worldId: `bad-${i}` });
          case 8:
            return `[1, 2, ${i}]`;
          default:
            return `{bad_json_${i}:${rng.nextUint32()}`;
        }
      },
      (payload) => {
        parseAndValidateRpgSnapshot(payload, {
          expectedWorldId: project.id,
          expectedContentPackHash: validSnapshot.contentPackHash,
        });
      },
    );

    // 2. decodeClipboardSaveCode (CW1.)
    await runBucket(
      'decodeClipboardSaveCode',
      nCw1,
      (i) => {
        switch (i % 9) {
          case 0:
            return `CW2.${rng.bytes(16).toString('base64url')}`;
          case 1:
            return 'CW1.';
          case 2:
            return `CW1.invalid!@#chars_${i}`;
          case 3:
            return oversizedCw1;
          case 4:
            return gzipBombCw1;
          case 5:
            return `CW1.${rng.bytes(8 + rng.nextInt(96)).toString('base64url')}`;
          case 6: {
            const cut = 5 + rng.nextInt(Math.max(1, validCw1.length - 8));
            return validCw1.slice(0, cut);
          }
          case 7: {
            const raw = Buffer.from(validCw1.slice(4), 'base64url');
            const pos = rng.nextInt(raw.length);
            raw[pos] ^= 1 << rng.nextInt(8);
            return `CW1.${raw.toString('base64url')}`;
          }
          default: {
            const badGz = gzipSync(Buffer.from(`{"__proto__":{"x":${i}}}`, 'utf8'));
            return `CW1.${badGz.toString('base64url')}`;
          }
        }
      },
      async (payload) => {
        await decodeClipboardSaveCode(payload, {
          expectedWorldId: project.id,
          expectedContentPackHash: validSnapshot.contentPackHash,
        });
      },
    );

    // 3. importProjectBundle (.cwbundle.tgz)
    await runBucket(
      'importProjectBundle',
      nBundle,
      (i) => {
        switch (i % 10) {
          case 0:
            return Buffer.alloc(0);
          case 1:
            return rng.bytes(16 + rng.nextInt(256));
          case 2:
            return tarSymlinkTgz;
          case 3:
            return tarHardlinkTgz;
          case 4:
            return tarTraversalTgz;
          case 5:
            return tarHugeDeclaredTgz;
          case 6:
            return tarTamperedManifestTgz;
          case 7: {
            const cut = 10 + rng.nextInt(Math.max(1, validBundleTgz.length - 20));
            return validBundleTgz.subarray(0, cut);
          }
          case 8: {
            const mutated = Buffer.from(validBundleTgz);
            // Mutate inside gzip payload/CRC so decompression or SHA-256 always fails
            const pos = 10 + rng.nextInt(Math.max(1, mutated.length - 10));
            mutated[pos] ^= 1 << rng.nextInt(8);
            return mutated;
          }
          default:
            return gzipSync(rng.bytes(64 + rng.nextInt(512)));
        }
      },
      (payload) => {
        importProjectBundle(importStore, payload);
      },
    );

    const leakedProjects = importStore.listProjects().length;
    if (leakedProjects !== 0) {
      throw new Error(`Adversarial importProjectBundle leaked ${leakedProjects} project(s) onto disk!`);
    }

    // 4. inspectSplatBytes & decodeSplatBytes (.spz / .ply)
    await runBucket(
      'inspectAndDecodeSplatBytes',
      nSplat,
      (i) => {
        if (i === 0) return oversizedSplat;
        switch (i % 9) {
          case 0:
            return rng.bytes(rng.nextInt(15));
          case 1:
            return zstdSpzV4;
          case 2:
            return Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), rng.bytes(32 + rng.nextInt(128))]);
          case 3: {
            const cut = 16 + rng.nextInt(Math.max(1, validSpz.length - 24));
            return validSpz.subarray(0, cut);
          }
          case 4: {
            const mutated = new Uint8Array(validSpz);
            const pos = 10 + rng.nextInt(Math.max(1, mutated.length - 10));
            mutated[pos] ^= 1 << rng.nextInt(8);
            return mutated;
          }
          case 5:
            return Buffer.from(
              `ply\nformat binary_little_endian 1.0\nelement vertex ${10_000_001 + i}\nproperty float x\nproperty float y\nproperty float z\nend_header\n`,
              'ascii',
            );
          case 6: {
            // Truncate valid binary PLY body so declared vertex count cannot fit
            const cut = Math.min(validPly.byteLength - 64, 48 + rng.nextInt(256));
            return validPly.subarray(0, Math.max(16, cut));
          }
          case 7: {
            // Raw NGSP header with bogus version
            const hdr = Buffer.alloc(32, 0);
            hdr.writeUInt32LE(0x5053474e, 0);
            hdr.writeUInt32LE(99 + (i % 10), 4);
            hdr.writeUInt32LE(100, 8);
            return hdr;
          }
          default:
            return rng.bytes(32 + rng.nextInt(256));
        }
      },
      async (payload, i) => {
        if (i === 0 || i % 2 === 0) {
          await inspectSplatBytes(payload);
        } else {
          await decodeSplatBytes(payload);
        }
      },
    );

    // 5. encodeStandeeSpriteWebp
    await runBucket(
      'encodeStandeeSpriteWebp',
      nSprite,
      (i) => {
        if (i === 0) return oversizedSprite;
        switch (i % 7) {
          case 0:
            return rng.bytes(rng.nextInt(11));
          case 1:
            return pngHugeDims;
          case 2:
            return Buffer.concat([
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
              rng.bytes(16 + rng.nextInt(64)),
            ]);
          case 3:
            return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), rng.bytes(16 + rng.nextInt(64))]);
          case 4:
            return Buffer.concat([Buffer.from('RIFF\x20\x00\x00\x00WEBPVP8 ', 'ascii'), rng.bytes(20)]);
          case 5:
            return Buffer.from(`not-an-image-payload-${i}-${rng.nextUint32()}`, 'utf8');
          default:
            return rng.bytes(16 + rng.nextInt(128));
        }
      },
      async (payload) => {
        await encodeStandeeSpriteWebp(payload, { kind: 'cutout-1dir' });
      },
    );

    // 6. colmap-parser.ts (binary/text COLMAP & capture.json)
    await runBucket(
      'parseColmapPoseAndModel',
      nColmap,
      (i) => {
        if (i === 0) return { kind: 'pose', data: oversizedColmap };
        switch (i % 9) {
          case 0:
            return { kind: 'pose', data: new Uint8Array(0) };
          case 1:
            return { kind: 'pose', data: Buffer.from(`{bad_colmap_json_${i}`, 'utf8') };
          case 2:
            return { kind: 'pose', data: Buffer.from(JSON.stringify({ poses: [] }), 'utf8') };
          case 3: {
            const b = Buffer.alloc(16, 0);
            b.writeBigUInt64LE(9_000_000n, 0);
            return { kind: 'camerasBin', data: b };
          }
          case 4: {
            const b = Buffer.alloc(32, 0);
            b.writeBigUInt64LE(1n, 0);
            b.writeUInt32LE(1, 8);
            b.writeInt32LE(99 + (i % 20), 12);
            return { kind: 'camerasBin', data: b };
          }
          case 5: {
            const b = Buffer.alloc(24, 0);
            b.writeBigUInt64LE(1n, 0);
            return { kind: 'imagesBin', data: b };
          }
          case 6: {
            const b = Buffer.alloc(64, 0);
            b.writeBigUInt64LE(1n, 0);
            b.writeBigUInt64LE(5_000_000n, 51);
            return { kind: 'points3DBin', data: b };
          }
          case 7:
            return { kind: 'imagesTxt', data: `1 0.5 0.5 bad_line_${i}\n` };
          default:
            return {
              kind: 'captureJson',
              data: { poses: [{ qvec: [0, 0, 0, 0], tvec: [0, 0, i] }] },
            };
        }
      },
      (payload) => {
        if (payload.kind === 'pose') {
          parsePosePayload(payload.data);
        } else if (payload.kind === 'camerasBin') {
          parseColmapCamerasBin(payload.data);
        } else if (payload.kind === 'imagesBin') {
          parseColmapImagesBin(payload.data);
        } else if (payload.kind === 'points3DBin') {
          parseColmapPoints3DBin(payload.data);
        } else if (payload.kind === 'imagesTxt') {
          parseColmapImagesTxt(payload.data);
        } else {
          parseCaptureJsonPoses(payload.data);
        }
      },
    );

    // 7. splat-stream-ingest.ts (streaming PLY header & ingestor)
    await runBucket(
      'ingestSplatStreamAndHeader',
      nSplatStream,
      (i) => {
        if (i === 0) return { kind: 'header', data: oversizedPlyHeader };
        switch (i % 8) {
          case 0:
            return {
              kind: 'header',
              data: Buffer.from(
                'ply\nformat binary_little_endian 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty list uchar float extra\nend_header\n',
                'ascii',
              ),
            };
          case 1:
            return {
              kind: 'header',
              data: Buffer.from(
                `ply\nformat binary_little_endian 1.0\nelement vertex ${20_000_001 + i}\nproperty float x\nproperty float y\nproperty float z\nend_header\n`,
                'ascii',
              ),
            };
          case 2:
            return {
              kind: 'header',
              data: Buffer.from(
                'ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nend_header\n',
                'ascii',
              ),
            };
          case 3:
            return {
              kind: 'header',
              data: Buffer.from(
                'ply\nformat binary_big_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n',
                'ascii',
              ),
            };
          case 4:
            return {
              kind: 'ingestor',
              data: Buffer.concat([
                Buffer.from(
                  'ply\nformat binary_little_endian 1.0\nelement vertex 10\nproperty float x\nproperty float y\nproperty float z\nend_header\n',
                  'ascii',
                ),
                rng.bytes(12),
              ]),
            };
          case 5:
            return { kind: 'stream', data: zstdSpzV4 };
          case 6:
            return { kind: 'streamOversized', data: Buffer.from('ply\n', 'ascii') };
          default: {
            const junk = rng.bytes(32 + rng.nextInt(64));
            junk[0] = 0x42; // Never matches gzip (0x1f), PLY ('p'), NGSP ('N'), or Zstd (0x28)
            return { kind: 'stream', data: junk };
          }
        }
      },
      async (payload) => {
        if (payload.kind === 'header') {
          parseStreamingPlyHeader(payload.data);
        } else if (payload.kind === 'ingestor') {
          const ing = createPlyStreamIngestor({ maxPlyBytes: 64 * 1024 });
          ing.push(payload.data);
          ing.finish();
        } else if (payload.kind === 'streamOversized') {
          await ingestSplatStream(Readable.from([payload.data]), {
            declaredContentLength: 512 * 1024 * 1024,
            splatMaxBytes: 64 * 1024,
            plyStreamMaxBytes: 64 * 1024,
            timeoutMs: 1_000,
          });
        } else {
          await ingestSplatStream(Readable.from([payload.data]), {
            splatMaxBytes: 64 * 1024,
            plyStreamMaxBytes: 64 * 1024,
            timeoutMs: 1_000,
          });
        }
      },
    );

    // 8. stage-relay.ts (inbound WebSocket client JSON & worker binary/text frames)
    await runBucket(
      'parseStageRelayFrame',
      nStageRelay,
      (i) => {
        if (i === 0) return { mode: 'client', raw: oversizedStageFrame };
        switch (i % 9) {
          case 0:
            return { mode: 'client', raw: `{bad_stage_json_${i}:${rng.nextUint32()}` };
          case 1:
            return { mode: 'client', raw: 'null' };
          case 2:
            return {
              mode: 'client',
              raw: `{"__proto__":{"polluted":${i}},"type":"stage.control","control":"constructor","state":"down"}`,
            };
          case 3:
            return { mode: 'client', raw: JSON.stringify({ type: 'stage.pin_frame', slot: 'entry:' }) };
          case 4:
            return {
              mode: 'client',
              raw: JSON.stringify({ type: 'stage.pin_frame', slot: `variant:${'v'.repeat(129)}` }),
            };
          case 5:
            return { mode: 'client', raw: JSON.stringify({ type: `stage.bogus_${i}` }) };
          case 6:
            return { mode: 'worker-bin', raw: Buffer.from([0x01]) };
          case 7:
            return { mode: 'worker-bin', raw: Buffer.concat([Buffer.from([0x99]), rng.bytes(16)]) };
          default:
            return { mode: 'worker-txt', raw: `{bad_worker_json_${i}` };
        }
      },
      (payload) => {
        if (payload.mode === 'client') {
          const res = parseClientStageControlFrame(payload.raw);
          if (!res.ok) {
            throw new StageFrameParseError(res.code, res.message);
          }
        } else {
          const res = parseWorkerFrame(payload.raw, payload.mode === 'worker-bin');
          if (res.kind === 'ignore') {
            throw new StageFrameParseError(res.reason, res.message);
          }
        }
      },
    );

    // 9. voice-audio.ts (RIFF/WAVE & MP3 validation + resampling)
    await runBucket(
      'inspectVoiceAudioBytes',
      nVoiceAudio,
      (i) => {
        if (i === 0) return { mode: 'inspect', data: oversizedVoiceStem };
        switch (i % 8) {
          case 0:
            return { mode: 'inspect', data: Buffer.alloc(0) };
          case 1: {
            // Valid header but 0 audio frames
            const z = Buffer.alloc(44, 0);
            z.write('RIFF', 0, 4, 'ascii');
            z.writeUInt32LE(36, 4);
            z.write('WAVE', 8, 4, 'ascii');
            z.write('fmt ', 12, 4, 'ascii');
            z.writeUInt32LE(16, 16);
            z.writeUInt16LE(1, 20);
            z.writeUInt16LE(1, 22);
            z.writeUInt32LE(16_000, 24);
            z.writeUInt16LE(16, 34);
            z.write('data', 36, 4, 'ascii');
            z.writeUInt32LE(0, 40);
            return { mode: 'inspect', data: z };
          }
          case 2: {
            const badCh = Buffer.alloc(48, 0);
            badCh.write('RIFF', 0, 4, 'ascii');
            badCh.write('WAVE', 8, 4, 'ascii');
            badCh.write('fmt ', 12, 4, 'ascii');
            badCh.writeUInt32LE(16, 16);
            badCh.writeUInt16LE(1, 20);
            badCh.writeUInt16LE(99, 22); // invalid channels
            badCh.writeUInt32LE(24_000, 24);
            badCh.writeUInt16LE(16, 34);
            badCh.write('data', 36, 4, 'ascii');
            badCh.writeUInt32LE(4, 40);
            return { mode: i % 2 === 0 ? 'resample' : 'inspect', data: badCh };
          }
          case 3: {
            const badRate = Buffer.alloc(48, 0);
            badRate.write('RIFF', 0, 4, 'ascii');
            badRate.write('WAVE', 8, 4, 'ascii');
            badRate.write('fmt ', 12, 4, 'ascii');
            badRate.writeUInt32LE(16, 16);
            badRate.writeUInt16LE(1, 20);
            badRate.writeUInt16LE(1, 22);
            badRate.writeUInt32LE(100, 24); // invalid sampleRate
            badRate.writeUInt16LE(16, 34);
            badRate.write('data', 36, 4, 'ascii');
            badRate.writeUInt32LE(4, 40);
            return { mode: 'resample', data: badRate };
          }
          case 4: {
            const badFmt = Buffer.alloc(48, 0);
            badFmt.write('RIFF', 0, 4, 'ascii');
            badFmt.write('WAVE', 8, 4, 'ascii');
            badFmt.write('fmt ', 12, 4, 'ascii');
            badFmt.writeUInt32LE(16, 16);
            badFmt.writeUInt16LE(7, 20); // unsupported audioFormat
            badFmt.writeUInt16LE(1, 22);
            badFmt.writeUInt32LE(16_000, 24);
            badFmt.writeUInt16LE(16, 34);
            badFmt.write('data', 36, 4, 'ascii');
            badFmt.writeUInt32LE(4, 40);
            return { mode: 'inspect', data: badFmt };
          }
          case 5: {
            const trunc = Buffer.alloc(28, 0);
            trunc.write('RIFF', 0, 4, 'ascii');
            trunc.write('WAVE', 8, 4, 'ascii');
            trunc.write('fmt ', 12, 4, 'ascii');
            trunc.writeUInt32LE(16, 16);
            return { mode: 'resample', data: trunc };
          }
          case 6: {
            // Bogus ID3v2 header with tagSize > byteLength and byteLength < 32
            const id3 = Buffer.alloc(24, 0);
            id3.write('ID3', 0, 3, 'ascii');
            id3[6] = 0x7f;
            id3[7] = 0x7f;
            return { mode: 'inspect', data: id3 };
          }
          default:
            return {
              mode: 'inspect',
              data: Buffer.from(`NOT_VALID_AUDIO_PAYLOAD_${i}_${'a'.repeat(32)}`, 'ascii'),
            };
        }
      },
      (payload) => {
        if (payload.mode === 'resample') {
          resampleMonoWav(payload.data, 16_000);
        } else {
          inspectVoiceAudioBytes(payload.data);
        }
      },
    );

    // 10. anchor-codec.ts (encodeAnchorJpeg)
    await runBucket(
      'encodeAnchorJpeg',
      nAnchor,
      (i) => {
        switch (i % 7) {
          case 0:
            return { buf: Buffer.alloc(0) };
          case 1:
            return { buf: pngHugeDims };
          case 2:
            return {
              buf: Buffer.concat([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                rng.bytes(16 + rng.nextInt(48)),
              ]),
            };
          case 3:
            return {
              buf: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), rng.bytes(16 + rng.nextInt(48))]),
            };
          case 4:
            return {
              buf: Buffer.concat([Buffer.from('RIFF\x20\x00\x00\x00WEBPVP8 ', 'ascii'), rng.bytes(20)]),
            };
          case 5:
            return { buf: Buffer.from(`not-an-anchor-image-${i}-${rng.nextUint32()}`, 'utf8') };
          default:
            return { buf: rng.bytes(32), maxBytes: 0 };
        }
      },
      async (payload) => {
        await encodeAnchorJpeg(payload.buf, payload.maxBytes);
      },
    );

    const totalDurationMs = Number((performance.now() - tAllStart).toFixed(2));
    const ok =
      rejectedCount === totalPayloads &&
      unexpectedPassCount === 0 &&
      uncaughtCrashCount === 0 &&
      totalDurationMs < maxTotalMs;

    return {
      ok,
      seed,
      totalPayloads,
      rejectedCount,
      unexpectedPassCount,
      uncaughtCrashCount,
      leakedProjects,
      totalDurationMs,
      maxTotalMs,
      maxPayloadMs: Number(maxPayloadMs.toFixed(2)),
      byParser,
    };
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

export async function runSessionMemoryLeakSoak(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const sessionCount = Math.max(1, Math.floor(Number(options.sessionCount ?? 500)));
  const warmupSessions = Math.max(0, Math.floor(Number(options.warmupSessions ?? 10)));
  const maxHeapGrowthMiB = Number(options.maxHeapGrowthMiB ?? 32);
  const requireGc = Boolean(options.requireGc ?? false);

  let gcFn = typeof globalThis.gc === 'function' ? globalThis.gc : null;
  if (!gcFn && !requireGc) {
    try {
      setFlagsFromString('--expose_gc');
      const vmGc = runInNewContext('gc');
      if (typeof vmGc === 'function') {
        gcFn = vmGc;
      }
    } catch {
      // Fall back to uncollected heap measurement if V8 flag updates are restricted
    }
  }
  const gcExposed = typeof gcFn === 'function';
  if (requireGc && !gcExposed) {
    throw new Error('runSessionMemoryLeakSoak requires node --expose-gc when requireGc is true.');
  }

  const mods = await loadDistModules(repoRoot);
  const { CharterRpgSession } = mods.rpgSession;
  const { buildLivingDemoAssets } = mods.demoLiving;

  const demoAssets = await buildLivingDemoAssets();
  const project = demoAssets.project;
  const courtyard = project.rooms.find((r) => r.id === 'cloister-courtyard');
  const lantern = courtyard?.interactables.find((i) => i.id === 'lantern-pedestal');
  if (!courtyard || !lantern) {
    throw new Error('Living demo project missing cloister-courtyard or lantern-pedestal.');
  }

  function driveOneSession() {
    const s = CharterRpgSession.create(project);
    if (!s) throw new Error('CharterRpgSession.create returned null on Living Showcase project.');
    s.inspectHotspot('cloister-courtyard', lantern);
    const eq = s.equipItem('sanctified-lantern');
    if (!eq.ok) throw new Error('Expected equipItem(sanctified-lantern) to succeed.');
    const dlg = s.startDialogueForOccupant('brother-anselm', 'cloister-courtyard');
    if (!dlg) throw new Error('Expected startDialogueForOccupant(brother-anselm) to open.');
    s.chooseDialogueOption('present-votive-seal');
    s.closeDialogue();
    const mv = s.moveToRoom('chapel-nave');
    if (!mv.allowed) throw new Error('Expected moveToRoom(chapel-nave) to succeed.');
    const enc = s.startEncounter({ primaryTargetId: 'oathbound-sentinel' });
    if (!enc?.active) throw new Error('Expected startEncounter(oathbound-sentinel) to activate.');
    const atk = s.submitEncounterAction('attack', { targetId: 'oathbound-sentinel' });
    if (!atk.ok) throw new Error('Expected combat attack action to succeed.');
    s.adjustNpcAttitude('sister-mara', { trust: 5, familiarity: 5 });
    const { snapshot } = s.exportSnapshot({ position: [0, 1.6, 3.2], yawDeg: 0, pitchDeg: 0 });
    const hash = snapshot.stateHash;
    s.dispose();
    return hash;
  }

  const forceGc = () => {
    if (gcFn) {
      gcFn();
      gcFn();
    }
  };

  let expectedStateHash = null;
  for (let w = 0; w < warmupSessions; w++) {
    const h = driveOneSession();
    if (expectedStateHash === null) expectedStateHash = h;
  }

  forceGc();
  const baselineHeapBytes = process.memoryUsage().heapUsed;
  const tStart = performance.now();
  const checkpoints = [];
  const sampleInterval = Math.max(1, Math.floor(sessionCount / 5));

  for (let i = 1; i <= sessionCount; i++) {
    const hash = driveOneSession();
    if (expectedStateHash === null) {
      expectedStateHash = hash;
    } else if (hash !== expectedStateHash) {
      throw new Error(
        `Session determinism drift on iteration ${i}: got stateHash=${hash}, expected=${expectedStateHash}`,
      );
    }
    if (i % sampleInterval === 0 || i === sessionCount) {
      forceGc();
      checkpoints.push({
        session: i,
        heapUsedMiB: Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2)),
      });
    }
  }

  forceGc();
  const finalHeapBytes = process.memoryUsage().heapUsed;
  const durationMs = Number((performance.now() - tStart).toFixed(2));
  const baselineHeapMiB = Number((baselineHeapBytes / (1024 * 1024)).toFixed(2));
  const finalHeapMiB = Number((finalHeapBytes / (1024 * 1024)).toFixed(2));
  const heapGrowthMiB = Number(((finalHeapBytes - baselineHeapBytes) / (1024 * 1024)).toFixed(2));
  const ok = heapGrowthMiB < maxHeapGrowthMiB && typeof expectedStateHash === 'string' && expectedStateHash.length === 32;

  return {
    ok,
    gcExposed,
    warmupSessions,
    sessionCount,
    deterministicStateHash: expectedStateHash,
    baselineHeapMiB,
    finalHeapMiB,
    heapGrowthMiB,
    maxHeapGrowthMiB,
    durationMs,
    checkpoints,
  };
}

export async function runAllSoakChecks(options = {}) {
  const parserSoak = await runAdversarialParserSoak({
    repoRoot: options.repoRoot,
    seed: options.seed,
    totalPayloads: options.parserIterations ?? 1000,
    maxTotalMs: options.maxParserTotalMs ?? 30_000,
  });
  const memorySoak = await runSessionMemoryLeakSoak({
    repoRoot: options.repoRoot,
    sessionCount: options.sessions ?? 500,
    warmupSessions: options.warmupSessions ?? 10,
    maxHeapGrowthMiB: options.maxHeapGrowthMiB ?? 32,
    requireGc: options.requireGc ?? false,
  });
  return {
    status: parserSoak.ok && memorySoak.ok ? 'SOAK_CHECKS_OK' : 'SOAK_CHECKS_FAILED',
    ok: parserSoak.ok && memorySoak.ok,
    parserSoak,
    memorySoak,
  };
}

const CLI_USAGE = `Usage: node [--expose-gc] scripts/run-soak-checks.mjs [options]

Runs the adversarial parser DoS soak and sequential CharterRpgSession memory
leak / determinism soak.

Options:
  --seed <int>                  PRNG seed for adversarial payloads (default: CW_FUZZ_SEED or 20261213)
  --parser-iterations <int>     Total adversarial payloads across 10 parsers (default: 1000)
  --sessions <int>              Sequential CharterRpgSession iterations (default: 500)
  --max-heap-growth-mib <num>   Maximum allowed heap growth in MiB (default: 32)
  --require-gc                  Fail if globalThis.gc is unavailable (needs --expose-gc)
  --json-out <path>             Write full JSON receipt to <path> (creates parent dirs)
  --summary                     Print a concise human-readable summary table to stdout
  -h, --help                    Show this help message and exit`;

function requireNextValue(argv, i, flag) {
  const value = argv[i + 1];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseFiniteInteger(raw, flag, { min = 0 } = {}) {
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min) {
    throw new Error(`Invalid value "${raw}" for ${flag}: expected an integer >= ${min}`);
  }
  return value;
}

function parsePositiveFiniteNumber(raw, flag) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid value "${raw}" for ${flag}: expected a finite number > 0`);
  }
  return value;
}

function formatSoakSummary(result) {
  const p = result.parserSoak;
  const m = result.memorySoak;
  return [
    `Status: ${result.status}`,
    '',
    'Check                   Result  Metric',
    '----------------------  ------  ------------------------------------------------------',
    `Adversarial Parser DoS  ${p.ok ? 'PASS  ' : 'FAIL  '}  ${p.rejectedCount}/${p.totalPayloads} typed rejections, ${p.uncaughtCrashCount} crashes, ${p.totalDurationMs} ms (seed=${p.seed})`,
    `Session Memory Leak     ${m.ok ? 'PASS  ' : 'FAIL  '}  ${m.sessionCount} sessions, ${m.baselineHeapMiB} -> ${m.finalHeapMiB} MiB (growth=${m.heapGrowthMiB} < ${m.maxHeapGrowthMiB} MiB), hash=${m.deterministicStateHash}`,
  ].join('\n');
}

function parseCliArgs(argv) {
  const defaultSeedRaw =
    process.env.CW_FUZZ_SEED !== undefined && process.env.CW_FUZZ_SEED !== ''
      ? process.env.CW_FUZZ_SEED
      : '20261213';
  const opts = {
    help: false,
    seed: parseFiniteInteger(defaultSeedRaw, 'CW_FUZZ_SEED', { min: 0 }),
    parserIterations: 1000,
    sessions: 500,
    maxHeapGrowthMiB: 32,
    requireGc: false,
    jsonOut: null,
    summary: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--seed') {
      opts.seed = parseFiniteInteger(requireNextValue(argv, i, arg), arg, { min: 0 });
      i++;
    } else if (arg === '--parser-iterations') {
      opts.parserIterations = parseFiniteInteger(requireNextValue(argv, i, arg), arg, { min: 1 });
      i++;
    } else if (arg === '--sessions') {
      opts.sessions = parseFiniteInteger(requireNextValue(argv, i, arg), arg, { min: 1 });
      i++;
    } else if (arg === '--max-heap-growth-mib') {
      opts.maxHeapGrowthMiB = parsePositiveFiniteNumber(requireNextValue(argv, i, arg), arg);
      i++;
    } else if (arg === '--require-gc') {
      opts.requireGc = true;
    } else if (arg === '--json-out') {
      opts.jsonOut = requireNextValue(argv, i, arg);
      i++;
    } else if (arg === '--summary') {
      opts.summary = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

const isCliInvocation =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isCliInvocation) {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    console.log(CLI_USAGE);
    process.exit(0);
  }
  let opts;
  try {
    opts = parseCliArgs(rawArgs);
  } catch (err) {
    console.error(`[run-soak-checks] ${err instanceof Error ? err.message : String(err)}`);
    console.error(CLI_USAGE);
    process.exit(1);
  }
  const result = await runAllSoakChecks(opts);
  const serialized = JSON.stringify(result, null, 2);
  if (opts.jsonOut) {
    mkdirSync(dirname(opts.jsonOut), { recursive: true });
    writeFileSync(opts.jsonOut, `${serialized}\n`, 'utf8');
  }
  console.log(opts.summary ? formatSoakSummary(result) : serialized);
  if (!result.ok) {
    process.exit(1);
  }
}
