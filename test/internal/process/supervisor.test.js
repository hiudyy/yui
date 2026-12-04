import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createSupervisor } from '../../../src/internal/process/supervisor.js';

function createFakeSpawn() {
  const children = [];
  const calls = [];

  function spawnFn(execPath, args, options) {
    const child = new EventEmitter();
    child.killCalls = [];
    child.kill = (signal) => {
      child.killCalls.push(signal);
      return true;
    };
    children.push(child);
    calls.push({ execPath, args, options });
    return child;
  }

  return { spawnFn, children, calls };
}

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
      return [...timers.values()].sort((a, b) => a.ms - b.ms);
    },
    runNext() {
      let selectedId = null;
      let selected = null;

      for (const [id, timer] of timers) {
        if (selected === null || timer.ms < selected.ms) {
          selectedId = id;
          selected = timer;
        }
      }

      if (selectedId === null) return null;
      timers.delete(selectedId);
      selected.fn();
      return selected.ms;
    },
  };
}

function createHarness({
  heartbeatCheckIntervalMs = 60_000,
  heartbeatTimeoutMs = 90_000,
} = {}) {
  const spawner = createFakeSpawn();
  const timers = createFakeTimers();
  const exits = [];
  const logs = [];
  let clock = 0;

  const supervisor = createSupervisor({
    spawnFn: spawner.spawnFn,
    execPath: '/usr/bin/node',
    workerPath: '/app/src/start.js',
    args: ['--code'],
    exit: (code) => exits.push(code),
    logger: { error: (...args) => logs.push(args) },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: () => clock,
    heartbeatCheckIntervalMs,
    heartbeatTimeoutMs,
  });

  return {
    supervisor,
    ...spawner,
    timers,
    exits,
    logs,
    advance(ms) {
      clock += ms;
    },
  };
}

test('start inicia o worker com caminho, argumentos e canal IPC', () => {
  const harness = createHarness();

  harness.supervisor.start();

  assert.equal(harness.calls.length, 1);
  assert.equal(harness.calls[0].execPath, '/usr/bin/node');
  assert.deepEqual(harness.calls[0].args, ['/app/src/start.js', '--code']);
  assert.deepEqual(harness.calls[0].options.stdio, ['inherit', 'inherit', 'inherit', 'ipc']);
});

test('crash reinicia o worker após o delay inicial', () => {
  const harness = createHarness();
  harness.supervisor.start();

  harness.children[0].emit('exit', 1, null);

  assert.equal(harness.exits.length, 0);
  assert.equal(harness.timers.pending()[0].ms, 0);

  harness.timers.runNext();

  assert.equal(harness.calls.length, 2);
});

test('saída intencional (código 0) encerra sem restart', () => {
  const harness = createHarness();
  harness.supervisor.start();

  harness.children[0].emit('exit', 0, null);

  assert.deepEqual(harness.exits, [0]);
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.timers.count(), 0);
});

test('código terminal 78 encerra sem restart', () => {
  const harness = createHarness();
  harness.supervisor.start();

  harness.children[0].emit('exit', 78, null);

  assert.deepEqual(harness.exits, [78]);
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.timers.count(), 0);
});

test('SIGINT é encaminhado e o supervisor encerra após o worker', () => {
  const harness = createHarness();
  harness.supervisor.start();

  harness.supervisor.forwardSignal('SIGINT');

  assert.deepEqual(harness.children[0].killCalls, ['SIGINT']);

  harness.children[0].emit('exit', null, 'SIGINT');

  assert.deepEqual(harness.exits, [0]);
  assert.equal(harness.timers.count(), 0);
});

test('SIGKILL é enviado se o worker não encerrar no timeout', () => {
  const harness = createHarness({ heartbeatCheckIntervalMs: 60_000 });
  harness.supervisor.start();

  harness.supervisor.forwardSignal('SIGTERM');
  assert.equal(harness.timers.pending()[0].ms, 15_000);

  harness.timers.runNext();

  assert.deepEqual(harness.children[0].killCalls, ['SIGTERM', 'SIGKILL']);
});

test('backoff cresce em quedas consecutivas', () => {
  const harness = createHarness();
  harness.supervisor.start();

  harness.children[0].emit('exit', 1, null);
  harness.timers.runNext();
  harness.children[1].emit('exit', 1, null);

  assert.equal(harness.timers.pending()[0].ms, 1_000);
});

test('execução estável reseta o backoff', () => {
  const harness = createHarness();
  harness.supervisor.start();

  harness.children[0].emit('exit', 1, null);
  harness.timers.runNext();

  harness.advance(5 * 60_000);
  harness.children[1].emit('exit', 1, null);

  assert.equal(harness.timers.pending()[0].ms, 0);
});

test('sinal sem worker encerra imediatamente', () => {
  const harness = createHarness();

  harness.supervisor.forwardSignal('SIGINT');

  assert.deepEqual(harness.exits, [0]);
});

test('heartbeat saudável não reinicia o worker', () => {
  const harness = createHarness({ heartbeatCheckIntervalMs: 1_000, heartbeatTimeoutMs: 3_000 });
  harness.supervisor.start();

  harness.advance(2_000);
  harness.children[0].emit('message', { type: 'heartbeat' });
  harness.timers.runNext();

  assert.deepEqual(harness.children[0].killCalls, []);
});

test('worker travado sem heartbeat recebe SIGKILL', () => {
  const harness = createHarness({ heartbeatCheckIntervalMs: 1_000, heartbeatTimeoutMs: 3_000 });
  harness.supervisor.start();

  harness.advance(4_000);
  harness.timers.runNext();

  assert.deepEqual(harness.children[0].killCalls, ['SIGKILL']);
});

test('worker reiniciado volta a contar heartbeat do zero', () => {
  const harness = createHarness({ heartbeatCheckIntervalMs: 1_000, heartbeatTimeoutMs: 3_000 });
  harness.supervisor.start();

  harness.children[0].emit('exit', 1, null);
  harness.timers.runNext();
  harness.children[1].emit('message', { type: 'heartbeat' });

  harness.advance(2_000);
  harness.timers.runNext();

  assert.deepEqual(harness.children[1].killCalls, []);
});