// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  PLY_HEADER_MAX_BYTES,
  SplatIngestError,
  createPlyStreamIngestor,
  decimateCloudToMaxSplats,
  ingestSplatStream,
  parseCompactMode,
  parseStreamingPlyHeader,
} from '../src/server/splat-stream-ingest.js';
import type { DecodedSplatCloud } from '../src/shared/splat-codec.js';

function streamFromChunks(chunks: Array<Buffer | Uint8Array | string>): Readable {
  return Readable.from(chunks);
}

function buildBinaryPly(
  props: Array<{ type: string; name: string }>,
  rowWriter: (view: DataView, rowIdx: number, base: number) => void,
  vertexCount: number,
  extraHeaderLines: string[] = [],
  eol: '\n' | '\r\n' = '\n',
): Buffer {
  const sizes: Record<string, number> = {
    char: 1, int8: 1, uchar: 1, uint8: 1,
    short: 2, int16: 2, ushort: 2, uint16: 2,
    int: 4, int32: 4, uint: 4, uint32: 4,
    float: 4, float32: 4, double: 8, float64: 8,
  };
  const stride = props.reduce((s, p) => s + sizes[p.type]!, 0);
  const headerLines = [
    'ply',
    'format binary_little_endian 1.0',
    ...extraHeaderLines,
    `element vertex ${vertexCount}`,
    ...props.map((p) => `property ${p.type} ${p.name}`),
    'end_header',
    '',
  ];
  const headerBuf = Buffer.from(headerLines.join(eol), 'ascii');
  const body = Buffer.alloc(vertexCount * stride);
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let i = 0; i < vertexCount; i++) {
    rowWriter(view, i, i * stride);
  }
  return Buffer.concat([headerBuf, body]);
}

function buildAsciiPly(vertexLines: string[], extraProps: string[] = []): Buffer {
  const header = [
    'ply',
    'format ascii 1.0',
    `element vertex ${vertexLines.length}`,
    'property float x',
    'property float y',
    'property float z',
    ...extraProps,
    'end_header',
    ...vertexLines,
    '',
  ].join('\n');
  return Buffer.from(header, 'ascii');
}

