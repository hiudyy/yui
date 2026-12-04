import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScheduler } from '../../../src/internal/plugins/scheduler.js';

function createFakeTimers() {
  let id = 0;
  const timeouts = new Map();
  const intervals = new Map();

  return {
    timeouts,
    intervals,
    setTimer(fn, delay) {
      const handle = `t${++id}`;
      timeouts.set(handle, { fn, delay });
      return handle;
    },
    clearTimer(handle) {
      timeouts.delete(handle);
    },
    setIntervalFn(fn, delay) {
      const handle = `i${++id}`;
      intervals.set(handle, { fn, delay });
      return handle;
    },
    clearIntervalFn(handle) {
      intervals.delete(handle);
    },
  };
}

test('after agenda, executa uma vez e deixa de rastrear', () => {
  const timers = createFakeTimers();
  const scheduler = createScheduler(timers);
  let runs = 0;

  scheduler.after(100, () => { runs += 1; });

  assert.equal(scheduler.pending(), 1);
  const [handle] = timers.timeouts.keys();
  timers.timeouts.get(handle).fn();

  assert.equal(runs, 1);
  assert.equal(scheduler.pending(), 0);
});

test('every agenda repetidamente até cancelar', () => {
  const timers = createFakeTimers();
  const scheduler = createScheduler(timers);
  let runs = 0;
  const handle = scheduler.every(50, () => { runs += 1; });

  timers.intervals.get(handle).fn();
  timers.intervals.get(handle).fn();

  assert.equal(runs, 2);

  assert.equal(scheduler.cancel(handle), true);
  assert.equal(scheduler.pending(), 0);
});

test('cancel devolve false para handle desconhecido', () => {
  const scheduler = createScheduler(createFakeTimers());

  assert.equal(scheduler.cancel('nope'), false);
});

test('clearAll limpa timeouts e intervals', () => {
  const timers = createFakeTimers();
  const scheduler = createScheduler(timers);

  scheduler.after(1, () => {});
  scheduler.every(1, () => {});

  assert.equal(scheduler.pending(), 2);
  scheduler.clearAll();

  assert.equal(scheduler.pending(), 0);
  assert.equal(timers.timeouts.size, 0);
  assert.equal(timers.intervals.size, 0);
});
