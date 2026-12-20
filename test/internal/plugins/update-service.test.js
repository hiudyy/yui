import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildTarGz } from '../../helpers/tar-fixture.js';
import { testTmpDir } from '../../helpers/tmp.js';
import { createPluginUpdateService } from '../../../src/internal/plugins/update-service.js';

const SHA = 'a'.repeat(40);
const SOURCE = 'https://github.com/owner/repo#path=plugins/demo';

function createFixture(t, { source = SOURCE, version = '1.0.0' } = {}) {
  const root = testTmpDir('yui-plugin-update-');
  const projectDir = join(root, 'project');
  const pluginsDir = join(projectDir, 'plugins');
  const updateDir = join(projectDir, 'data', 'update');
  const pluginDir = join(pluginsDir, 'demo');

  t.after(() => rmSync(root, { recursive: true, force: true }));

  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(
    join(projectDir, 'package.json'),
    JSON.stringify({ name: 'yui', version: '1.0.0', type: 'module' }),
  );
  writeFileSync(
    join(pluginDir, 'plugin.json'),
    JSON.stringify({
      id: 'demo',
      name: 'Demo',
      version,
      apiVersion: 1,
      entry: 'index.js',
      description: 'plugin demo',
      ...(source ? { source } : {}),
    }),
  );
  writeFileSync(join(pluginDir, 'index.js'), 'export default { setup() {} };\n// v1\n');

  return { root, projectDir, pluginsDir, updateDir, pluginDir };
}

function remoteManifest({ version = '1.2.0', minHostVersion = null, id = 'demo' } = {}) {
  return {
    id,
    name: 'Demo',
    version,
    apiVersion: 1,
    entry: 'index.js',
    description: 'plugin demo atualizado',
    ...(minHostVersion ? { minHostVersion } : {}),
  };
}

function archiveFor({ version = '1.2.0', entryCode = 'export default { setup() {} };\n// v2\n', minHostVersion = null } = {}) {
  return buildTarGz([
    { path: 'repo-sha/', type: 'dir' },
    { path: 'repo-sha/plugins/demo/plugin.json', type: 'file', data: JSON.stringify(remoteManifest({ version, minHostVersion })) },
    { path: 'repo-sha/plugins/demo/index.js', type: 'file', data: entryCode },
  ]);
}

function fetchFor({ sha = SHA, manifest = remoteManifest(), archive = archiveFor(), etag = 'W/"v1"' } = {}) {
  return async (url, options = {}) => {
    if (url.includes('/commits/')) {
      if (options.headers?.['if-none-match'] === etag) {
        return { status: 304, ok: false, headers: new Headers({ etag }), json: async () => ({}) };
      }

      return {
        status: 200,
        ok: true,
        headers: new Headers({ etag }),
        json: async () => ({ sha, commit: { message: 'feat nova', committer: { date: '2026-01-01T00:00:00Z' } } }),
      };
    }

    if (url.includes('plugin.json')) {
      return { status: 200, ok: true, headers: new Headers(), text: async () => JSON.stringify(manifest) };
    }

    return {
      status: 200,
      ok: true,
      headers: new Headers({ 'content-length': String(archive.length) }),
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    };
  };
}

function createFakeDb() {
  const kv = new Map();

  return {
    kvSet: (id, key, value) => { kv.set(`${id}:${key}`, value); },
    kvGet: (id, key, fallback = undefined) => (kv.has(`${id}:${key}`) ? kv.get(`${id}:${key}`) : fallback),
  };
}

function makeService(fixture, { fetchFn, reloadPlugin = async () => {}, drainPlugin = async () => {}, hostVersion = () => '1.0.0', db = null, renameFn, copyFn, getSourceOverride } = {}) {
  return createPluginUpdateService({
    projectDir: fixture.projectDir,
    pluginsDir: fixture.pluginsDir,
    updateDir: fixture.updateDir,
    fetchFn,
    hostVersion,
    reloadPlugin,
    drainPlugin,
    db,
    renameFn,
    copyFn,
    getSourceOverride,
  });
}

