import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  archiveUrl,
  fetchRemoteManifest,
  formatPluginSource,
  parsePluginSource,
  rawManifestUrl,
  resolveSourceHead,
  sourceHeadUrl,
} from '../../../src/internal/update/forge.js';

function jsonResponse(body, { status = 200, etag = null } = {}) {
  const headers = new Headers();

  if (etag) headers.set('etag', etag);

  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('parsePluginSource entende GitHub, subpasta e fragmento', () => {
  const plain = parsePluginSource('https://github.com/user/repo');

  assert.equal(plain.forge, 'github');
  assert.equal(plain.host, 'github.com');
  assert.equal(plain.projectPath, 'user/repo');
  assert.equal(plain.ref, 'main');
  assert.equal(plain.subdir, '');

  const tree = parsePluginSource('https://github.com/user/repo/tree/dev/plugins/foo');

  assert.equal(tree.ref, 'dev');
  assert.equal(tree.subdir, 'plugins/foo');

  const fragment = parsePluginSource('https://github.com/user/repo#path=plugins/bar&ref=beta');

  assert.equal(fragment.ref, 'beta');
  assert.equal(fragment.subdir, 'plugins/bar');
});

test('parsePluginSource entende GitLab com grupos aninhados e self-hosted', () => {
  const nested = parsePluginSource('https://gitlab.com/grp/sub/repo/-/tree/main/plugins/baz');

  assert.equal(nested.forge, 'gitlab');
  assert.equal(nested.projectPath, 'grp/sub/repo');
  assert.equal(nested.ref, 'main');
  assert.equal(nested.subdir, 'plugins/baz');

  const selfHosted = parsePluginSource('https://gitlab.example.com/grp/repo');

  assert.equal(selfHosted.host, 'gitlab.example.com');
  assert.equal(selfHosted.projectPath, 'grp/repo');
  assert.equal(selfHosted.ref, 'main');
});

test('parsePluginSource recusa URLs inválidas', () => {
  assert.throws(() => parsePluginSource(''), /source inválido/);
  assert.throws(() => parsePluginSource('http://github.com/a/b'), /https/);
  assert.throws(() => parsePluginSource('https://github.com/a'), /dono\/repo/);
  assert.throws(() => parsePluginSource('https://github.com/a/b/blob/main/x'), /tree/);
  assert.throws(() => parsePluginSource('https://github.com/a/b#path=../x'), /subpasta/);
});

test('URLs de API, raw e archive são fixadas no SHA', () => {
  const github = parsePluginSource('https://github.com/user/repo/tree/dev/plugins/foo');

  assert.equal(sourceHeadUrl(github), 'https://api.github.com/repos/user/repo/commits/dev');
  assert.equal(
    rawManifestUrl(github, 'abc123'),
    'https://raw.githubusercontent.com/user/repo/abc123/plugins/foo/plugin.json',
  );
  assert.equal(archiveUrl(github, 'abc123'), 'https://github.com/user/repo/archive/abc123.tar.gz');

  const gitlab = parsePluginSource('https://gitlab.com/grp/sub/repo/-/tree/main/plugins/baz');

  assert.equal(
    sourceHeadUrl(gitlab),
    'https://gitlab.com/api/v4/projects/grp%2Fsub%2Frepo/repository/commits/main',
  );
  assert.equal(
    rawManifestUrl(gitlab, 'abc123'),
    'https://gitlab.com/grp/sub/repo/-/raw/abc123/plugins/baz/plugin.json',
  );
  assert.equal(
    archiveUrl(gitlab, 'abc123'),
    'https://gitlab.com/api/v4/projects/grp%2Fsub%2Frepo/repository/archive.tar.gz?sha=abc123',
  );
});

test('resolveSourceHead lê SHA, ETag e notas do GitHub', async () => {
  const parsed = parsePluginSource('https://github.com/o/r');
  let seen = null;
  const fetchFn = async (url, options) => {
    seen = { url, options };

    return jsonResponse(
      { sha: 'ABCDEF1234567', commit: { message: 'feat: x', committer: { date: '2026-01-01' } } },
      { etag: 'W/"1"' },
    );
  };

  const head = await resolveSourceHead({ parsed, fetchFn, etag: 'W/"0"' });

  assert.equal(head.sha, 'abcdef1234567');
  assert.equal(head.etag, 'W/"1"');
  assert.equal(head.notes, 'feat: x');
  assert.equal(seen.url, 'https://api.github.com/repos/o/r/commits/main');
  assert.equal(seen.options.headers['if-none-match'], 'W/"0"');
});

test('resolveSourceHead aceita 304 e entende o GitLab', async () => {
  const github = parsePluginSource('https://github.com/o/r');
  const notModified = await resolveSourceHead({
    parsed: github,
    fetchFn: async () => ({ status: 304, ok: false, headers: new Headers() }),
  });

  assert.equal(notModified.notModified, true);

  const gitlab = parsePluginSource('https://gitlab.com/g/r');
  const head = await resolveSourceHead({
    parsed: gitlab,
    fetchFn: async () => jsonResponse({
      id: 'fedcba987654',
      title: 'x',
      message: 'msg',
      committed_date: '2026-01-02',
    }),
  });

  assert.equal(head.sha, 'fedcba987654');
  assert.equal(head.notes, 'msg');
  assert.equal(head.publishedAt, '2026-01-02');
});

test('resolveSourceHead propaga HTTP de erro', async () => {
  const parsed = parsePluginSource('https://github.com/o/r');

  await assert.rejects(
    () => resolveSourceHead({
      parsed,
      fetchFn: async () => ({ status: 404, ok: false, headers: new Headers() }),
    }),
    /HTTP 404/,
  );
});

test('fetchRemoteManifest busca o plugin.json na subpasta certa', async () => {
  const parsed = parsePluginSource('https://github.com/o/r#path=plugins/x');
  let seenUrl = null;
  const text = await fetchRemoteManifest({
    parsed,
    sha: 'abc123',
    fetchFn: async (url) => {
      seenUrl = url;

      return { ok: true, status: 200, headers: new Headers(), text: async () => '{"id":"x"}' };
    },
  });

  assert.equal(text, '{"id":"x"}');
  assert.equal(seenUrl, 'https://raw.githubusercontent.com/o/r/abc123/plugins/x/plugin.json');
});

test('formatPluginSource reconstrói a fonte com subpasta e ref', () => {
  const parsed = parsePluginSource('https://github.com/owner/repo');

  assert.equal(
    formatPluginSource({ parsed, subdir: 'plugins/demo' }),
    'https://github.com/owner/repo#path=plugins%2Fdemo&ref=main',
  );
  assert.equal(
    formatPluginSource({ parsed, subdir: '' }),
    'https://github.com/owner/repo#ref=main',
  );
  assert.equal(
    parsePluginSource(formatPluginSource({ parsed, subdir: 'plugins/demo' })).subdir,
    'plugins/demo',
  );
});
