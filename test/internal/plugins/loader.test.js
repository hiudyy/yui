import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  discoverPluginDirs,
  loadPlugin,
  loadPlugins,
  readPluginManifest,
} from '../../../src/internal/plugins/loader.js';
import { createTempWorkspace, writePlugin } from '../../helpers/plugin-harness.js';

function manifest(overrides = {}) {
  return {
    id: 'ping',
    name: 'Ping',
    version: '1.0.0',
    apiVersion: 1,
    description: 'Responde pong.',
    entry: 'index.js',
    ...overrides,
  };
}

test('discoverPluginDirs devolve vazio quando o diretório não existe', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  assert.deepEqual(await discoverPluginDirs(join(workspace.root, 'missing')), []);
});

test('discoverPluginDirs lista apenas pastas carregáveis e ordena', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  await mkdir(join(workspace.pluginsDir, 'zzz'));
  await mkdir(join(workspace.pluginsDir, 'aaa'));
  await mkdir(join(workspace.pluginsDir, '.hidden'));
  await mkdir(join(workspace.pluginsDir, '_private'));
  await writeFile(join(workspace.pluginsDir, 'file.txt'), 'x');

  assert.deepEqual(await discoverPluginDirs(workspace.pluginsDir), ['aaa', 'zzz']);
});

test('loadPlugin lê manifesto e importa o módulo', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const dir = await writePlugin(workspace, 'ping', {
    manifest: manifest(),
    code: 'export default { async setup() {} };\n',
  });

  const loaded = await loadPlugin({ dir, id: 'ping' });

  assert.equal(loaded.manifest.id, 'ping');
  assert.equal(typeof loaded.definition.setup, 'function');
});

test('loadPlugins coleta erros por plugin sem abortar os válidos', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  await writePlugin(workspace, 'good', {
    manifest: manifest({ id: 'good', name: 'Good' }),
    code: 'export default { async setup() {} };\n',
  });
  await mkdir(join(workspace.pluginsDir, 'bad'));
  await writeFile(join(workspace.pluginsDir, 'bad', 'plugin.json'), '{ nope');

  const result = await loadPlugins(workspace.pluginsDir);

  assert.deepEqual(result.plugins.map((p) => p.id), ['good']);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].id, 'bad');
});

test('readPluginManifest rejeita id diferente da pasta', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const dir = await writePlugin(workspace, 'ping', {
    manifest: manifest(),
    code: 'export default { async setup() {} };\n',
  });

  await assert.rejects(readPluginManifest(dir, 'outro'), /nome da pasta/);
});

test('importPluginModule rejeita módulo sem setup', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const dir = await writePlugin(workspace, 'nosetup', {
    manifest: manifest({ id: 'nosetup', name: 'No Setup' }),
    code: 'export default { nope: true };\n',
  });

  await assert.rejects(loadPlugin({ dir, id: 'nosetup' }), /setup/);
});