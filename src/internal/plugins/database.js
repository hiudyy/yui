import { DatabaseSync } from 'node:sqlite';
import { prepareStorePath } from '../shared/store-path.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS _plugin_registry (
  plugin_id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_loaded_at INTEGER,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS _plugin_kv (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

CREATE TABLE IF NOT EXISTS _plugin_migrations (
  plugin_id TEXT NOT NULL,
  version TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, version)
);

CREATE TABLE IF NOT EXISTS _plugin_config (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

CREATE TABLE IF NOT EXISTS _plugin_group_state (
  plugin_id TEXT NOT NULL,
  group_jid TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, group_jid)
);

CREATE TABLE IF NOT EXISTS _settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS _menu_media (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  type TEXT NOT NULL,
  mimetype TEXT NOT NULL,
  file_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${field} deve ser uma string não vazia.`);
  }

  return value;
}

function requireBoolean(value, field) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${field} deve ser booleano.`);
  }

  return value;
}

function escapeLike(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function toRegistry(row) {
  if (!row) return null;

  return Object.freeze({
    pluginId: row.plugin_id,
    version: row.version,
    enabled: row.enabled === 1,
    lastLoadedAt: row.last_loaded_at ?? null,
    lastError: row.last_error ?? null,
  });
}

function toMenuMedia(row, { includeData = false } = {}) {
  if (!row) return null;

  const media = {
    type: row.type,
    mimetype: row.mimetype,
    fileName: row.file_name,
    size: Number(row.size),
    updatedAt: Number(row.updated_at),
  };

  if (includeData) {
    media.data = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
  }

  return Object.freeze(media);
}

function requireMenuMedia({ type, mimetype, fileName, size, data } = {}) {
  if (type !== 'image' && type !== 'video') {
    throw new TypeError('type deve ser image ou video.');
  }

  requireString(mimetype, 'mimetype');
  requireString(fileName, 'fileName');

  if (!Number.isInteger(size) || size <= 0) {
    throw new TypeError('size deve ser um inteiro positivo.');
  }

  if (!(data instanceof Uint8Array) || data.length === 0) {
    throw new TypeError('data deve ser um Uint8Array não vazio.');
  }

  if (data.length !== size) {
    throw new TypeError('size não corresponde ao tamanho de data.');
  }
}

/**
 * Opens (or creates) the shared plugin database.
 * Host tables live under _plugin_*; plugin tables use the p_<id>_ prefix.
 */
export function openPluginDatabase({ path, now = Date.now } = {}) {
  requireString(path, 'path');
  prepareStorePath(path);

  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  let closed = false;

  function assertOpen() {
    if (closed) {
      throw new Error('Banco de plugins já foi fechado.');
    }
  }

  function getRegistry(pluginId) {
    assertOpen();
    requireString(pluginId, 'pluginId');

    const row = db
      .prepare('SELECT plugin_id, version, enabled, last_loaded_at, last_error FROM _plugin_registry WHERE plugin_id = ?')
      .get(pluginId);

    return toRegistry(row);
  }

  function listRegistry() {
    assertOpen();

    const rows = db
      .prepare('SELECT plugin_id, version, enabled, last_loaded_at, last_error FROM _plugin_registry ORDER BY plugin_id')
      .all();

    return rows.map(toRegistry);
  }

  function upsertRegistry({
    pluginId,
    version,
    enabled = true,
    lastLoadedAt = null,
    lastError = null,
  }) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(version, 'version');
    requireBoolean(enabled, 'enabled');

    db.prepare(`
      INSERT INTO _plugin_registry (plugin_id, version, enabled, last_loaded_at, last_error)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(plugin_id) DO UPDATE SET
        version = excluded.version,
        enabled = excluded.enabled,
        last_loaded_at = excluded.last_loaded_at,
        last_error = excluded.last_error
    `).run(pluginId, version, enabled ? 1 : 0, lastLoadedAt, lastError);

    return getRegistry(pluginId);
  }

  function setPluginEnabled(pluginId, enabled) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireBoolean(enabled, 'enabled');

    const result = db
      .prepare('UPDATE _plugin_registry SET enabled = ? WHERE plugin_id = ?')
      .run(enabled ? 1 : 0, pluginId);

    if (result.changes === 0) {
      throw new Error(`Plugin não registrado: ${pluginId}`);
    }

    return getRegistry(pluginId);
  }

  function isPluginEnabled(pluginId) {
    const registry = getRegistry(pluginId);
    return registry ? registry.enabled : true;
  }

  function kvSet(pluginId, key, value, at = now()) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(key, 'key');

    const serialized = JSON.stringify(value);

    if (serialized === undefined) {
      throw new TypeError('value deve ser serializável em JSON.');
    }

    db.prepare(`
      INSERT INTO _plugin_kv (plugin_id, key, value, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(plugin_id, key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `).run(pluginId, key, serialized, at);
  }

  function kvGet(pluginId, key, fallback = undefined) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(key, 'key');

    const row = db
      .prepare('SELECT value FROM _plugin_kv WHERE plugin_id = ? AND key = ?')
      .get(pluginId, key);

    if (!row) return fallback;

    try {
      return JSON.parse(row.value);
    } catch (error) {
      throw new Error(`Valor KV inválido para ${pluginId}:${key}.`, { cause: error });
    }
  }

  function kvDelete(pluginId, key) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(key, 'key');

    const result = db
      .prepare('DELETE FROM _plugin_kv WHERE plugin_id = ? AND key = ?')
      .run(pluginId, key);

    return result.changes > 0;
  }

  function kvList(pluginId, prefix = '') {
    assertOpen();
    requireString(pluginId, 'pluginId');

    const rows = db
      .prepare(`
        SELECT key, value FROM _plugin_kv
        WHERE plugin_id = ? AND key LIKE ? ESCAPE '\\'
        ORDER BY key
      `)
      .all(pluginId, `${escapeLike(prefix)}%`);

    return rows.map((row) => {
      try {
        return Object.freeze({ key: row.key, value: JSON.parse(row.value) });
      } catch (error) {
        throw new Error(`Valor KV inválido para ${pluginId}:${row.key}.`, { cause: error });
      }
    });
  }

  function getGroupState(pluginId, groupJid) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(groupJid, 'groupJid');

    const row = db
      .prepare('SELECT enabled FROM _plugin_group_state WHERE plugin_id = ? AND group_jid = ?')
      .get(pluginId, groupJid);

    return row ? row.enabled === 1 : true;
  }

  function setGroupState(pluginId, groupJid, enabled, at = now()) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(groupJid, 'groupJid');
    requireBoolean(enabled, 'enabled');

    db.prepare(`
      INSERT INTO _plugin_group_state (plugin_id, group_jid, enabled, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(plugin_id, group_jid) DO UPDATE SET
        enabled = excluded.enabled,
        updated_at = excluded.updated_at
    `).run(pluginId, groupJid, enabled ? 1 : 0, at);

    return getGroupState(pluginId, groupJid);
  }

  function listGroupState(pluginId) {
    assertOpen();
    requireString(pluginId, 'pluginId');

    const rows = db
      .prepare('SELECT group_jid, enabled FROM _plugin_group_state WHERE plugin_id = ? ORDER BY group_jid')
      .all(pluginId);

    return rows.map((row) => Object.freeze({
      groupJid: row.group_jid,
      enabled: row.enabled === 1,
    }));
  }

  function getAllSettings() {
    assertOpen();

    const rows = db.prepare('SELECT key, value FROM _settings ORDER BY key').all();
    const entries = rows.map((row) => [row.key, row.value]);

    return Object.freeze(Object.fromEntries(entries));
  }

  function setSetting(key, value, at = now()) {
    assertOpen();
    requireString(key, 'key');

    if (typeof value !== 'string') {
      throw new TypeError('value deve ser uma string.');
    }

    db.prepare(`
      INSERT INTO _settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `).run(key, value, at);
  }

  function deleteSetting(key) {
    assertOpen();
    requireString(key, 'key');

    const result = db.prepare('DELETE FROM _settings WHERE key = ?').run(key);
    return result.changes > 0;
  }

  function getMenuMedia() {
    assertOpen();

    const row = db
      .prepare('SELECT type, mimetype, file_name, size, data, updated_at FROM _menu_media WHERE id = 1')
      .get();

    return toMenuMedia(row, { includeData: true });
  }

  function getMenuMediaMeta() {
    assertOpen();

    const row = db
      .prepare('SELECT type, mimetype, file_name, size, updated_at FROM _menu_media WHERE id = 1')
      .get();

    return toMenuMedia(row);
  }

  function setMenuMedia({ type, mimetype, fileName, size, data }, at = now()) {
    assertOpen();
    requireMenuMedia({ type, mimetype, fileName, size, data });

    db.prepare(`
      INSERT INTO _menu_media (id, type, mimetype, file_name, size, data, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        type = excluded.type,
        mimetype = excluded.mimetype,
        file_name = excluded.file_name,
        size = excluded.size,
        data = excluded.data,
        updated_at = excluded.updated_at
    `).run(type, mimetype, fileName, size, data, at);

    return getMenuMediaMeta();
  }

  function deleteMenuMedia() {
    assertOpen();

    const result = db.prepare('DELETE FROM _menu_media WHERE id = 1').run();
    return result.changes > 0;
  }

  function listAppliedMigrations(pluginId) {
    assertOpen();
    requireString(pluginId, 'pluginId');

    const rows = db
      .prepare('SELECT version FROM _plugin_migrations WHERE plugin_id = ? ORDER BY version')
      .all(pluginId);

    return rows.map((row) => row.version);
  }

  function pluginConfigGet(pluginId, key, fallback = undefined) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(key, 'key');

    const row = db
      .prepare('SELECT value FROM _plugin_config WHERE plugin_id = ? AND key = ?')
      .get(pluginId, key);

    if (!row) return fallback;

    try {
      return JSON.parse(row.value);
    } catch (error) {
      throw new Error(`Valor de config inválido para ${pluginId}:${key}.`, { cause: error });
    }
  }

  function pluginConfigSet(pluginId, key, value, at = now()) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(key, 'key');

    const serialized = JSON.stringify(value);

    if (serialized === undefined) {
      throw new TypeError('value deve ser serializável em JSON.');
    }

    db.prepare(`
      INSERT INTO _plugin_config (plugin_id, key, value, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(plugin_id, key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `).run(pluginId, key, serialized, at);
  }

  function pluginConfigDelete(pluginId, key) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(key, 'key');

    const result = db
      .prepare('DELETE FROM _plugin_config WHERE plugin_id = ? AND key = ?')
      .run(pluginId, key);

    return result.changes > 0;
  }

  function pluginConfigList(pluginId) {
    assertOpen();
    requireString(pluginId, 'pluginId');

    const rows = db
      .prepare('SELECT key, value FROM _plugin_config WHERE plugin_id = ? ORDER BY key')
      .all(pluginId);

    return rows.map((row) => {
      try {
        return Object.freeze({ key: row.key, value: JSON.parse(row.value) });
      } catch (error) {
        throw new Error(`Valor de config inválido para ${pluginId}:${row.key}.`, { cause: error });
      }
    });
  }

  function pluginConfigClear(pluginId) {
    assertOpen();
    requireString(pluginId, 'pluginId');

    const result = db
      .prepare('DELETE FROM _plugin_config WHERE plugin_id = ?')
      .run(pluginId);

    return result.changes;
  }

  function recordMigration(pluginId, version, at = now()) {
    assertOpen();
    requireString(pluginId, 'pluginId');
    requireString(version, 'version');

    const result = db
      .prepare('INSERT OR IGNORE INTO _plugin_migrations (plugin_id, version, applied_at) VALUES (?, ?, ?)')
      .run(pluginId, version, at);

    return result.changes > 0;
  }

  function checkpoint() {
    assertOpen();
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  function close() {
    if (closed) return;
    closed = true;
    db.close();
  }

  return Object.freeze({
    path,
    raw: db,
    getRegistry,
    listRegistry,
    upsertRegistry,
    setPluginEnabled,
    isPluginEnabled,
    kvSet,
    kvGet,
    kvDelete,
    kvList,
    getGroupState,
    setGroupState,
    listGroupState,
    getAllSettings,
    setSetting,
    deleteSetting,
    getMenuMedia,
    getMenuMediaMeta,
    setMenuMedia,
    deleteMenuMedia,
    listAppliedMigrations,
    recordMigration,
    pluginConfigGet,
    pluginConfigSet,
    pluginConfigDelete,
    pluginConfigList,
    pluginConfigClear,
    checkpoint,
    close,
  });
}

