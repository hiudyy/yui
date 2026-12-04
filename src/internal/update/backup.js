import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const DB_FILE_PATTERN = /\.sqlite(?:-wal|-shm)?$/;

function timestamp(now) {
  return new Date(now).toISOString().replace(/[:.]/g, '-');
}

/**
 * Rotating backups of user data (SQLite DB + WhatsApp session) taken before
 * every code swap. Backups live under `data/update/backups`.
 */
export function createBackupManager({ projectDir, updateDir, keep = 3, now = Date.now } = {}) {
  const backupsRoot = join(updateDir, 'backups');
  const dataDir = join(projectDir, 'data');
  const authDir = join(projectDir, '.auth');

  function list() {
    try {
      return readdirSync(backupsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  }

  function prune() {
    const dirs = list();

    while (dirs.length > keep) {
      const oldest = dirs.shift();

      try {
        rmSync(join(backupsRoot, oldest), { recursive: true, force: true });
      } catch {
        // Rotation is best effort.
      }
    }
  }

  function copyDatabase(destination) {
    if (!existsSync(dataDir)) return false;

    mkdirSync(destination, { recursive: true });

    let copied = 0;

    for (const name of readdirSync(dataDir)) {
      if (!DB_FILE_PATTERN.test(name)) continue;

      cpSync(join(dataDir, name), join(destination, name));
      copied += 1;
    }

    return copied > 0;
  }

  function create({ version = 'desconhecida' } = {}) {
    const dir = join(backupsRoot, `${timestamp(now())}-v${version}`);

    mkdirSync(dir, { recursive: true });
    copyDatabase(join(dir, 'data'));

    if (existsSync(authDir)) {
      cpSync(authDir, join(dir, 'auth'), { recursive: true });
    }

    prune();

    return Object.freeze({ dir, dataDir: join(dir, 'data'), authDir: join(dir, 'auth') });
  }

  function restore({ backupDir }) {
    if (!existsSync(backupDir)) throw new Error('backup não encontrado.');

    const sourceData = join(backupDir, 'data');

    if (existsSync(sourceData)) {
      mkdirSync(dataDir, { recursive: true });
      cpSync(sourceData, dataDir, { recursive: true });
    }

    const sourceAuth = join(backupDir, 'auth');

    if (existsSync(sourceAuth)) {
      rmSync(authDir, { recursive: true, force: true });
      cpSync(sourceAuth, authDir, { recursive: true });
    }

    return true;
  }

  return Object.freeze({ create, restore, list, prune, backupsRoot });
}
