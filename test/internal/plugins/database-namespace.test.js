import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import {
  createPluginDatabase,
  openPluginDatabase,
  pluginTablePrefix,
} from '../../../src/internal/plugins/database.js';

function createHostDb(t) {
  const root = mkdtempSync(join(tmpdir(), 'yui-ns-'));
  const db = openPluginDatabase({ path: join(root, 'data', 'yui.sqlite') });

  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  return db;
}

test('pluginTablePrefix normaliza hífens', () => {
  assert.equal(pluginTablePrefix('anti-link'), 'p_anti_link_');
  assert.equal(pluginTablePrefix('ping'), 'p_ping_');
});

test('exec e prepare substituem {{prefix}}', (t) => {
  const hostDb = createHostDb(t);
  const db = createPluginDatabase(hostDb, 'welcome');

  db.exec('CREATE TABLE {{prefix}}settings (id INTEGER PRIMARY KEY, name TEXT)');
  db.prepare('INSERT INTO {{prefix}}settings (name) VALUES (?)').run('ok');

  const row = db.prepare('SELECT name FROM {{prefix}}settings').get();

  assert.equal(row.name, 'ok');
  assert.ok(db.tableName('settings').startsWith('p_welcome_'));
});

test('tableName aceita apenas identificadores simples', (t) => {
  const db = createPluginDatabase(createHostDb(t), 'welcome');

  assert.equal(db.tableName('settings'), 'p_welcome_settings');
  assert.throws(() => db.tableName('settings; DROP TABLE x'), /tableName/);
  assert.throws(() => db.tableName('Settings'), /tableName/);
});

test('kv e groupState são namespaced por plugin', (t) => {
  const hostDb = createHostDb(t);
  const welcome = createPluginDatabase(hostDb, 'welcome');
  const ping = createPluginDatabase(hostDb, 'ping');

  welcome.kv.set('k', { a: 1 });
  welcome.groupState.set('g@g.us', false);

  assert.deepEqual(welcome.kv.get('k'), { a: 1 });
  assert.equal(ping.kv.get('k'), undefined);
  assert.equal(ping.groupState.get('g@g.us'), true);
  assert.equal(welcome.groupState.get('g@g.us'), false);
});

test('appliedMigrations lista o que o host registrou', (t) => {
  const hostDb = createHostDb(t);
  const welcome = createPluginDatabase(hostDb, 'welcome');

  assert.deepEqual(welcome.appliedMigrations(), []);

  hostDb.recordMigration('welcome', '001_init.sql');

  assert.deepEqual(welcome.appliedMigrations(), ['001_init.sql']);
});

test('transaction confirma alterações', (t) => {
  const db = createPluginDatabase(createHostDb(t), 'welcome');
  db.exec('CREATE TABLE {{prefix}}items (id INTEGER PRIMARY KEY, name TEXT)');

  const result = db.transaction(() => {
    db.prepare('INSERT INTO {{prefix}}items (name) VALUES (?)').run('a');
    return 'done';
  });

  assert.equal(result, 'done');
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM {{prefix}}items').get().total, 1);
});

test('transaction faz rollback quando a função lança', (t) => {
  const db = createPluginDatabase(createHostDb(t), 'welcome');
  db.exec('CREATE TABLE {{prefix}}items (id INTEGER PRIMARY KEY, name TEXT)');

  assert.throws(() => {
    db.transaction(() => {
      db.prepare('INSERT INTO {{prefix}}items (name) VALUES (?)').run('a');
      throw new Error('falha');
    });
  }, /falha/);

  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM {{prefix}}items').get().total, 0);
});

test('transaction rejeita aninhamento e função assíncrona', (t) => {
  const db = createPluginDatabase(createHostDb(t), 'welcome');

  assert.throws(() => db.transaction(() => db.transaction(() => {})), /aninhada/);

  assert.throws(() => db.transaction(async () => {}), /assíncrona/);
});

test('transaction valida o argumento', (t) => {
  const db = createPluginDatabase(createHostDb(t), 'welcome');

  assert.throws(() => db.transaction('nope'), /função/);
});