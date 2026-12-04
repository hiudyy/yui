import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCliArgs } from '../../../src/internal/shared/cli-args.js';

test('parseCliArgs returns usePairingCode false when --code is absent', () => {
  const result = parseCliArgs(['node', 'src/start.js']);
  assert.equal(result.usePairingCode, false);
});

test('parseCliArgs returns usePairingCode true when --code is present', () => {
  const result = parseCliArgs(['node', 'src/start.js', '--code']);
  assert.equal(result.usePairingCode, true);
});

test('parseCliArgs ignores unrelated arguments', () => {
  const result = parseCliArgs(['node', 'src/start.js', '--verbose', '--env=test']);
  assert.equal(result.usePairingCode, false);
});

test('parseCliArgs handles --code among other arguments', () => {
  const result = parseCliArgs(['node', 'src/start.js', '--verbose', '--code', '--env=test']);
  assert.equal(result.usePairingCode, true);
});

test('parseCliArgs returns a frozen object', () => {
  const result = parseCliArgs(['node', 'src/start.js']);
  assert.ok(Object.isFrozen(result));
});