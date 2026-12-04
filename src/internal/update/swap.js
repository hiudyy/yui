import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MANIFEST_FILE = 'manifest.json';
const BUNDLED_PLUGINS_DIR = 'plugins';
const ROOT_ENTRIES = Object.freeze(['package.json', 'package-lock.json']);
const SRC_ENTRY = 'src';

function readManifest(backupDir) {
  const file = join(backupDir, 'code', MANIFEST_FILE);

  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeManifest(backupDir, manifest) {
  mkdirSync(join(backupDir, 'code'), { recursive: true });
  writeFileSync(join(backupDir, 'code', MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * Swaps the running code for a validated staging tree.
 *
 * Only `package.json`, `package-lock.json`, `src/` and the bundled plugins
 * present in the archive are replaced. `data/`, `.auth/`, `node_modules/`
 * and user-installed plugins are never touched. Old files are moved into
 * the backup directory, so a rollback needs no network.
 */
export function createCodeSwapper({ projectDir, renameFn = renameSync, copyFn = cpSync } = {}) {
  if (typeof projectDir !== 'string' || projectDir === '') {
    throw new TypeError('createCodeSwapper: projectDir é obrigatório.');
  }
  if (typeof renameFn !== 'function') {
    throw new TypeError('createCodeSwapper: renameFn deve ser uma função.');
  }
  if (typeof copyFn !== 'function') {
    throw new TypeError('createCodeSwapper: copyFn deve ser uma função.');
  }

  function bundledPluginIds(stagingDir) {
    const stagedPlugins = join(stagingDir, BUNDLED_PLUGINS_DIR);

    if (!existsSync(stagedPlugins)) return [];

    return readdirSync(stagedPlugins, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  }

  function plan(stagingDir) {
    const entries = [
      ...ROOT_ENTRIES.map((path) => ({ path, kind: 'root' })),
      ...bundledPluginIds(stagingDir).map((id) => ({ path: `${BUNDLED_PLUGINS_DIR}/${id}`, kind: 'plugin' })),
      { path: SRC_ENTRY, kind: 'src' },
    ];

    return { entries };
  }

  /**
   * Moves a path with rename, falling back to copy + remove when the source
   * and destination live on different filesystems (EXDEV). Keeps apply and
   * restore working when staging or backups sit on another mount.
   */
  function movePath(from, to) {
    mkdirSync(join(to, '..'), { recursive: true });

    try {
      renameFn(from, to);
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error;

      copyFn(from, to, { recursive: true });
      rmSync(from, { recursive: true, force: true });
    }
  }

  function moveToBackup(name, backupDir) {
    const current = join(projectDir, name);

    if (!existsSync(current)) return false;

    movePath(current, join(backupDir, 'code', name));

    return true;
  }

  function moveFromStaging(name, stagingDir) {
    const staged = join(stagingDir, name);

    if (!existsSync(staged)) return false;

    movePath(staged, join(projectDir, name));

    return true;
  }

  function apply({ stagingDir, backupDir }) {
    if (!existsSync(join(stagingDir, 'src'))) {
      throw new Error('staging sem a pasta src.');
    }

    const manifest = plan(stagingDir);

    // Written before touching anything so a crash mid-swap is recoverable.
    writeManifest(backupDir, manifest);

    for (const entry of manifest.entries) {
      entry.hadOriginal = moveToBackup(entry.path, backupDir);
    }

    writeManifest(backupDir, manifest);

    for (const entry of manifest.entries) {
      entry.applied = moveFromStaging(entry.path, stagingDir);
    }

    writeManifest(backupDir, manifest);

    return Object.freeze({ entries: manifest.entries });
  }

  function restore({ backupDir }) {
    const manifest = readManifest(backupDir);

    if (!manifest) throw new Error('manifesto de rollback não encontrado.');

    for (const entry of [...manifest.entries].reverse()) {
      const current = join(projectDir, entry.path);

      if (existsSync(current)) {
        rmSync(current, { recursive: true, force: true });
      }

      if (entry.hadOriginal) {
        const saved = join(backupDir, 'code', entry.path);

        if (existsSync(saved)) {
          movePath(saved, current);
        }
      }
    }

    return true;
  }

  return Object.freeze({ apply, restore, plan, bundledPluginIds });
}