describe('splat-stream-ingest.ts — scalar types, header errors, decimation & stream branch coverage', () => {
  it('covers parseCompactMode and parseStreamingPlyHeader error & format branches', () => {
    expect(parseCompactMode('spz')).toBe('spz');
    expect(parseCompactMode('keep-ply')).toBe('keep-ply');
    expect(parseCompactMode('auto')).toBe('auto');
    expect(parseCompactMode('invalid')).toBe('auto');
    expect(parseCompactMode(undefined)).toBe('auto');

    // Missing ply magic
    expect(() => parseStreamingPlyHeader(new Uint8Array(Buffer.from('NOPE\nend_header\n')))).toThrow(/missing "ply" magic/);
    // Missing end_header within 16 KiB
    expect(() => parseStreamingPlyHeader(Buffer.concat([Buffer.from('ply\n'), Buffer.alloc(PLY_HEADER_MAX_BYTES, 0x20)]))).toThrow(/end_header marker not found/);
    // Incomplete header under 16 KiB returns null
    expect(parseStreamingPlyHeader(Buffer.from('ply\nformat ascii 1.0\n'))).toBeNull();
    // CRLF end_header + comment containing "end_header\n" not on line boundary + obj_info + element face
    const crlfHeader = Buffer.from(
      [
        'ply',
        'comment fake end_header',
        'obj_info generated',
        'format binary_little_endian 1.0',
        'element vertex 2',
        'property float x',
        'property float y',
        'property float z',
        ...Array.from({ length: 24 }, (_, i) => `property float f_rest_${i}`),
        'element face 0',
        'end_header',
        '',
      ].join('\r\n'),
      'ascii',
    );
    const parsedCrlf = parseStreamingPlyHeader(crlfHeader);
    expect(parsedCrlf).not.toBeNull();
    expect(parsedCrlf!.shDegreeIn).toBe(2);

    // SH degree 1 (9 f_rest_*)
    const sh1Header = Buffer.from(
      [
        'ply',
        'format binary_little_endian 1.0',
        'element vertex 1',
        'property float x',
        'property float y',
        'property float z',
        ...Array.from({ length: 9 }, (_, i) => `property float f_rest_${i}`),
        'end_header\n',
      ].join('\n'),
      'ascii',
    );
    expect(parseStreamingPlyHeader(sh1Header)!.shDegreeIn).toBe(1);

    // Unsupported format
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nformat binary_big_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n')),
    ).toThrow(/Unsupported PLY format/);

    // Duplicate vertex element
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nelement vertex 1\nend_header\n')),
    ).toThrow(/Duplicate PLY vertex/);

    // Unsupported property type
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nproperty bogus x\nend_header\n')),
    ).toThrow(/Unsupported PLY vertex property/);

    // Missing format declaration
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n')),
    ).toThrow(/missing format declaration/);

    // Non-positive or non-numeric vertex count
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nformat ascii 1.0\nelement vertex abc\nproperty float x\nproperty float y\nproperty float z\nend_header\n')),
    ).toThrow(/positive integer/);
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nformat ascii 1.0\nelement vertex 99999999\nproperty float x\nproperty float y\nproperty float z\nend_header\n')),
    ).toThrow(/safety limit/);

    // Missing x/y/z
    expect(() =>
      parseStreamingPlyHeader(Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nend_header\n')),
    ).toThrow(/must declare x, y, z/);
  });

  it('covers createPlyStreamIngestor scalar types, non-finite/extreme values, fallback defaults, slab growth, and errors', () => {
    // 1. Minimal PLY with only x/y/z (tests all missing-property defaults + non-finite coords + slab growth + Uint8Array input)
    const minimalPly = buildBinaryPly(
      [
        { type: 'double', name: 'x' },
        { type: 'int8', name: 'y' },
        { type: 'uint16', name: 'z' },
      ],
      (v, i, base) => {
        v.setFloat64(base, i === 0 ? Number.NaN : i * 2.5, true);
        v.setInt8(base + 8, i - 1);
        v.setUint16(base + 9, i * 10, true);
      },
      3,
    );
    const ing1 = createPlyStreamIngestor({ initialSlabVertices: 1 });
    ing1.push(new Uint8Array(0)); // empty chunk no-op
    ing1.push(new Uint8Array(minimalPly.buffer, minimalPly.byteOffset, minimalPly.byteLength));
    const res1 = ing1.finish();
    expect(res1.cloud.count).toBe(3);
    expect(res1.cloud.scales[0]).toBeCloseTo(0.05);
    expect(res1.cloud.colors[3]).toBe(Math.round(0.9 * 255));
    expect(ing1.getVerticesParsed()).toBe(3);
    expect(ing1.getPeakSlabCapacity()).toBe(3);

    // 2. All integer scalar types + RGB/alpha (uchar AND float) + extreme opacity/scale/quat values
    const rgbUcharPly = buildBinaryPly(
      [
        { type: 'int16', name: 'x' },
        { type: 'uint32', name: 'y' },
        { type: 'int32', name: 'z' },
        { type: 'float', name: 'scale_0' },
        { type: 'float', name: 'scale_1' },
        { type: 'float', name: 'scale_2' },
        { type: 'float', name: 'rot_0' },
        { type: 'float', name: 'rot_1' },
        { type: 'float', name: 'rot_2' },
        { type: 'float', name: 'rot_3' },
        { type: 'uchar', name: 'red' },
        { type: 'uchar', name: 'green' },
        { type: 'uchar', name: 'blue' },
        { type: 'uchar', name: 'alpha' },
      ],
      (v, i, base) => {
        v.setInt16(base, i, true);
        v.setUint32(base + 2, i, true);
        v.setInt32(base + 6, -i, true);
        v.setFloat32(base + 10, i === 0 ? Number.NaN : 1000, true); // NaN & overflow -> +Infinity exp
        v.setFloat32(base + 14, i === 0 ? -1000 : -2, true);
        v.setFloat32(base + 18, 0, true);
        // Zero-norm quaternion on row 0 -> falls back to identity [1,0,0,0]
        v.setFloat32(base + 22, i === 0 ? 0 : 1, true);
        v.setFloat32(base + 26, 0, true);
        v.setFloat32(base + 30, 0, true);
        v.setFloat32(base + 34, 0, true);
        v.setUint8(base + 38, 255);
        v.setUint8(base + 39, 128);
        v.setUint8(base + 40, 0);
        v.setUint8(base + 41, 200);
      },
      2,
    );
    const ing2 = createPlyStreamIngestor();
    ing2.push(rgbUcharPly);
    const res2 = ing2.finish();
    expect(res2.cloud.rotations[0]).toBe(1);
    expect(res2.cloud.colors[0]).toBe(255);
    expect(res2.cloud.colors[3]).toBe(200);

    // 3. Float RGB/alpha + opacity with -Infinity, +Infinity, NaN, negative
    const floatOpPly = buildBinaryPly(
      [
        { type: 'float', name: 'x' },
        { type: 'float', name: 'y' },
        { type: 'float', name: 'z' },
        { type: 'float', name: 'opacity' },
        { type: 'float', name: 'red' },
        { type: 'float', name: 'green' },
        { type: 'float', name: 'blue' },
      ],
      (v, i, base) => {
        v.setFloat32(base, i, true);
        v.setFloat32(base + 4, 0, true);
        v.setFloat32(base + 8, 0, true);
        const op = i === 0 ? Number.POSITIVE_INFINITY : i === 1 ? Number.NEGATIVE_INFINITY : i === 2 ? Number.NaN : -3.0;
        v.setFloat32(base + 12, op, true);
        v.setFloat32(base + 16, i === 0 ? Number.NaN : 1.5, true);
        v.setFloat32(base + 20, -0.5, true);
        v.setFloat32(base + 24, 0.5, true);
      },
      4,
    );
    const ing3 = createPlyStreamIngestor();
    ing3.push(floatOpPly);
    const res3 = ing3.finish();
    expect(res3.cloud.colors[3]).toBe(255);
    expect(res3.cloud.colors[7]).toBe(0);

    // 4. Error paths: ASCII PLY rejected, maxPlyBytes exceeded, finish before header, truncated vertices
    const asciiErr = createPlyStreamIngestor();
    expect(() => asciiErr.push(buildAsciiPly(['0 0 0']))).toThrow(/does not accept ASCII PLY/);

    const sizeErr = createPlyStreamIngestor({ maxPlyBytes: 32 });
    expect(() => sizeErr.push(Buffer.alloc(64))).toThrow(/exceeded/);

    const noHdr = createPlyStreamIngestor();
    expect(() => noHdr.finish()).toThrow(/incomplete header/);

    const truncVerts = createPlyStreamIngestor();
    truncVerts.push(minimalPly.subarray(0, minimalPly.byteLength - 4));
    expect(() => truncVerts.finish()).toThrow(/Truncated binary PLY stream/);
  });

  it('covers decimateCloudToMaxSplats no-op and opacity-cutoff + Bresenham striding paths', () => {
    const n = 20;
    const positions = new Float32Array(n * 3);
    const scales = new Float32Array(n * 3).fill(0.1);
    const rotations = new Float32Array(n * 4);
    const colors = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      positions[i * 3] = i - 10;
      positions[i * 3 + 1] = i * 0.5;
      positions[i * 3 + 2] = -i;
      rotations[i * 4] = 1;
      colors[i * 4] = 128;
      colors[i * 4 + 1] = 128;
      colors[i * 4 + 2] = 128;
      // 5 low alpha (20), 10 tied boundary alpha (128), 5 high alpha (250)
      colors[i * 4 + 3] = i < 5 ? 20 : i < 15 ? 128 : 250;
    }
    const cloud: DecodedSplatCloud = {
      format: 'ply',
      count: n,
      originalCount: n,
      positions,
      scales,
      rotations,
      colors,
      boundsMin: [-10, 0, -19],
      boundsMax: [9, 9.5, 0],
    };

    // Unchanged when maxSplats invalid or >= count
    expect(decimateCloudToMaxSplats(cloud, 0)).toBe(cloud);
    expect(decimateCloudToMaxSplats(cloud, 100)).toBe(cloud);

    // Decimate to 10 -> keeps all 5 high-alpha + 5 Bresenham-strided from the 10 tied at 128
    const dec = decimateCloudToMaxSplats(cloud, 10);
    expect(dec.count).toBe(10);
    expect(dec.originalCount).toBe(20);
  });

  it('covers ingestSplatStream edge cases: zstd, small/unknown/truncated, SPZ multi-chunk/limit, ASCII keep/compact/limit, binary auto-upgrade, stream error/aborted', async () => {
    // 1. Zstd magic -> INVALID_SPLAT
    await expect(
      ingestSplatStream(streamFromChunks([Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])])),
    ).rejects.toThrow(/Zstandard/);

    // 2. Payload too small (< 16 bytes)
    await expect(ingestSplatStream(streamFromChunks([Buffer.from('short')]))).rejects.toThrow(/too small/);

    // 3. Unrecognized binary >= 16 bytes
    await expect(
      ingestSplatStream(streamFromChunks([Buffer.from('NOT_A_VALID_SPLAT_MAGIC_1234567890')])),
    ).rejects.toThrow(/Unrecognized splat binary payload/);

    // 4. Truncated PLY header >= 16 bytes without end_header -> kind === 'sniffing' at EOF
    await expect(
      ingestSplatStream(streamFromChunks([Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\n')])),
    ).rejects.toThrow(/Invalid or truncated/);

    // 5. Multi-chunk SPZ pass-through (with empty chunk + Uint8Array) & SPZ size limit rejection
    const spzMagic = Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), Buffer.alloc(32, 0xaa)]);
    const spzRes = await ingestSplatStream(
      streamFromChunks([Buffer.alloc(0), spzMagic.subarray(0, 10), new Uint8Array(spzMagic.subarray(10))]),
    );
    expect(spzRes.format).toBe('spz');
    expect(spzRes.buffer.byteLength).toBe(spzMagic.byteLength);

    await expect(
      ingestSplatStream(streamFromChunks([spzMagic, Buffer.alloc(2048)]), { splatMaxBytes: 1024 }),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    await expect(
      ingestSplatStream(streamFromChunks([spzMagic]), { splatMaxBytes: 1024, declaredContentLength: 2048 }),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 6. ASCII PLY: keep-ply, auto with maxSplats -> compact to SPZ, and exceeding asciiPlyMaxBytes
    const asciiPly = buildAsciiPly([
      '0 0 0',
      '1 0 0',
      '0 1 0',
      '0 0 1',
    ]);
    const asciiKeep = await ingestSplatStream(streamFromChunks([asciiPly.toString('ascii')]), {
      compactMode: 'keep-ply',
    });
    expect(asciiKeep.format).toBe('ply');
    expect(asciiKeep.recommendedTransform?.preset).toBe('opencv-y-down');

    const asciiCompact = await ingestSplatStream(streamFromChunks([asciiPly.subarray(0, 20), asciiPly.subarray(20)]), {
      compactMode: 'auto',
      maxSplats: 2,
    });
    expect(asciiCompact.format).toBe('spz');
    expect(asciiCompact.finalGaussianCount).toBe(2);

    await expect(
      ingestSplatStream(streamFromChunks([asciiPly, Buffer.alloc(2048)]), { asciiPlyMaxBytes: 1024 }),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    await expect(
      ingestSplatStream(streamFromChunks([asciiPly]), { asciiPlyMaxBytes: 1024, declaredContentLength: 2048 }),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 7. Binary PLY keep-ply exceeding splatMaxBytes + auto-mode trailing bytes pushing over autoLimit -> compact to SPZ
    const smallBinPly = buildBinaryPly(
      [
        { type: 'float', name: 'x' },
        { type: 'float', name: 'y' },
        { type: 'float', name: 'z' },
      ],
      (v, i, base) => {
        v.setFloat32(base, i, true);
        v.setFloat32(base + 4, 0, true);
        v.setFloat32(base + 8, 0, true);
      },
      20,
    );
    await expect(
      ingestSplatStream(streamFromChunks([smallBinPly, Buffer.alloc(2048)]), {
        compactMode: 'keep-ply',
        splatMaxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const autoUpgraded = await ingestSplatStream(
      streamFromChunks([smallBinPly, Buffer.alloc(2048)]),
      {
        compactMode: 'auto',
        compactAutoThresholdBytes: 1024,
      },
    );
    expect(autoUpgraded.format).toBe('spz');
    expect(autoUpgraded.ingestReport.compacted).toBe(true);

    // 8. Stream error & aborted events
    const errStream = new Readable({ read() {} });
    const errPromise = ingestSplatStream(errStream);
    errStream.emit('error', new Error('socket reset'));
    await expect(errPromise).rejects.toBeInstanceOf(SplatIngestError);

    const abortStream = new Readable({ read() {} });
    const abortPromise = ingestSplatStream(abortStream);
    abortStream.emit('aborted');
    await expect(abortPromise).rejects.toThrow(/aborted by client/);
  });
});
