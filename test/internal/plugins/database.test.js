import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { openPluginDatabase } from '../../../src/internal/plugins/database.js';

function createDb(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'yui-db-'));
  const path = join(root, 'data', 'yui.sqlite');
  const db = openPluginDatabase({ path, ...options });

  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  return { db, root, path };
}

test('openPluginDatabase cria schema base e permissões seguras', (t) => {
  const { db, root, path } = createDb(t);

  const tables = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name);

  for (const table of [
    '_plugin_registry',
    '_plugin_kv',
    '_plugin_migrations',
    '_plugin_config',
    '_plugin_group_state',
    '_settings',
    '_menu_media',
  ]) {
    assert.ok(tables.includes(table), `tabela ausente: ${table}`);
  }

  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(join(root, 'data')).mode & 0o777, 0o700);
});

test('registry faz upsert, leitura, listagem e enable/disable', (t) => {
  const { db } = createDb(t);

  assert.equal(db.getRegistry('welcome'), null);
  assert.equal(db.isPluginEnabled('unknown'), true);

  const created = db.upsertRegistry({
    pluginId: 'welcome',
    version: '1.0.0',
    enabled: true,
    lastLoadedAt: 100,
  });

  assert.deepEqual(created, {
    pluginId: 'welcome',
    version: '1.0.0',
    enabled: true,
    lastLoadedAt: 100,
    lastError: null,
  });

  const updated = db.upsertRegistry({
    pluginId: 'welcome',
    version: '1.1.0',
    enabled: true,
    lastLoadedAt: 200,
    lastError: 'boom',
  });

  assert.equal(updated.version, '1.1.0');
  assert.equal(updated.lastError, 'boom');

  db.setPluginEnabled('welcome', false);
  assert.equal(db.isPluginEnabled('welcome'), false);
  assert.deepEqual(db.listRegistry().map((entry) => entry.pluginId), ['welcome']);

  assert.throws(() => db.setPluginEnabled('missing', false), /não registrado/);
});

test('menu media grava, lê metadados, substitui e remove', (t) => {
  const { db } = createDb(t);
  const image = new Uint8Array([1, 2, 3, 4]);

  assert.equal(db.getMenuMedia(), null);
  assert.equal(db.getMenuMediaMeta(), null);

  const saved = db.setMenuMedia({
    type: 'image',
    mimetype: 'image/png',
    fileName: 'menu.png',
    size: image.length,
    data: image,
  }, 123);

  assert.deepEqual(saved, {
    type: 'image',
    mimetype: 'image/png',
    fileName: 'menu.png',
    size: 4,
    updatedAt: 123,
  });

  const full = db.getMenuMedia();

  assert.deepEqual(full.data, image);
  assert.equal(full.updatedAt, 123);

  const video = new Uint8Array([9, 8, 7]);
  const replaced = db.setMenuMedia({
    type: 'video',
    mimetype: 'video/mp4',
    fileName: 'menu.mp4',
    size: video.length,
    data: video,
  }, 456);

  assert.equal(replaced.type, 'video');
  assert.equal(db.getMenuMediaMeta().size, 3);
  assert.deepEqual(db.getMenuMedia().data, video);

  assert.equal(db.deleteMenuMedia(), true);
  assert.equal(db.getMenuMedia(), null);
  assert.equal(db.deleteMenuMedia(), false);
});

test('menu media valida tipo, tamanho e bytes', (t) => {
  const { db } = createDb(t);
  const data = new Uint8Array([1]);

  assert.throws(
    () => db.setMenuMedia({ type: 'audio', mimetype: 'audio/ogg', fileName: 'a.ogg', size: 1, data }),
    /image ou video/,
  );
  assert.throws(
    () => db.setMenuMedia({ type: 'image', mimetype: 'image/png', fileName: 'menu.png', size: 2, data }),
    /size/,
  );
  assert.throws(
    () => db.setMenuMedia({ type: 'image', mimetype: 'image/png', fileName: 'menu.png', size: 0, data: new Uint8Array() }),
    /size|Uint8Array/,
  );
});

test('KV grava, lê, lista por prefixo e remove', (t) => {
  const { db } = createDb(t);

  db.kvSet('welcome', 'group:1', { enabled: true, template: 'Oi' });
  db.kvSet('welcome', 'group:2', { enabled: false });
  db.kvSet('welcome', 'other', 42);

  assert.deepEqual(db.kvGet('welcome', 'group:1'), { enabled: true, template: 'Oi' });
  assert.equal(db.kvGet('welcome', 'missing', 'fallback'), 'fallback');
  assert.deepEqual(db.kvList('welcome', 'group:'), [
    { key: 'group:1', value: { enabled: true, template: 'Oi' } },
    { key: 'group:2', value: { enabled: false } },
  ]);

  assert.equal(db.kvDelete('welcome', 'group:1'), true);
  assert.equal(db.kvDelete('welcome', 'group:1'), false);
  assert.deepEqual(db.kvList('welcome', 'group:'), [
    { key: 'group:2', value: { enabled: false } },
  ]);
});

