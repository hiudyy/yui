import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCircuitBreaker } from '../../../src/internal/plugins/errors.js';

test('breaker dispara após N falhas e retoma após o cooldown', () => {
  let clock = 1_000;
  const breaker = createCircuitBreaker({ threshold: 3, cooldownMs: 60_000, now: () => clock });

  assert.equal(breaker.isPaused('ping'), false);
  assert.deepEqual(breaker.recordFailure('ping'), { tripped: false, failures: 1 });
  assert.deepEqual(breaker.recordFailure('ping'), { tripped: false, failures: 2 });

  const tripped = breaker.recordFailure('ping');
  assert.equal(tripped.tripped, true);
  assert.equal(breaker.isPaused('ping'), true);

  clock += 59_999;
  assert.equal(breaker.isPaused('ping'), true);

  clock += 1;
  assert.equal(breaker.isPaused('ping'), false);

  breaker.recordFailure('ping');
  breaker.recordSuccess('ping');
  assert.equal(breaker.isPaused('ping'), false);
});

test('breaker isola plugins e tolera id ausente', () => {
  const breaker = createCircuitBreaker({ threshold: 1 });

  assert.deepEqual(breaker.recordFailure(), { tripped: false });
  breaker.recordFailure('a');
  assert.equal(breaker.isPaused('a'), true);
  assert.equal(breaker.isPaused('b'), false);

  breaker.reset('a');
  assert.equal(breaker.isPaused('a'), false);
});
