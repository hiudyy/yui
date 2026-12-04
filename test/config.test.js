import assert from 'node:assert/strict';
import { isAbsolute, resolve } from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.js';

test('configuração é fixa e independente do ambiente', () => {
  process.env.LOG_LEVEL = 'debug';
  process.env.OWNER_JIDS = 'x@s.whatsapp.net';
  process.env.HEALTH_CHECK_FAILURES = '99';

  assert.equal(config.logLevel, 'error');
  assert.equal(config.healthCheckFailures, 5);
  assert.deepEqual(config.ownerJids, []);

  delete process.env.LOG_LEVEL;
  delete process.env.OWNER_JIDS;
  delete process.env.HEALTH_CHECK_FAILURES;
});

test('identidade e store são fixos', () => {
  assert.equal(config.sessionId, 'yui');
  assert.equal(config.storePath, resolve('.auth/state.sqlite'));
  assert.equal(isAbsolute(config.storePath), true);
});

test('resiliência usa os valores esperados', () => {
  assert.equal(config.reconnectBaseMs, 1_000);
  assert.equal(config.reconnectMaxMs, 60_000);
  assert.equal(config.healthCheckIntervalMs, 15_000);
  assert.equal(config.healthCheckFailures, 5);
  assert.equal(config.connectTimeoutMs, 20_000);
  assert.ok(config.reconnectMaxMs >= config.reconnectBaseMs);
});

test('plugins ficam na raiz e o banco em data/', () => {
  assert.equal(config.pluginsDir, resolve('plugins'));
  assert.equal(config.pluginDbPath, resolve('data/yui.sqlite'));
  assert.equal(config.pluginsStrict, false);
  assert.equal(config.pluginTimeoutMs, 10_000);
  assert.equal(config.pluginWatch, false);
  assert.equal(config.pluginDebugEvents, false);
  assert.deepEqual(config.pluginsEnabled, ['*']);
  assert.deepEqual(config.pluginsDisabled, []);
});

test('defaults de comandos ficam no código (DB vence em runtime)', () => {
  assert.equal(config.commandPrefix, '!');
  assert.equal(config.commandUnknown, 'ignore');
  assert.deepEqual(config.ownerJids, []);
});

test('configuração é congelada', () => {
  assert.equal(Object.isFrozen(config), true);
  assert.throws(() => {
    config.sessionId = 'outro';
  }, TypeError);
});