import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStateStore, defaultState, isLockStale, normalizeState } from '../../../src/internal/update/state.js';

function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'yui-state-'));

  t.after(() => rmSync(dir, { recursive: true, force: true }));

  return join(dir, 'state.json');
}

test('createStateStore lê default e persiste roundtrip', (t) => {
  const store = createStateStore({ filePath: tempFile(t) });

  assert.deepEqual(store.read(), defaultState());

  store.write({
    ...store.read(),
    installed: { version: '1.2.0', channel: 'beta', ref: 'beta-abc', sha: 'abcdef', at: 10 },
    lock: { pid: 1, at: 2 },
  });

  const loaded = store.read();

  assert.equal(loaded.installed.version, '1.2.0');
  assert.equal(loaded.installed.channel, 'beta');
  assert.equal(loaded.lock.pid, 1);
});

test('lock é exclusivo enquanto válido e libera depois', (t) => {
  const store = createStateStore({ filePath: tempFile(t) });

  const first = store.acquireLock({ op: 'update' });

  assert.equal(first.ok, true);
  assert.equal(first.lock.pid, process.pid);
  assert.equal(store.acquireLock().ok, false);

  store.releaseLock();

  assert.equal(store.acquireLock().ok, true);
});

test('lock expirado pode ser retomado', (t) => {
  const store = createStateStore({ filePath: tempFile(t) });
  const stale = { pid: 999, at: Date.now() - 31 * 60 * 1000 };

  store.write({ ...store.read(), lock: stale });

  assert.equal(isLockStale(stale), true);
  assert.equal(store.acquireLock().ok, true);
  assert.equal(store.read().lock.pid, process.pid);
});

test('normalizeState descarta lixo e aceita parcial', () => {
  const normalized = normalizeState({
    installed: { version: '2.0.0', channel: 'x' },
    pending: { from: '1.0.0', to: '2.0.0', backupDir: '/b', channel: 'beta', attempts: 3 },
    lastCheck: { at: 5, channel: 'beta', latest: '2.0.0', etag: 'e' },
    lock: { pid: 7, at: 8 },
    extra: true,
  });

  assert.equal(normalized.version, 1);
  assert.equal(normalized.installed.channel, 'stable');
  assert.equal(normalized.pending.attempts, 3);
  assert.equal(normalized.lastCheck.etag, 'e');
  assert.equal(normalized.lock.pid, 7);
  assert.equal('extra' in normalized, false);
  assert.deepEqual(normalizeState('nope'), defaultState());
});
