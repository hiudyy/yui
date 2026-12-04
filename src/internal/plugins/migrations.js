import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const MIGRATIONS_DIR = 'migrations';
const SQL_EXTENSION = '.sql';

/**
 * Lists pending migration files for a plugin, ordered by filename.
 * A missing migrations folder yields an empty list.
 */
export async function listMigrationFiles(dir) {
  const migrationsDir = join(dir, MIGRATIONS_DIR);

  let entries;

  try {
    entries = await readdir(migrationsDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }

  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(SQL_EXTENSION))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Applies pending `plugins/<id>/migrations/*.sql` files in order.
 * Each migration runs in its own transaction; `{{prefix}}` is expanded.
 * Already-applied versions (by filename) are skipped.
 *
 * @returns {Promise<{ applied: string[] }>}
 */
export async function runPluginMigrations({ db, pluginDb, pluginId, dir, logger } = {}) {
  if (!db || typeof db.listAppliedMigrations !== 'function') {
    throw new TypeError('runPluginMigrations: banco inválido.');
  }

  if (!pluginDb || typeof pluginDb.transaction !== 'function') {
    throw new TypeError('runPluginMigrations: pluginDb inválido.');
  }

  if (typeof pluginId !== 'string' || pluginId === '') {
    throw new TypeError('runPluginMigrations: pluginId é obrigatório.');
  }

  const files = await listMigrationFiles(dir);
  const appliedSet = new Set(db.listAppliedMigrations(pluginId));
  const applied = [];

  for (const file of files) {
    if (appliedSet.has(file)) continue;

    const sql = await readFile(join(dir, MIGRATIONS_DIR, file), 'utf8');

    try {
      pluginDb.transaction(() => {
        pluginDb.exec(sql);
      });
      db.recordMigration(pluginId, file);
      applied.push(file);
      logger?.info?.(`Plugin "${pluginId}": migration ${file} aplicada.`);
    } catch (error) {
      throw new Error(`Migration ${file} do plugin "${pluginId}" falhou: ${error.message}`, { cause: error });
    }
  }

  return { applied };
}