test('check detecta versão nova e reutiliza o ETag no segundo check', async (t) => {
  const fixture = createFixture(t);
  const service = makeService(fixture, { fetchFn: fetchFor() });

  const first = await service.check({ id: 'demo' });

  assert.equal(first.upToDate, false);
  assert.equal(first.current, '1.0.0');
  assert.equal(first.remote, '1.2.0');
  assert.equal(first.sha, SHA);

  const cached = await service.check({ id: 'demo' });

  assert.equal(cached.notModified, true);
  assert.equal(cached.remote, '1.2.0');
  assert.equal(cached.upToDate, false);
});

test('check ignora plugins sem source', async (t) => {
  const fixture = createFixture(t, { source: null });
  const service = makeService(fixture, { fetchFn: fetchFor() });

  const result = await service.check({ id: 'demo' });

  assert.equal(result.skipped, true);
  assert.match(result.reason, /source/);
});

test('fonte configurada no banco substitui o plugin.json', async (t) => {
  const fixture = createFixture(t, { source: null });
  const service = makeService(fixture, {
    fetchFn: fetchFor(),
    getSourceOverride: () => SOURCE,
  });

  const result = await service.check({ id: 'demo' });

  assert.equal(result.skipped, undefined);
  assert.equal(result.upToDate, false);
  assert.equal(result.remote, '1.2.0');
  assert.equal(service.sourceInfo('demo').source, SOURCE);
});

test('checkAll cobre só plugins com fonte', async (t) => {
  const fixture = createFixture(t);
  const other = join(fixture.pluginsDir, 'other');

  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'plugin.json'), JSON.stringify({
    id: 'other', name: 'Outro', version: '1.0.0', apiVersion: 1, entry: 'index.js', description: 'x',
  }));
  writeFileSync(join(other, 'index.js'), 'export default { setup() {} };\n');

  const service = makeService(fixture, { fetchFn: fetchFor() });
  const results = await service.checkAll();

  assert.deepEqual(results.map((item) => item.id), ['demo']);
  assert.equal(results[0].remote, '1.2.0');
});

test('checkAll resolve o SHA uma vez por repositório', async (t) => {
  const fixture = createFixture(t);
  const extra = join(fixture.pluginsDir, 'extra');

  mkdirSync(extra, { recursive: true });
  writeFileSync(join(extra, 'plugin.json'), JSON.stringify({
    id: 'extra',
    name: 'Extra',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.js',
    description: 'x',
    source: 'https://github.com/owner/repo#path=plugins/extra',
  }));
  writeFileSync(join(extra, 'index.js'), 'export default { setup() {} };\n');

  let commits = 0;
  const fetchFn = async (url) => {
    if (url.includes('/commits/')) {
      commits += 1;

      return {
        status: 200,
        ok: true,
        headers: new Headers({ etag: 'W/"x"' }),
        json: async () => ({ sha: SHA, commit: { message: '', committer: { date: null } } }),
      };
    }

    const id = url.includes('/plugins/extra/') ? 'extra' : 'demo';

    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => JSON.stringify(remoteManifest({ version: '1.1.0', id })),
    };
  };

  const service = makeService(fixture, { fetchFn });
  const results = await service.checkAll();

  assert.equal(commits, 1);
  assert.deepEqual(results.map((item) => item.id), ['demo', 'extra']);
  assert.equal(results[0].remote, '1.1.0');
  assert.equal(results[1].remote, '1.1.0');
});

