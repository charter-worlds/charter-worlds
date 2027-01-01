// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Stage the scoped distribution without rewriting the original checkout or its lockfile.
import assert from 'node:assert/strict';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const scoped = '@charter-worlds/charter-worlds';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const list = JSON.parse(readFileSync(0, 'utf8'));
const target = resolve(process.argv[2]);
assert.equal(pkg.name, 'charter-worlds');
assert.equal(pkg.repository.url, 'git+https://github.com/charter-worlds/charter-worlds.git');
assert.equal(pkg.bin['charter-worlds'], 'dist/server/cli.js');
assert.equal(list.length, 1);
assert.equal(list[0].id, pkg.name + '@' + pkg.version);
assert.equal(lock.packages[''].name, pkg.name);
assert.equal(lock.packages[''].version, pkg.version);
const files = list[0].files.map(({ path }) => path);
for (const required of ['package.json', 'README.md', 'LICENSE', pkg.bin['charter-worlds'], pkg.main.replace(/^\.\//, '')]) {
  assert.ok(files.includes(required), 'Build before packing. Missing ' + required);
}
// npm pack --dry-run supplies the allowlist. A new directory prevents leftover files.
mkdirSync(target);
for (const file of files) {
  assert.ok(!isAbsolute(file) && !/[\\:]/.test(file) && !file.split('/').some(part => part.startsWith('.') || !part));
  assert.ok(file === 'package.json' || pkg.files.some(entry => file === entry || file.startsWith(entry + '/')));
  assert.ok(lstatSync(file).isFile(), file);
  if (file === 'package.json') continue;
  const out = join(target, file);
  mkdirSync(dirname(out), { recursive: true });
  if (/^README(\..+)?\.md$/.test(file)) {
    const text = readFileSync(file, 'utf8')
      .replaceAll('npx charter-worlds', 'npx ' + scoped)
      .replaceAll('npmjs.com/package/charter-worlds', 'npmjs.com/package/' + scoped)
      .replaceAll('shields.io/npm/v/charter-worlds', 'shields.io/npm/v/' + scoped);
    writeFileSync(out, text);
  } else {
    copyFileSync(file, out);
  }
}
pkg.name = scoped;
lock.name = scoped;
lock.packages[''].name = scoped;
for (const [file, data] of [['package.json', pkg], ['package-lock.json', lock]]) {
  writeFileSync(join(target, file), JSON.stringify(data, null, 2) + '\n');
}
