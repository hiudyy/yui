import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startHeartbeat } from '../../../src/internal/process/heartbeat.js';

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
    runNext() {
      const [id, timer] = timers.entries().next().value ?? [];
      if (!id) return null;
      timers.delete(id);
      timer.fn();
      return timer.ms;
    },
  };
}

test('startHeartbeat envia imediatamente e a cada intervalo', () => {
  const timers = createFakeTimers();
  const messages = [];
  const heartbeat = startHeartbeat({
    intervalMs: 1_000,
    send: (message) => messages.push(message),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'heartbeat');

  timers.runNext();

  assert.equal(messages.length, 2);
  heartbeat.stop();
  assert.equal(timers.count(), 0);
});

test('startHeartbeat é no-op sem canal IPC', () => {
  const heartbeat = startHeartbeat({ send: null });

  assert.equal(typeof heartbeat.stop, 'function');
  heartbeat.stop();
});

test('startHeartbeat não propaga erro do canal e segue agendado', () => {
  const timers = createFakeTimers();
  const errors = [];
  const heartbeat = startHeartbeat({
    intervalMs: 1_000,
    send: () => {
      throw new Error('channel closed');
    },
    onError: (error) => errors.push(error),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  assert.equal(errors.length, 1);
  assert.equal(timers.count(), 1);

  timers.runNext();
  assert.equal(errors.length, 2);

  heartbeat.stop();
});