const TABLE_IDENTIFIER_PATTERN = /^[a-z0-9_]+$/;

/**
 * Normalizes a plugin id into a safe SQL identifier prefix.
 * Hyphens become underscores; plugin ids never contain underscores, so this stays injective.
 */
export function pluginTablePrefix(pluginId) {
  requireString(pluginId, 'pluginId');
  return `p_${pluginId.replaceAll('-', '_')}_`;
}

/**
 * Builds the per-plugin database facade on top of the shared connection.
 * `{{prefix}}` is replaced in `exec` and `prepare`; KV and group state are namespaced.
 */
export function createPluginDatabase(hostDb, pluginId) {
  if (!hostDb || typeof hostDb.raw !== 'object') {
    throw new TypeError('Banco compartilhado inválido.');
  }

  const prefix = pluginTablePrefix(pluginId);
  const raw = hostDb.raw;
  let transactionDepth = 0;

  function applyPrefix(sql) {
    requireString(sql, 'sql');
    return sql.replaceAll('{{prefix}}', prefix);
  }

  function exec(sql) {
    return raw.exec(applyPrefix(sql));
  }

  function prepare(sql) {
    return raw.prepare(applyPrefix(sql));
  }

  function tableName(name) {
    if (typeof name !== 'string' || !TABLE_IDENTIFIER_PATTERN.test(name)) {
      throw new Error('tableName: use apenas letras minúsculas, números e "_".');
    }

    return `${prefix}${name}`;
  }

  function transaction(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('transaction: a função é obrigatória.');
    }

    if (transactionDepth > 0) {
      throw new Error('Transação aninhada não é suportada.');
    }

    transactionDepth += 1;

    try {
      raw.exec('BEGIN IMMEDIATE');
      const result = fn();

      if (result && typeof result.then === 'function') {
        throw new Error('Transação não pode ser assíncrona.');
      }

      raw.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        raw.exec('ROLLBACK');
      } catch {
        // Ignore rollback failures; surface the original error.
      }

      throw error;
    } finally {
      transactionDepth -= 1;
    }
  }

  const kv = Object.freeze({
    get: (key, fallback) => hostDb.kvGet(pluginId, key, fallback),
    set: (key, value) => hostDb.kvSet(pluginId, key, value),
    delete: (key) => hostDb.kvDelete(pluginId, key),
    list: (searchPrefix = '') => hostDb.kvList(pluginId, searchPrefix),
  });

  const groupState = Object.freeze({
    get: (groupJid) => hostDb.getGroupState(pluginId, groupJid),
    set: (groupJid, enabled) => hostDb.setGroupState(pluginId, groupJid, enabled),
    list: () => hostDb.listGroupState(pluginId),
  });

  const appliedMigrations = () => hostDb.listAppliedMigrations(pluginId);

  return Object.freeze({ prefix, raw, exec, prepare, tableName, transaction, kv, groupState, appliedMigrations });
}