test('KV escapa curingas do prefixo', (t) => {
  const { db } = createDb(t);

  db.kvSet('welcome', 'a%b', 1);
  db.kvSet('welcome', 'axb', 2);

  assert.deepEqual(db.kvList('welcome', 'a%'), [{ key: 'a%b', value: 1 }]);
});

test('groupState começa habilitado e persiste por grupo', (t) => {
  const { db } = createDb(t);

  assert.equal(db.getGroupState('welcome', 'g1'), true);

  db.setGroupState('welcome', 'g1', false);

  assert.equal(db.getGroupState('welcome', 'g1'), false);
  assert.deepEqual(db.listGroupState('welcome'), [{ groupJid: 'g1', enabled: false }]);
});

test('migrations registra de forma idempotente', (t) => {
  const { db } = createDb(t);

  assert.deepEqual(db.listAppliedMigrations('welcome'), []);
  assert.equal(db.recordMigration('welcome', '001_init.sql'), true);
  assert.equal(db.recordMigration('welcome', '001_init.sql'), false);
  assert.deepEqual(db.listAppliedMigrations('welcome'), ['001_init.sql']);
});

test('pluginConfig guarda, lista, remove e limpa por plugin', (t) => {
  const { db } = createDb(t);

  assert.deepEqual(db.pluginConfigList('ping'), []);

  db.pluginConfigSet('ping', 'cooldownMs', 2000);
  db.pluginConfigSet('ping', 'mode', 'off');
  db.pluginConfigSet('other', 'cooldownMs', 5);

  assert.equal(db.pluginConfigGet('ping', 'cooldownMs'), 2000);
  assert.equal(db.pluginConfigGet('ping', 'missing', 'fallback'), 'fallback');
  assert.deepEqual(db.pluginConfigList('ping'), [
    { key: 'cooldownMs', value: 2000 },
    { key: 'mode', value: 'off' },
  ]);

  assert.equal(db.pluginConfigDelete('ping', 'mode'), true);
  assert.equal(db.pluginConfigDelete('ping', 'mode'), false);
  assert.equal(db.pluginConfigGet('ping', 'mode'), undefined);

  assert.equal(db.pluginConfigClear('ping'), 1);
  assert.deepEqual(db.pluginConfigList('ping'), []);
  assert.equal(db.pluginConfigGet('other', 'cooldownMs'), 5);
});

test('pluginConfig persiste tipos primitivos', (t) => {
  const { db } = createDb(t);

  db.pluginConfigSet('ping', 'flag', true);
  db.pluginConfigSet('ping', 'name', 'Yui');

  assert.equal(db.pluginConfigGet('ping', 'flag'), true);
  assert.equal(db.pluginConfigGet('ping', 'name'), 'Yui');
});

test('dados persistem após fechar e reabrir o banco', () => {
  const root = mkdtempSync(join(tmpdir(), 'yui-db-'));
  const path = join(root, 'data', 'yui.sqlite');

  try {
    const first = openPluginDatabase({ path });
    first.kvSet('welcome', 'key', { ok: true });
    first.close();

    const second = openPluginDatabase({ path });
    assert.deepEqual(second.kvGet('welcome', 'key'), { ok: true });
    second.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('close é idempotente e bloqueia uso posterior', (t) => {
  const { db } = createDb(t);

  db.close();
  db.close();

  assert.throws(() => db.getRegistry('welcome'), /fechado/);
});

test('valida argumentos de entrada', (t) => {
  const { db } = createDb(t);

  assert.throws(() => db.upsertRegistry({ pluginId: 'x', version: '' }), /version/);
  assert.throws(() => db.setPluginEnabled('x', 'yes'), /enabled/);
  assert.throws(() => db.kvSet('x', '', 1), /key/);
  assert.throws(() => db.kvSet('x', 'k', undefined), /serializável/);
  assert.throws(() => db.getGroupState('x', ''), /groupJid/);
});
test('_settings guarda, lista e remove valores', (t) => {
  const { db } = createDb(t);

  assert.deepEqual(db.getAllSettings(), {});

  db.setSetting('bot_name', 'Yui');
  db.setSetting('owner_jids', 'a@s.whatsapp.net,b@s.whatsapp.net');

  assert.deepEqual(db.getAllSettings(), {
    bot_name: 'Yui',
    owner_jids: 'a@s.whatsapp.net,b@s.whatsapp.net',
  });

  db.setSetting('bot_name', 'Yui 2');
  assert.equal(db.getAllSettings().bot_name, 'Yui 2');

  assert.equal(db.deleteSetting('bot_name'), true);
  assert.equal(db.deleteSetting('bot_name'), false);
  assert.deepEqual(db.getAllSettings(), { owner_jids: 'a@s.whatsapp.net,b@s.whatsapp.net' });
});
