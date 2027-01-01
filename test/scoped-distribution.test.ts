// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = resolve('scripts/stage-scoped.mjs');
const name = 'charter-worlds';
const scoped = '@charter-worlds/charter-worlds';
const version = '1.2.3';
const cli = 'dist/server/cli.js';
const files = ['package.json', 'LICENSE', 'README.md', 'README.ja.md', cli, 'dist/shared/schema.js'];
const metadata = { name, version };
let root: string;
function run(paths = files, id = name + '@' + version) {
  const input = JSON.stringify([{ id, files: paths.map(path => ({ path })) }]);
  return spawnSync(process.execPath, [script, 'stage'], {
    cwd: root, timeout: 5000, input, encoding: 'utf8',
  });
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cw-scope-'));
  mkdirSync(join(root, 'dist/server'), { recursive: true });
  mkdirSync(join(root, 'dist/shared'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    ...metadata,
    bin: { [name]: cli },
    main: './dist/shared/schema.js',
    repository: { url: 'git+https://github.com/charter-worlds/charter-worlds.git' },
    files: ['dist', 'README.md', 'README.ja.md', 'LICENSE'],
  }));
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ ...metadata, packages: { '': metadata } }));
  writeFileSync(join(root, 'LICENSE'), 'MIT');
  writeFileSync(join(root, cli), 'console.log(123)');
  writeFileSync(join(root, 'dist/shared/schema.js'), 'export const value = 7');
  for (const doc of ['README.md', 'README.ja.md']) {
    writeFileSync(join(root, doc), 'npx charter-worlds init https://www.npmjs.com/package/charter-worlds');
  }
  writeFileSync(join(root, 'internal.txt'), 'exclude me');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('stages a scoped manifest, matching SBOM input and the original CLI, leaving the source intact', () => {
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  expect(JSON.parse(read('stage/package.json'))).toMatchObject({
    name: scoped, version, bin: { [name]: cli },
  });
  expect(JSON.parse(read('stage/package-lock.json'))).toMatchObject({
    name: scoped, packages: { '': { name: scoped } },
  });
  expect(read('stage/' + cli)).toBe(read(cli));
  expect(read('stage/README.ja.md')).toBe('npx ' + scoped + ' init https://www.npmjs.com/package/' + scoped);
  expect(JSON.parse(read('package.json')).name).toBe(name);
  expect(JSON.parse(read('package-lock.json')).packages[''].name).toBe(name);
  expect(read('README.md')).toMatch(/^npx charter-worlds init/);
  expect(() => read('stage/internal.txt')).toThrow();
  expect(run().status).toBe(1);
});

it('rejects a mismatched name, missing CLI, out-of-tree path and unlisted input', () => {
  expect(run(files, 'other@1.2.3').status).toBe(1);
  expect(run(files.filter(file => file !== cli)).status).toBe(1);
  for (const bad of ['../private', 'internal.txt']) {
    expect(run([bad, ...files]).status).toBe(1);
    rmSync(join(root, 'stage'), { recursive: true, force: true });
  }
});
