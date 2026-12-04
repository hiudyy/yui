import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPendingTaskTracker } from '../../../src/internal/shared/pending-tasks.js';

test('drain aguarda tarefas pendentes e interrompe novas aceitações', async () => {
  let resolveTask;
  const task = new Promise((resolve) => { resolveTask = resolve; });
  const tracker = createPendingTaskTracker();
  tracker.track(task);

  let drained = false;
  const drainPromise = tracker.drain().then(() => { drained = true; });
  await Promise.resolve();

  assert.equal(drained, false);
  assert.equal(tracker.isAccepting(), false);
  assert.equal(tracker.track(Promise.resolve()), null);

  resolveTask();
  await drainPromise;
  assert.equal(drained, true);
});

test('drain respeita o timeout quando uma tarefa não termina', async () => {
  let timeoutCallback;
  const cleared = [];
  const tracker = createPendingTaskTracker({
    timeoutMs: 5_000,
    setTimer(callback) {
      timeoutCallback = callback;
      return 1;
    },
    clearTimer(id) {
      cleared.push(id);
    },
  });
  tracker.track(new Promise(() => {}));

  const drainPromise = tracker.drain();
  assert.equal(typeof timeoutCallback, 'function');

  timeoutCallback();
  await drainPromise;

  assert.deepEqual(cleared, [1]);
});

test('drain sem tarefas termina imediatamente', async () => {
  const tracker = createPendingTaskTracker();

  await tracker.drain();

  assert.equal(tracker.isAccepting(), false);
});
