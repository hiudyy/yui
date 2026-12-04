import { readdir, stat } from 'node:fs/promises';
import { watch } from 'node:fs';
import { join, relative, sep } from 'node:path';

function pluginIdFromPath(root, fullPath) {
  const rel = relative(root, fullPath);
  const [first] = rel.split(sep);

  if (!first || first.startsWith('.') || first.startsWith('_')) return null;

  return first;
}

async function snapshotFiles(root) {
  const mtimes = new Map();

  async function walk(dir) {
    let entries;

    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !entry.name.startsWith('_')) await walk(full);
        continue;
      }

      try {
        const info = await stat(full);
        mtimes.set(full, info.mtimeMs);
      } catch {
        // Ignore files that vanish mid-scan.
      }
    }
  }

  await walk(root);

  return mtimes;
}

function diffSnapshots(previous, current) {
  const changed = new Set();

  for (const [path, mtime] of current) {
    if (previous.get(path) !== mtime) changed.add(path);
  }

  for (const path of previous.keys()) {
    if (!current.has(path)) changed.add(path);
  }

  return [...changed];
}

/**
 * Watches `pluginsDir` for changes and calls `onChange({ pluginId, paths })`.
 * Uses `fs.watch(recursive)` with a debounce; falls back to polling when
 * `pollMs > 0` or the native watcher is unavailable.
 */
export function watchPlugins({ pluginsDir, onChange, debounceMs = 300, pollMs = 0, logger } = {}) {
  if (typeof pluginsDir !== 'string' || pluginsDir === '') {
    throw new TypeError('watchPlugins: pluginsDir é obrigatório.');
  }

  if (typeof onChange !== 'function') {
    throw new TypeError('watchPlugins: onChange é obrigatório.');
  }

  let closed = false;
  let timer = null;
  let watcher = null;
  let poller = null;
  let previous = new Map();
  const pending = new Set();

  function fire() {
    timer = null;

    if (closed || pending.size === 0) return;

    const paths = [...pending];
    pending.clear();

    const ids = new Set();

    for (const path of paths) {
      const id = pluginIdFromPath(pluginsDir, path);
      if (id) ids.add(id);
    }

    for (const pluginId of ids) {
      try {
        onChange({ pluginId, paths });
      } catch (error) {
        logger?.error?.(`Watcher falhou para o plugin "${pluginId}".`, error);
      }
    }
  }

  function queue(path) {
    if (closed) return;
    pending.add(path);

    if (timer) clearTimeout(timer);
    timer = setTimeout(fire, debounceMs);
    timer.unref?.();
  }

  async function pollOnce() {
    if (closed) return;

    const current = await snapshotFiles(pluginsDir);

    for (const path of diffSnapshots(previous, current)) queue(path);

    previous = current;
  }

  function startPolling(intervalMs) {
    poller = setInterval(() => {
      pollOnce().catch((error) => {
        logger?.error?.('Falha na varredura do watcher.', error);
      });
    }, intervalMs);
    poller.unref?.();
  }

  try {
    watcher = watch(pluginsDir, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      queue(join(pluginsDir, filename.toString()));
    });

    watcher.on('error', (error) => {
      logger?.error?.('Watcher fs.watch falhou; usando polling.', error);

      if (!poller && !closed) startPolling(pollMs > 0 ? pollMs : 2000);
    });
  } catch (error) {
    logger?.error?.('Watcher fs.watch indisponível; usando polling.', error);
    startPolling(pollMs > 0 ? pollMs : 2000);
  }

  if (pollMs > 0 && !poller) startPolling(pollMs);

  snapshotFiles(pluginsDir).then((initial) => {
    previous = initial;
  }).catch(() => {});

  function close() {
    closed = true;

    if (timer) clearTimeout(timer);
    if (poller) clearInterval(poller);

    try {
      watcher?.close();
    } catch {
      // Ignore close errors.
    }

    watcher = null;
    poller = null;
  }

  return Object.freeze({ close });
}