test('apply troca o plugin, drena, recarrega e registra a fonte', async (t) => {
  const fixture = createFixture(t);
  const calls = [];
  const db = createFakeDb();
  const service = makeService(fixture, {
    fetchFn: fetchFor(),
    db,
    drainPlugin: async (id) => { calls.push(['drain', id]); },
    reloadPlugin: async (id) => { calls.push(['reload', id]); },
  });

  const result = await service.apply({ id: 'demo' });

  assert.equal(result.updated, true);
  assert.equal(result.from, '1.0.0');
  assert.equal(result.to, '1.2.0');
  assert.equal(result.sha, SHA);
  assert.deepEqual(calls, [['drain', 'demo'], ['reload', 'demo']]);
  assert.equal(readFileSync(join(fixture.pluginDir, 'index.js'), 'utf8'), 'export default { setup() {} };\n// v2\n');
  assert.equal(
    JSON.parse(readFileSync(join(fixture.pluginDir, 'plugin.json'), 'utf8')).version,
    '1.2.0',
  );
  assert.equal(db.kvGet('demo', '_update_source').sha, SHA);
  assert.equal(existsSync(join(fixture.updateDir, 'plugins', 'demo')), false);
});

test('apply reverte o plugin quando o reload falha', async (t) => {
  const fixture = createFixture(t);
  let reloads = 0;
  const service = makeService(fixture, {
    fetchFn: fetchFor(),
    reloadPlugin: async () => {
      reloads += 1;

      if (reloads === 1) throw new Error('quebrou ao carregar');
    },
  });

  await assert.rejects(
    () => service.apply({ id: 'demo' }),
    (error) => {
      assert.equal(error.name, 'PluginUpdateError');
      assert.equal(error.rolledBack, true);
      assert.match(error.message, /versão anterior foi restaurada/);

      return true;
    },
  );

  assert.equal(reloads, 2);
  assert.equal(readFileSync(join(fixture.pluginDir, 'index.js'), 'utf8'), 'export default { setup() {} };\n// v1\n');
  assert.equal(
    JSON.parse(readFileSync(join(fixture.pluginDir, 'plugin.json'), 'utf8')).version,
    '1.0.0',
  );
});

test('apply recusa plugin que exige host mais novo, sem tocar nos arquivos', async (t) => {
  const fixture = createFixture(t);
  const service = makeService(fixture, {
    fetchFn: fetchFor({ manifest: remoteManifest({ minHostVersion: '9.0.0' }) }),
  });

  await assert.rejects(() => service.apply({ id: 'demo' }), /9\.0\.0/);

  assert.equal(readFileSync(join(fixture.pluginDir, 'index.js'), 'utf8'), 'export default { setup() {} };\n// v1\n');
});

test('apply recusa entry com erro de sintaxe, sem trocar a pasta', async (t) => {
  const fixture = createFixture(t);
  const service = makeService(fixture, {
    fetchFn: fetchFor({ archive: archiveFor({ entryCode: 'export default {{{' }) }),
  });

  await assert.rejects(() => service.apply({ id: 'demo' }), /erro de sintaxe/);

  assert.equal(readFileSync(join(fixture.pluginDir, 'index.js'), 'utf8'), 'export default { setup() {} };\n// v1\n');
});

test('apply funciona com rename EXDEV usando copy+remove', async (t) => {
  const fixture = createFixture(t);
  const service = makeService(fixture, {
    fetchFn: fetchFor(),
    renameFn: () => {
      const error = new Error('cross-device link');
      error.code = 'EXDEV';
      throw error;
    },
  });

  const result = await service.apply({ id: 'demo' });

  assert.equal(result.updated, true);
  assert.equal(readFileSync(join(fixture.pluginDir, 'index.js'), 'utf8'), 'export default { setup() {} };\n// v2\n');
});

test('apply não baixa nada quando o SHA já é o instalado', async (t) => {
  const fixture = createFixture(t);
  const db = createFakeDb();
  let downloads = 0;
  const fetchFn = async (url, options) => {
    if (url.includes('/commits/')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        json: async () => ({ sha: SHA, commit: { message: '', committer: { date: null } } }),
      };
    }

    downloads += 1;

    return { status: 500, ok: false, headers: new Headers() };
  };

  db.kvSet('demo', '_update_source', { sha: SHA, version: '1.2.0' });

  const service = makeService(fixture, { fetchFn, db });
  const result = await service.apply({ id: 'demo' });

  assert.equal(result.updated, false);
  assert.equal(result.upToDate, true);
  assert.equal(downloads, 0);
});

