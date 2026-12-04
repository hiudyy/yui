import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildTarGz } from '../../helpers/tar-fixture.js';
import {
  TarError,
  extractTarGzTo,
  listTarGz,
  readTar,
  sanitizeEntryPath,
  stripTopLevelDirectory,
} from '../../../src/internal/update/tar.js';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'yui-tar-'));

  t.after(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
}

test('extractTarGzTo extrai a árvore ignorando a pasta raiz', (t) => {
  const archive = buildTarGz([
    { path: 'yui-main/', type: 'dir' },
    { path: 'yui-main/package.json', type: 'file', data: '{"version":"1.0.0"}' },
    { path: 'yui-main/src/start.js', type: 'file', data: 'export const x = 1;' },
  ]);
  const dir = tempDir(t);

  const written = extractTarGzTo(archive, dir);

  assert.deepEqual(written.sort(), ['package.json', 'src/start.js']);
  assert.equal(readFileSync(join(dir, 'package.json'), 'utf8'), '{"version":"1.0.0"}');
  assert.equal(readFileSync(join(dir, 'src/start.js'), 'utf8'), 'export const x = 1;');
});

test('extractTarGzTo respeita caminhos longos via PAX', (t) => {
  const longName = `src/${'a'.repeat(120)}.js`;
  const archive = buildTarGz([
    { path: 'yui-main/', type: 'dir' },
    { path: 'yui-main/placeholder.js', type: 'pax', fields: { path: `yui-main/${longName}` } },
    { path: 'yui-main/placeholder.js', type: 'file', data: 'long' },
  ]);
  const dir = tempDir(t);

  extractTarGzTo(archive, dir);

  assert.equal(readFileSync(join(dir, longName), 'utf8'), 'long');
});

test('extractTarGzTo rejeita symlink', (t) => {
  const archive = buildTarGz([
    { path: 'yui-main/', type: 'dir' },
    { path: 'yui-main/evil', type: 'symlink', linkname: '/etc/passwd' },
  ]);

  assert.throws(() => extractTarGzTo(archive, tempDir(t)), TarError);
});

test('sanitizeEntryPath bloqueia caminhos inseguros', () => {
  assert.equal(sanitizeEntryPath('src/start.js'), 'src/start.js');
  assert.equal(sanitizeEntryPath('a\\b'), 'a/b');

  for (const bad of ['../x', '/etc/passwd', 'C:\\Windows\\x', '', 'a/../../b']) {
    assert.throws(() => sanitizeEntryPath(bad), TarError, bad);
  }
});

test('stripTopLevelDirectory exige uma única raiz', () => {
  const entries = readTar(gunzipSync(buildTarGz([
    { path: 'a/', type: 'dir' },
    { path: 'b/', type: 'dir' },
  ])));

  assert.throws(() => stripTopLevelDirectory(entries), TarError);
});

test('listTarGz lista sem escrever e readTar valida checksum', () => {
  const archive = buildTarGz([
    { path: 'yui-main/', type: 'dir' },
    { path: 'yui-main/a.txt', type: 'file', data: 'abc' },
  ]);

  const entries = listTarGz(archive);

  assert.deepEqual(entries.map((entry) => entry.path), ['a.txt']);
  assert.equal(entries[0].size, 3);

  const raw = gunzipSync(archive);

  raw[0] ^= 0xff;

  assert.throws(() => readTar(raw), TarError);
});
