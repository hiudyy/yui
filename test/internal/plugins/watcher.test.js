import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { watchPlugins } from '../../../src/internal/plugins/watcher.js';
import { createTempWorkspace } from '../../helpers/plugin-harness.js';

test('watchPlugins detecta mudança e mapeia o plugin', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const dir = join(workspace.pluginsDir, 'ping');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'index.js'), 'v1');

  const seen = [];
  const watcher = watchPlugins({
    pluginsDir: workspace.pluginsDir,
    debounceMs: 20,
    pollMs: 50,
    onChange: (event) => seen.push(event),
  });
  t.after(() => watcher.close());

  await new Promise((resolve) => setTimeout(resolve, 120));
  await writeFile(join(dir, 'index.js'), 'v2');

  const deadline = Date.now() + 3000;

  while (seen.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.ok(seen.length > 0);
  assert.equal(seen[0].pluginId, 'ping');
});

test('watchPlugins valida argumentos', () => {
  assert.throws(() => watchPlugins({}), /pluginsDir/);
  assert.throws(() => watchPlugins({ pluginsDir: '/tmp' }), /onChange/);
});

test('watchPlugins ignora arquivos ocultos', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const seen = [];
  const watcher = watchPlugins({
    pluginsDir: workspace.pluginsDir,
    debounceMs: 20,
    pollMs: 50,
    onChange: (event) => seen.push(event),
  });
  t.after(() => watcher.close());

  await new Promise((resolve) => setTimeout(resolve, 120));
  await writeFile(join(workspace.pluginsDir, '.DS_Store'), 'x');

  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.deepEqual(seen.filter((event) => event.pluginId === '.DS_Store'), []);
});
