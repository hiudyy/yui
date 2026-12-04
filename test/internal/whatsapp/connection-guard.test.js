import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  computeBackoffDelay,
  createConnectionGuard,
  isTerminalDisconnect,
} from '../../../src/internal/whatsapp/connection-guard.js';

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();

  return {
    setTimer(fn, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    count() {
      return timers.size;
    },
    pending() {
      return [...timers.values()];
    },
    run(predicate = () => true) {
      for (const [id, timer] of timers) {
        if (!predicate(timer)) continue;
        timers.delete(id);
        timer.fn();
        return timer.ms;
      }
      return null;
    },
    clear() {
      timers.clear();
    },
  };
}

function createLogger() {
  const entries = [];
  return {
    entries,
    info: (...args) => entries.push(['info', ...args]),
    warn: (...args) => entries.push(['warn', ...args]),
    error: (...args) => entries.push(['error', ...args]),
  };
}

function createFakeClient({ state = { registered: true, connected: true }, connectError = null } = {}) {
  return {
    connectCalls: 0,
    disconnectCalls: 0,
    state,
    connectError,
    async connect() {
      this.connectCalls += 1;
      if (this.connectError) throw this.connectError;
    },
    async disconnect() {
      this.disconnectCalls += 1;
    },
    getState() {
      return this.state;
    },
  };
}

function createGuard({ client = createFakeClient(), logger = createLogger(), options = {} } = {}) {
  const timers = createFakeTimers();
  const terminalEvents = [];
  const guard = createConnectionGuard(client, logger, {
    baseMs: 1_000,
    maxMs: 60_000,
    healthCheckIntervalMs: 15_000,
    healthCheckFailures: 3,
    random: () => 0.5,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTerminal: (event) => terminalEvents.push(event),
    ...options,
  });

  return { guard, client, logger, timers, terminalEvents };
}

test('computeBackoffDelay respeita metade fixa, teto e jitter', () => {
  assert.equal(computeBackoffDelay(0, { baseMs: 1_000, maxMs: 60_000, random: () => 0 }), 500);
  assert.equal(computeBackoffDelay(0, { baseMs: 1_000, maxMs: 60_000, random: () => 1 }), 1_000);
  assert.equal(computeBackoffDelay(10, { baseMs: 1_000, maxMs: 60_000, random: () => 1 }), 60_000);
  assert.equal(computeBackoffDelay(10, { baseMs: 1_000, maxMs: 60_000, random: () => 0 }), 30_000);
});

test('isTerminalDisconnect classifica logout, códigos e motivo de desconexão', () => {
  assert.equal(isTerminalDisconnect({ status: 'close', isLogout: true }), true);
  assert.equal(isTerminalDisconnect({ status: 'close', code: 401 }), true);
  assert.equal(isTerminalDisconnect({ status: 'close', reason: 'client_disconnected' }), true);
  assert.equal(isTerminalDisconnect({ status: 'close', code: 1006, reason: 'network' }), false);
  assert.equal(isTerminalDisconnect(undefined), false);
});

test('close transitório agenda reciclagem com disconnect + connect', async () => {
  const { guard, client, timers } = createGuard();

  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });
  assert.equal(timers.count(), 1);

  timers.run();
  await setImmediate();

  assert.equal(client.disconnectCalls, 1);
  assert.equal(client.connectCalls, 1);
});

test('conexão aberta reseta o backoff', async () => {
  const { guard, timers } = createGuard();

  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });
  guard.handleConnection({ status: 'open' });
  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });

  const [timer] = timers.pending();
  assert.equal(timer.ms, 750);
});

test('falha na reciclagem reagenda com backoff maior', async () => {
  const { guard, client, timers } = createGuard();
  client.connectError = new Error('offline');

  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });
  timers.run();
  await setImmediate();

  const [timer] = timers.pending();
  assert.equal(timer.ms, 1_500);
});

test('reciclagem é single-flight e ignora o close do próprio disconnect', async () => {
  const { guard, client, timers } = createGuard();

  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });
  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });
  assert.equal(timers.count(), 1);

  timers.run();
  guard.handleConnection({ status: 'close', reason: 'client_disconnected' });
  await setImmediate();

  assert.equal(client.disconnectCalls, 1);
  assert.equal(client.connectCalls, 1);
  assert.equal(timers.count(), 0);
});

test('logout e códigos terminais não reconectam e disparam onTerminal', () => {
  const { guard, timers, terminalEvents } = createGuard();

  guard.handleConnection({ status: 'close', isLogout: true, reason: 'logout', code: null });

  assert.equal(timers.count(), 0);
  assert.equal(guard.isTerminal(), true);
  assert.deepEqual(terminalEvents, [{ reason: 'logout', code: null, isLogout: true }]);
});

test('falha de conexão com código terminal encerra sem retry', () => {
  const { guard, timers, terminalEvents } = createGuard();
  const error = new Error('unauthorized');
  error.code = 401;

  guard.handleConnectFailure(error);

  assert.equal(timers.count(), 0);
  assert.equal(terminalEvents.length, 1);
});

test('falha de conexão transitória agenda retry', () => {
  const { guard, timers } = createGuard();

  guard.handleConnectFailure(new Error('offline'));

  assert.equal(timers.count(), 1);
});

test('stop cancela timers pendentes e impede reciclagem', async () => {
  const { guard, client, timers } = createGuard();

  guard.handleConnection({ status: 'close', reason: 'network', code: 1006 });
  guard.stop();

  assert.equal(timers.count(), 0);
  timers.clear();
  await setImmediate();
  assert.equal(client.connectCalls, 0);
});

test('watchdog força reciclagem após falhas consecutivas', async () => {
  const client = createFakeClient({ state: { registered: true, connected: false } });
  const { guard, timers } = createGuard({ client, options: { healthCheckFailures: 1 } });

  guard.start();
  const watchdogDelay = timers.run();
  assert.equal(watchdogDelay, 15_000);

  const reconnectTimer = timers.pending().find((timer) => timer.ms <= 1_000);
  assert.ok(reconnectTimer);

  timers.run((timer) => timer.ms <= 1_000);
  await setImmediate();

  assert.equal(client.disconnectCalls, 1);
  assert.equal(client.connectCalls, 1);
});

test('watchdog ignora sessão ainda não pareada', () => {
  const client = createFakeClient({ state: { registered: false, connected: false } });
  const { guard, timers } = createGuard({ client, options: { healthCheckFailures: 1 } });

  guard.start();
  timers.run();

  assert.equal(timers.pending().filter((timer) => timer.ms <= 1_000).length, 0);
});

test('watchdog não recicla quando a conexão está saudável', () => {
  const client = createFakeClient({ state: { registered: true, connected: true } });
  const { guard, timers } = createGuard({ client, options: { healthCheckFailures: 1 } });

  guard.start();
  timers.run();
  timers.run();

  assert.equal(timers.pending().filter((timer) => timer.ms <= 1_000).length, 0);
  assert.equal(client.connectCalls, 0);
});