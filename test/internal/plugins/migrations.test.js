import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPluginDatabase, openPluginDatabase } from '../../../src/internal/plugins/database.js';
import { listMigrationFiles, runPluginMigrations } from '../../../src/internal/plugins/migrations.js';
import { createFakeLogger, createTempWorkspace } from '../../helpers/plugin-harness.js';

async function createPluginDir(workspace, id, files = {}) {
  const dir = join(workspace.pluginsDir, id);
  await mkdir(join(dir, 'migrations'), { recursive: true });

  for (const [name, sql] of Object.entries(files)) {
    await writeFile(join(dir, 'migrations', name), sql);
  }

  return dir;
}

test('listMigrationFiles ordena e ignora pasta ausente', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const dir = await createPluginDir(workspace, 'w', {
    '002_b.sql': 'SELECT 1;',
    '001_a.sql': 'SELECT 1;',
    'nota.txt': 'ignorado',
  });

  assert.deepEqual(await listMigrationFiles(dir), ['001_a.sql', '002_b.sql']);
  assert.deepEqual(await listMigrationFiles(join(workspace.pluginsDir, 'vazio')), []);
});

test('runPluginMigrations aplica pendentes com {{prefix}} e é idempotente', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const db = openPluginDatabase({ path: workspace.dbPath });
  t.after(() => db.close());

  const dir = await createPluginDir(workspace, 'welcome', {
    '001_kv.sql': 'CREATE TABLE {{prefix}}notes (id TEXT PRIMARY KEY);\nINSERT INTO {{prefix}}notes (id) VALUES (\'a\');',
    '002_idx.sql': "INSERT INTO {{prefix}}notes (id) VALUES ('b');",
  });

  const pluginDb = createPluginDatabase(db, 'welcome');
  const logger = createFakeLogger();

  const first = await runPluginMigrations({ db, pluginDb, pluginId: 'welcome', dir, logger });

  assert.deepEqual(first.applied, ['001_kv.sql', '002_idx.sql']);
  assert.deepEqual(db.listAppliedMigrations('welcome'), ['001_kv.sql', '002_idx.sql']);

  const rows = pluginDb.prepare('SELECT id FROM {{prefix}}notes ORDER BY id').all();
  assert.deepEqual(rows.map((row) => row.id), ['a', 'b']);

  const second = await runPluginMigrations({ db, pluginDb, pluginId: 'welcome', dir, logger });
  assert.deepEqual(second.applied, []);
});

test('runPluginMigrations falha sem aplicar parcial e sem registrar', async (t) => {
  const workspace = await createTempWorkspace();
  t.after(() => workspace.cleanup());

  const db = openPluginDatabase({ path: workspace.dbPath });
  t.after(() => db.close());

  const dir = await createPluginDir(workspace, 'broken', {
    '001_ok.sql': 'CREATE TABLE {{prefix}}t (id TEXT PRIMARY KEY);',
    '002_bad.sql': 'INSERT INTO {{prefix}}t (id) VALUES (1);\nTHIS IS NOT SQL;',
  });

  const pluginDb = createPluginDatabase(db, 'broken');

  await assert.rejects(
    runPluginMigrations({ db, pluginDb, pluginId: 'broken', dir }),
    /002_bad\.sql/,
  );

  assert.deepEqual(db.listAppliedMigrations('broken'), ['001_ok.sql']);
  assert.deepEqual(pluginDb.prepare('SELECT id FROM {{prefix}}t').all(), []);

  await rm(join(dir, 'migrations', '002_bad.sql'), { force: true });
  await writeFile(join(dir, 'migrations', '002_bad.sql'), "INSERT INTO {{prefix}}t (id) VALUES ('x');");

  const retry = await runPluginMigrations({ db, pluginDb, pluginId: 'broken', dir });
  assert.deepEqual(retry.applied, ['002_bad.sql']);
});

test('runPluginMigrations valida argumentos', async () => {
  await assert.rejects(runPluginMigrations({}), /banco inválido/);
});
