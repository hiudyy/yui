import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  UpdateSourceError,
  downloadArchive,
  fetchChecksum,
  resolveBranchHead,
  resolveStableRelease,
  sha256Hex,
} from '../../../src/internal/update/source.js';

function jsonResponse(body, { status = 200, etag = null } = {}) {
  const headers = new Headers();

  if (etag) headers.set('etag', etag);

  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

function binaryResponse(buffer, { status = 200 } = {}) {
  const headers = new Headers({ 'content-length': String(buffer.length) });

  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => ({}),
    text: async () => buffer.toString('utf8'),
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  };
}

const RELEASE = {
  tag_name: 'v1.2.0',
  published_at: '2026-01-02T03:04:05Z',
  body: 'notas',
  assets: [
    {
      name: 'yui-v1.2.0.tar.gz',
      browser_download_url: 'https://github.com/hiudyy/yui/releases/download/v1.2.0/yui-v1.2.0.tar.gz',
      digest: 'sha256:deadbeef',
    },
    {
      name: 'SHA256SUMS.txt',
      browser_download_url: 'https://github.com/hiudyy/yui/releases/download/v1.2.0/SHA256SUMS.txt',
    },
  ],
};

test('resolveStableRelease lê tag, assets e digest', async () => {
  const result = await resolveStableRelease({
    repo: 'hiudyy/yui',
    fetchFn: async (url) => {
      assert.match(url, /releases\/latest$/);
      return jsonResponse(RELEASE, { etag: '"abc"' });
    },
  });

  assert.equal(result.channel, 'stable');
  assert.equal(result.tag, 'v1.2.0');
  assert.equal(result.version, '1.2.0');
  assert.equal(result.digest, 'sha256:deadbeef');
  assert.equal(result.hasAsset, true);
  assert.match(result.checksumUrl, /SHA256SUMS\.txt$/);
  assert.equal(result.etag, '"abc"');
});

test('resolveStableRelease trata 304 e repositório sem releases', async () => {
  const notModified = await resolveStableRelease({
    repo: 'hiudyy/yui',
    etag: '"x"',
    fetchFn: async () => jsonResponse({}, { status: 304 }),
  });

  assert.equal(notModified.notModified, true);

  const missing = await resolveStableRelease({
    repo: 'hiudyy/yui',
    fetchFn: async () => jsonResponse({}, { status: 404 }),
  });

  assert.equal(missing.unavailable, true);
  assert.match(missing.reason, /release/i);
});

test('resolveStableRelease valida o slug do repositório', async () => {
  await assert.rejects(() => resolveStableRelease({ repo: 'sem-barra' }), UpdateSourceError);
});

test('resolveBranchHead fixa o download no SHA', async () => {
  const sha = '0123456789abcdef0123456789abcdef01234567';

  const result = await resolveBranchHead({
    repo: 'hiudyy/yui',
    fetchFn: async () => jsonResponse({
      sha,
      commit: { message: 'feat: nova', committer: { date: '2026-02-02T00:00:00Z' } },
    }),
  });

  assert.equal(result.channel, 'beta');
  assert.equal(result.sha, sha);
  assert.equal(result.tag, 'beta-0123456');
  assert.equal(result.downloadUrl, `https://github.com/hiudyy/yui/archive/${sha}.tar.gz`);
  assert.equal(result.digest, null);
});

test('downloadArchive confere o SHA-256 quando informado', async () => {
  const buffer = Buffer.from('conteudo do update');
  const expected = sha256Hex(buffer);

  const ok = await downloadArchive({
    url: 'https://example.com/yui.tar.gz',
    expectedSha256: expected,
    fetchFn: async () => binaryResponse(buffer),
  });

  assert.equal(ok.sha256, expected);

  await assert.rejects(
    () => downloadArchive({
      url: 'https://example.com/yui.tar.gz',
      expectedSha256: 'f'.repeat(64),
      fetchFn: async () => binaryResponse(buffer),
    }),
    /checksum/,
  );
});

test('downloadArchive recusa URL inválida e corpo grande', async () => {
  await assert.rejects(() => downloadArchive({ url: 'ftp://x' }), UpdateSourceError);

  await assert.rejects(
    () => downloadArchive({
      url: 'https://example.com/yui.tar.gz',
      maxBytes: 3,
      fetchFn: async () => binaryResponse(Buffer.from('grande demais')),
    }),
    /grande demais/,
  );
});

test('fetchChecksum encontra o arquivo no SHA256SUMS', async () => {
  const text = `${'a'.repeat(64)}  outro.tar.gz\n${'b'.repeat(64)} *yui-v1.2.0.tar.gz\n`;

  const hash = await fetchChecksum({
    url: 'https://example.com/SHA256SUMS.txt',
    fileName: 'yui-v1.2.0.tar.gz',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => text,
    }),
  });

  assert.equal(hash, 'b'.repeat(64));
  assert.equal(await fetchChecksum({ url: null, fileName: 'x' }), null);
});