test('sourceInfo expõe a fonte e o SHA instalado', async (t) => {
  const fixture = createFixture(t);
  const db = createFakeDb();

  db.kvSet('demo', '_update_source', { sha: SHA });

  const service = makeService(fixture, { fetchFn: fetchFor(), db });
  const info = service.sourceInfo('demo');

  assert.equal(info.id, 'demo');
  assert.equal(info.forge, 'github');
  assert.equal(info.projectPath, 'owner/repo');
  assert.equal(info.subdir, 'plugins/demo');
  assert.equal(info.installed.sha, SHA);
  assert.equal(service.sourceInfo('nope'), null);
});

test('service valida dependências obrigatórias', () => {
  assert.throws(() => createPluginUpdateService({ pluginsDir: '/p', updateDir: '/u' }), /projectDir/);
  assert.throws(() => createPluginUpdateService({ projectDir: '/p', updateDir: '/u' }), /pluginsDir/);
  assert.throws(() => createPluginUpdateService({ projectDir: '/p', pluginsDir: '/p/plugins' }), /updateDir/);
});

function repoArchive({ demoVersion = '1.2.0', withExtra = true } = {}) {
  const files = [
    { path: 'repo-sha/', type: 'dir' },
    {
      path: 'repo-sha/plugins/demo/plugin.json',
      type: 'file',
      data: JSON.stringify(remoteManifest({ version: demoVersion })),
    },
    { path: 'repo-sha/plugins/demo/index.js', type: 'file', data: 'export default { setup() {} };\n// v2\n' },
  ];

  if (withExtra) {
    files.push(
      {
        path: 'repo-sha/plugins/extra/plugin.json',
        type: 'file',
        data: JSON.stringify(remoteManifest({ id: 'extra', version: '0.1.0' })),
      },
      { path: 'repo-sha/plugins/extra/index.js', type: 'file', data: 'export default { setup() {} };\n' },
    );
  }

  return buildTarGz(files);
}

function repoFetch(archive, { onDownload = () => {} } = {}) {
  return async (url) => {
    if (url.includes('/commits/')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        json: async () => ({ sha: SHA, commit: { message: 'repo nova' } }),
      };
    }

    onDownload();

    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    };
  };
}

test('syncRepository baixa o repo uma vez, atualiza existente e instala novo', async (t) => {
  const fixture = createFixture(t);
  const db = createFakeDb();
  const reloaded = [];
  let downloads = 0;
  const service = makeService(fixture, {
    fetchFn: repoFetch(repoArchive(), { onDownload: () => { downloads += 1; } }),
    reloadPlugin: async (id) => { reloaded.push(id); },
    db,
  });

  const result = await service.syncRepository({
    repository: { name: 'oficial', source: 'https://github.com/owner/repo' },
  });

  assert.equal(downloads, 1);
  assert.deepEqual([...reloaded].sort(), ['demo', 'extra']);
  assert.equal(existsSync(join(fixture.pluginsDir, 'extra', 'index.js')), true);

  const demo = result.results.find((item) => item.id === 'demo');
  const extra = result.results.find((item) => item.id === 'extra');

  assert.equal(demo.updated, true);
  assert.equal(demo.to, '1.2.0');
  assert.equal(extra.isNew, true);
  assert.equal(extra.to, '0.1.0');

  const recorded = db.kvGet('demo', '_update_source');

  assert.match(recorded.source, /#path=plugins%2Fdemo&ref=main$/);
  assert.equal(db.kvGet('extra', '_update_source').version, '0.1.0');
});

test('syncRepository pula plugin já atualizado', async (t) => {
  const fixture = createFixture(t, { version: '1.2.0' });
  const reloaded = [];
  const service = makeService(fixture, {
    fetchFn: repoFetch(repoArchive({ withExtra: false })),
    reloadPlugin: async (id) => { reloaded.push(id); },
  });

  const result = await service.syncRepository({
    repository: { name: 'oficial', source: 'https://github.com/owner/repo' },
  });

  assert.equal(result.results[0].upToDate, true);
  assert.deepEqual(reloaded, []);
});
