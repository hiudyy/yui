import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseManifest } from './manifest.js';

const MANIFEST_FILE = 'plugin.json';

function isLoadableDir(entry) {
  return entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('_');
}

/**
 * Lists candidate plugin folder names inside `pluginsDir`.
 * A missing directory yields an empty list.
 */
export async function discoverPluginDirs(pluginsDir) {
  try {
    const entries = await readdir(pluginsDir, { withFileTypes: true });
    return entries.filter(isLoadableDir).map((entry) => entry.name).sort();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * Reads and validates `plugin.json` for a plugin folder.
 */
export async function readPluginManifest(dir, id) {
  const text = await readFile(join(dir, MANIFEST_FILE), 'utf8');
  return parseManifest(text, { dirName: id });
}

/**
 * Imports the plugin entry module and returns its default export.
 * `cacheBust` appends a query string to defeat the module cache on reload.
 */
export async function importPluginModule(dir, manifest, { cacheBust = '' } = {}) {
  const url = pathToFileURL(join(dir, manifest.entry));

  if (cacheBust) url.search = `v=${encodeURIComponent(cacheBust)}`;

  const module = await import(url.href);
  const definition = module.default ?? module.plugin;

  if (!definition || typeof definition !== 'object' || typeof definition.setup !== 'function') {
    throw new Error(`plugin "${manifest.id}": o export default deve expor setup(ctx).`);
  }

  return definition;
}

/**
 * Loads a single plugin folder: manifest + imported definition.
 */
export async function loadPlugin({ dir, id, cacheBust = '' }) {
  const manifest = await readPluginManifest(dir, id);
  const definition = await importPluginModule(dir, manifest, { cacheBust });
  return { id, dir, manifest, definition };
}

/**
 * Discovers and loads every plugin folder.
 * Failures are collected per plugin instead of aborting the whole scan.
 *
 * @returns {Promise<{ plugins: object[], errors: { id: string, dir: string, error: Error }[] }>}
 */
export async function loadPlugins(pluginsDir, { cacheBust = '', logger } = {}) {
  const ids = await discoverPluginDirs(pluginsDir);
  const plugins = [];
  const errors = [];

  for (const id of ids) {
    const dir = join(pluginsDir, id);

    try {
      plugins.push(await loadPlugin({ dir, id, cacheBust }));
    } catch (error) {
      errors.push({ id, dir, error });
      logger?.warn?.(`Falha ao carregar o plugin "${id}": ${error.message}`);
    }
  }

  return { plugins, errors };
}