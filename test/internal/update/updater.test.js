import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildTarGz } from '../../helpers/tar-fixture.js';
import { sha256Hex } from '../../../src/internal/update/source.js';
import { createUpdater } from '../../../src/internal/update/updater.js';

function createProject(t, { version = '1.0.0' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'yui-updater-'));

  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const write = (path, content) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  };

  write('package.json', JSON.stringify({ name: 'yui', version, engines: { node: '>=22.13.0' } }));
  write('package-lock.json', '{"lockfileVersion":3}');
  write('src/start.js', '// v1');
  write('plugins/ping/plugin.json', '{"id":"ping"}');
  write('plugins/mine/plugin.json', '{"id":"mine"}');
  write('data/yui.sqlite', 'db-v1');

  return dir;
}

function stagedArchive(version) {
  return buildTarGz([
    { path: 'yui-main/', type: 'dir' },
    {
      path: 'yui-main/package.json',
      type: 'file',
      data: JSON.stringify({ name: 'yui', version, engines: { node: '>=22.13.0' } }),
    },
    { path: 'yui-main/package-lock.json', type: 'file', data: '{"lockfileVersion":3}' },
    { path: 'yui-main/src/start.js', type: 'file', data: '// v2' },
    { path: 'yui-main/plugins/ping/plugin.json', type: 'file', data: '{"id":"ping","v":2}' },
  ]);
}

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

function binaryResponse(buffer) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-length': String(buffer.length) }),
    json: async () => ({}),
    text: async () => '',
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  };
}

function stableRelease(version, archive) {
  return {
    tag_name: `v${version}`,
    body: 'notas da versão',
    assets: [
      {
        name: `yui-v${version}.tar.gz`,
        browser_download_url: `https://github.com/hiudyy/yui/releases/download/v${version}/yui-v${version}.tar.gz`,
        digest: `sha256:${sha256Hex(archive)}`,
      },
    ],
  };
}

function fetchFor({ release, commit, archive, status = 200 }) {
  return async (url) => {
    if (url.includes('/releases/latest')) {
      return status === 200 ? jsonResponse(release) : jsonResponse({}, { status });
    }

    if (url.includes('/commits/')) return jsonResponse(commit);

    return binaryResponse(archive);
  };
}

function makeUpdater(t, projectDir, { fetchFn, spawn = () => ({ status: 0 }), hasIpc = true } = {}) {
  return createUpdater({
    projectDir,
    repo: 'hiudyy/yui',
    updateDir: join(projectDir, 'data/update'),
    fetchFn,
    spawn,
    hasIpc,
  });
}

test('apply estável baixa, valida, faz backup e troca o código', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const updater = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: stableRelease('2.0.0', archive), archive }),
  });

  const result = await updater.apply({ channel: 'stable' });

  assert.equal(result.updated, true);
  assert.equal(result.from, '1.0.0');
  assert.equal(result.to, '2.0.0');
  assert.equal(result.ranNpmCi, true);
  assert.equal(result.restart, true);
  assert.equal(JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8')).version, '2.0.0');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v2');
  assert.equal(readFileSync(join(projectDir, 'plugins/mine/plugin.json'), 'utf8'), '{"id":"mine"}');

  const pending = updater.status().pending;

  assert.equal(pending.from, '1.0.0');
  assert.equal(pending.to, '2.0.0');
  assert.equal(pending.attempts, 0);
});

test('beginBoot conta tentativas e confirmBoot fecha o update', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const updater = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: stableRelease('2.0.0', archive), archive }),
  });

  await updater.apply({ channel: 'stable' });

  const boot = updater.beginBoot();

  assert.equal(boot.rolledBack, false);
  assert.equal(boot.action, 'attempt');
  assert.equal(boot.attempts, 1);

  updater.confirmBoot();

  const status = updater.status();

  assert.equal(status.pending, null);
  assert.equal(status.installed.version, '2.0.0');
  assert.equal(status.installed.channel, 'stable');
});

test('beginBoot faz rollback de código e dados após 2 boots falhos', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const updater = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: stableRelease('2.0.0', archive), archive }),
  });

  await updater.apply({ channel: 'stable' });

  // The new version wrote to the database before crashing.
  writeFileSync(join(projectDir, 'data/yui.sqlite'), 'db-v2');

  assert.equal(updater.beginBoot().rolledBack, false);
  assert.equal(updater.beginBoot().rolledBack, false);

  const rollback = updater.beginBoot();

  assert.equal(rollback.rolledBack, true);
  assert.equal(rollback.to, '1.0.0');
  assert.equal(JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8')).version, '1.0.0');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v1');
  assert.equal(readFileSync(join(projectDir, 'data/yui.sqlite'), 'utf8'), 'db-v1');
  assert.equal(readFileSync(join(projectDir, 'plugins/mine/plugin.json'), 'utf8'), '{"id":"mine"}');
  assert.equal(updater.status().pending, null);
});

test('check detecta versão igual e release ausente', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('1.0.0');
  const upToDate = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: stableRelease('1.0.0', archive), archive }),
  });

  const same = await upToDate.check({ channel: 'stable' });

  assert.equal(same.upToDate, true);
  assert.equal(same.current, '1.0.0');

  const missing = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: null, archive, status: 404 }),
  });

  const result = await missing.check({ channel: 'stable' });

  assert.equal(result.unavailable, true);
  assert.match(result.reason, /release/i);
});

test('canal beta aplica o SHA e grava a tag beta', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const updater = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({
      commit: { sha, commit: { message: 'feat', committer: { date: '2026-03-03T00:00:00Z' } } },
      archive,
    }),
  });

  const result = await updater.apply({ channel: 'beta' });

  assert.equal(result.updated, true);
  assert.equal(result.channel, 'beta');
  assert.equal(result.to, 'beta-0123456');
  assert.equal(updater.status().pending.sha, sha);
});

test('apply exige supervisor, a menos que seja o fallback manual', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const fetchFn = fetchFor({ release: stableRelease('2.0.0', archive), archive });

  const withoutSupervisor = makeUpdater(t, projectDir, { fetchFn, hasIpc: false });

  await assert.rejects(() => withoutSupervisor.apply({ channel: 'stable' }), /supervisor/);

  const manual = makeUpdater(t, projectDir, { fetchFn, hasIpc: false });
  const result = await manual.apply({ channel: 'stable', allowNoSupervisor: true });

  assert.equal(result.updated, true);
});

test('falha do npm ci desfaz a troca de código', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const updater = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: stableRelease('2.0.0', archive), archive }),
    spawn: () => ({ status: 1 }),
  });

  await assert.rejects(() => updater.apply({ channel: 'stable' }), /npm ci/);

  assert.equal(JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8')).version, '1.0.0');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v1');
  assert.equal(updater.status().pending, null);
});

test('lock impede dois updates simultâneos', async (t) => {
  const projectDir = createProject(t);
  const archive = stagedArchive('2.0.0');
  const updater = makeUpdater(t, projectDir, {
    fetchFn: fetchFor({ release: stableRelease('2.0.0', archive), archive }),
  });

  const first = updater.apply({ channel: 'stable' });

  await assert.rejects(() => updater.apply({ channel: 'stable' }), /andamento/);

  await first;
});
