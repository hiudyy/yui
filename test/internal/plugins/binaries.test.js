import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, stat, writeFile, mkdir, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { BinaryUnavailableError, createBinaryResolver } from '../../../src/internal/plugins/binaries.js';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const realAccess = async (path) => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};
const tempDir = () => mkdtemp(join(tmpdir(), 'yui-binaries-'));

function gzipSources() {
  const ffmpeg = gzipSync(Buffer.from('#!/bin/sh\necho ffmpeg\n'));
  const ffprobe = gzipSync(Buffer.from('#!/bin/sh\necho ffprobe\n'));
  const files = {
    'https://example.test/ffmpeg.gz': ffmpeg,
    'https://example.test/ffprobe.gz': ffprobe,
  };
  const packages = {
    ffmpeg: {
      version: 'test-1',
      kind: 'gzip',
      tools: ['ffmpeg', 'ffprobe'],
      sources: {
        'linux-arm64': {
          ffmpeg: { url: 'https://example.test/ffmpeg.gz', sha256: sha256(ffmpeg) },
          ffprobe: { url: 'https://example.test/ffprobe.gz', sha256: sha256(ffprobe) },
        },
      },
    },
  };

  return { files, packages };
}

function createFetch(files) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const bytes = files[url];

    if (!bytes) return { ok: false, status: 404 };

    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    };
  };

  return { fetchImpl, calls };
}

test('caminho configurado absoluto tem prioridade', async () => {
  const cacheDir = await tempDir();
  const resolver = createBinaryResolver({
    cacheDir,
    accessFn: async (path) => path === '/opt/ffmpeg',
    fetchImpl: async () => assert.fail('não deveria baixar'),
  });

  assert.equal(await resolver.resolve('ffmpeg', { configured: '/opt/ffmpeg' }), '/opt/ffmpeg');
});

test('nome configurado é procurado no PATH', async () => {
  const cacheDir = await tempDir();
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    pathEnv: '/usr/bin:/bin',
    accessFn: async (path) => path === '/usr/bin/ffmpeg',
  });

  assert.equal(await resolver.resolve('ffmpeg', { configured: 'ffmpeg' }), '/usr/bin/ffmpeg');
});

test('global no PATH ganha do download', async () => {
  const cacheDir = await tempDir();
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    pathEnv: '/usr/bin',
    accessFn: async (path) => path === '/usr/bin/magick',
    fetchImpl: async () => assert.fail('não deveria baixar'),
  });

  assert.equal(await resolver.resolve('magick', { download: true }), '/usr/bin/magick');
});

test('sem binário e sem download lança erro tipado', async () => {
  const cacheDir = await tempDir();
  const resolver = createBinaryResolver({ cacheDir, platform: 'linux', pathEnv: '' });

  await assert.rejects(() => resolver.resolve('ffprobe'), BinaryUnavailableError);
});

test('baixa, verifica checksum, instala e cacheia', async () => {
  const cacheDir = await tempDir();
  const { files, packages } = gzipSources();
  const { fetchImpl, calls } = createFetch(files);
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    arch: 'arm64',
    pathEnv: '',
    fetchImpl,
    packages,
  });

  const ffmpeg = await resolver.resolve('ffmpeg', { download: true });

  assert.equal(calls.length, 2);
  assert.equal((await readFile(ffmpeg, 'utf8')).includes('ffmpeg'), true);
  assert.notEqual((await stat(ffmpeg)).mode & 0o111, 0);

  const ffprobe = await resolver.resolve('ffprobe', { download: true });

  assert.equal(calls.length, 2, 'ffprobe usa o pacote já instalado');
  assert.match(await readFile(ffprobe, 'utf8'), /ffprobe/);

  await resolver.resolve('ffmpeg', { download: true });
  assert.equal(calls.length, 2, 'cache evita novo download');
});

test('checksum inválido não instala nada', async () => {
  const cacheDir = await tempDir();
  const { files, packages } = gzipSources();
  packages.ffmpeg.sources['linux-arm64'].ffmpeg.sha256 = 'a'.repeat(64);
  const { fetchImpl } = createFetch(files);
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    arch: 'arm64',
    pathEnv: '',
    fetchImpl,
    packages,
  });

  await assert.rejects(() => resolver.resolve('ffmpeg', { download: true }), /checksum inválido/);
  assert.equal(await realAccess(join(cacheDir, 'ffmpeg', 'linux-arm64')), false);
});

test('dois resolves simultâneos baixam uma vez só', async () => {
  const cacheDir = await tempDir();
  const { files, packages } = gzipSources();
  const { fetchImpl, calls } = createFetch(files);
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    arch: 'arm64',
    pathEnv: '',
    fetchImpl,
    packages,
  });

  await Promise.all([
    resolver.resolve('ffmpeg', { download: true }),
    resolver.resolve('ffmpeg', { download: true }),
  ]);

  assert.equal(calls.length, 2);
});

test('tar.xz extrai e cria wrapper do ImageMagick', async () => {
  const cacheDir = await tempDir();
  const archive = Buffer.from('fake-tar-xz');
  const packages = {
    imagemagick: {
      version: 'test-1',
      kind: 'tar.xz',
      tools: ['magick'],
      sources: {
        'linux-arm64': { url: 'https://example.test/im.tar.xz', sha256: sha256(archive) },
      },
    },
  };
  const { fetchImpl } = createFetch({ 'https://example.test/im.tar.xz': archive });
  const extracted = [];
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    arch: 'arm64',
    pathEnv: '',
    fetchImpl,
    packages,
    extractTarXz: async (file, target) => {
      extracted.push([file, target]);
      await mkdir(join(target, 'bin'), { recursive: true });
      await writeFile(join(target, 'bin', 'magick'), '#!/bin/sh\nexit 0\n');
      await chmod(join(target, 'bin', 'magick'), 0o755);
      await mkdir(join(target, 'etc', 'ImageMagick-7'), { recursive: true });
      await writeFile(join(target, 'etc', 'ImageMagick-7', 'delegates.xml'), '<x/>');
    },
  });

  const magick = await resolver.resolve('magick', { download: true });
  const wrapper = await readFile(magick, 'utf8');

  assert.equal(extracted.length, 1);
  assert.match(wrapper, /MAGICK_CONFIGURE_PATH/);
  assert.match(wrapper, /bin\/magick/);
  assert.notEqual((await stat(magick)).mode & 0o111, 0);
});

test('arquitetura sem build disponível lança erro claro', async () => {
  const cacheDir = await tempDir();
  const { files, packages } = gzipSources();
  const { fetchImpl } = createFetch(files);
  const resolver = createBinaryResolver({
    cacheDir,
    platform: 'linux',
    arch: 'x64',
    pathEnv: '',
    fetchImpl,
    packages,
  });

  await assert.rejects(() => resolver.resolve('ffmpeg', { download: true }), /nenhum build|não há build/);
});
