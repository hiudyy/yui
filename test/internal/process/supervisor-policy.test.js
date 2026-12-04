import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeRestartDelay,
  isStableRun,
  shouldRestart,
  STABLE_RUN_MS,
} from '../../../src/internal/process/supervisor-policy.js';

test('shouldRestart reinicia em crash e ignora saída intencional/terminal', () => {
  assert.equal(shouldRestart({ code: 1 }), true);
  assert.equal(shouldRestart({ code: null }), true);
  assert.equal(shouldRestart({ code: 0 }), false);
  assert.equal(shouldRestart({ code: 78 }), false);
  assert.equal(shouldRestart({ code: 1, stopping: true }), false);
});

test('computeRestartDelay segue a escada e satura no último valor', () => {
  assert.equal(computeRestartDelay(0), 0);
  assert.equal(computeRestartDelay(1), 1_000);
  assert.equal(computeRestartDelay(2), 2_000);
  assert.equal(computeRestartDelay(3), 5_000);
  assert.equal(computeRestartDelay(4), 10_000);
  assert.equal(computeRestartDelay(5), 30_000);
  assert.equal(computeRestartDelay(99), 30_000);
});

test('computeRestartDelay ignora índices negativos', () => {
  assert.equal(computeRestartDelay(-1), 0);
});

test('isStableRun considera estável após o limiar', () => {
  assert.equal(isStableRun(STABLE_RUN_MS - 1), false);
  assert.equal(isStableRun(STABLE_RUN_MS), true);
  assert.equal(isStableRun(10, 5), true);
});