import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STATE_VERSION = 1;
const LOCK_TTL_MS = 30 * 60 * 1000;

function emptyPending() {
  return null;
}

export function defaultState() {
  return {
    version: STATE_VERSION,
    installed: null,
    pending: null,
    lastCheck: null,
    lock: null,
  };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeInstalled(raw) {
  if (!isObject(raw) || typeof raw.version !== 'string') return null;

  return {
    version: raw.version,
    channel: raw.channel === 'beta' ? 'beta' : 'stable',
    ref: typeof raw.ref === 'string' ? raw.ref : null,
    sha: typeof raw.sha === 'string' ? raw.sha : null,
    at: Number.isFinite(raw.at) ? raw.at : null,
  };
}

function normalizePending(raw) {
  if (!isObject(raw)) return emptyPending();
  if (typeof raw.from !== 'string' || typeof raw.to !== 'string' || typeof raw.backupDir !== 'string') {
    return emptyPending();
  }

  return {
    from: raw.from,
    to: raw.to,
    channel: raw.channel === 'beta' ? 'beta' : 'stable',
    ref: typeof raw.ref === 'string' ? raw.ref : null,
    sha: typeof raw.sha === 'string' ? raw.sha : null,
    backupDir: raw.backupDir,
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
    attempts: Number.isInteger(raw.attempts) ? raw.attempts : 0,
  };
}

function normalizeLastCheck(raw) {
  if (!isObject(raw)) return null;

  return {
    at: Number.isFinite(raw.at) ? raw.at : null,
    channel: raw.channel === 'beta' ? 'beta' : 'stable',
    latest: typeof raw.latest === 'string' ? raw.latest : null,
    tag: typeof raw.tag === 'string' ? raw.tag : null,
    sha: typeof raw.sha === 'string' ? raw.sha : null,
    etag: typeof raw.etag === 'string' ? raw.etag : null,
  };
}

export function normalizeState(raw) {
  const base = defaultState();

  if (!isObject(raw)) return base;

  return {
    version: STATE_VERSION,
    installed: normalizeInstalled(raw.installed),
    pending: normalizePending(raw.pending),
    lastCheck: normalizeLastCheck(raw.lastCheck),
    lock: isObject(raw.lock) && Number.isFinite(raw.lock.at)
      ? { pid: Number.isInteger(raw.lock.pid) ? raw.lock.pid : null, at: raw.lock.at }
      : null,
  };
}

export function isLockStale(lock, now = Date.now(), ttlMs = LOCK_TTL_MS) {
  if (!lock || !Number.isFinite(lock.at)) return true;

  return now - lock.at > ttlMs;
}

/**
 * JSON-backed update state with an atomic write (tmp + rename).
 * The file lives outside the code tree, so swapping code never touches it.
 */
export function createStateStore({ filePath, now = Date.now } = {}) {
  if (typeof filePath !== 'string' || filePath === '') {
    throw new TypeError('createStateStore: filePath é obrigatório.');
  }

  function read() {
    try {
      if (!existsSync(filePath)) return defaultState();

      return normalizeState(JSON.parse(readFileSync(filePath, 'utf8')));
    } catch {
      return defaultState();
    }
  }

  function write(state) {
    const normalized = normalizeState(state);
    const tmp = `${filePath}.${process.pid}.tmp`;

    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`);
    renameSync(tmp, filePath);

    return normalized;
  }

  function update(mutator) {
    const next = mutator(read());

    return write(next ?? read());
  }

  function acquireLock(extra = {}) {
    const state = read();

    if (state.lock && !isLockStale(state.lock, now())) {
      return { ok: false, lock: state.lock };
    }

    const lock = { pid: process.pid, at: now(), ...extra };
    write({ ...state, lock });

    return { ok: true, lock };
  }

  function releaseLock() {
    const state = read();

    if (!state.lock) return false;

    write({ ...state, lock: null });

    return true;
  }

  function clear() {
    try {
      rmSync(filePath, { force: true });
    } catch {
      // Best effort.
    }
  }

  return Object.freeze({ filePath, read, write, update, acquireLock, releaseLock, clear });
}

/**
 * Reads the running project version from package.json.
 */
export function readProjectVersion(projectDir) {
  try {
    const raw = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8'));

    return typeof raw.version === 'string' ? raw.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
