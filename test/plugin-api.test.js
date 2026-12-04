import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, PLUGIN_API_VERSION } from '../src/plugin-api.js';

test('definePlugin aceita definição válida e congela o resultado', () => {
  const setup = () => {};
  const definition = definePlugin({ setup });

  assert.equal(definition.setup, setup);
  assert.equal(Object.isFrozen(definition), true);
});

test('definePlugin aceita hooks opcionais válidos', () => {
  const definition = definePlugin({
    setup() {},
    start() {},
    stop() {},
    validateConfig: () => [],
  });

  assert.equal(typeof definition.start, 'function');
  assert.equal(typeof definition.stop, 'function');
  assert.equal(typeof definition.validateConfig, 'function');
});

test('definePlugin rejeita definição sem setup', () => {
  assert.throws(() => definePlugin({}), /setup/);
});

test('definePlugin rejeita setup que não é função', () => {
  assert.throws(() => definePlugin({ setup: 'nope' }), /setup/);
});

test('definePlugin rejeita hooks opcionais que não são funções', () => {
  assert.throws(() => definePlugin({ setup() {}, start: 1 }), /start/);
  assert.throws(() => definePlugin({ setup() {}, stop: {} }), /stop/);
  assert.throws(() => definePlugin({ setup() {}, validateConfig: [] }), /validateConfig/);
});

test('definePlugin rejeita null, array e primitivos', () => {
  assert.throws(() => definePlugin(null), /objeto/);
  assert.throws(() => definePlugin([]), /objeto/);
  assert.throws(() => definePlugin('plugin'), /objeto/);
});

test('definePlugin não muta a definição original', () => {
  const original = { setup() {} };
  const defined = definePlugin(original);

  assert.notEqual(defined, original);
  assert.equal(Object.isFrozen(original), false);
});

test('PLUGIN_API_VERSION é 1', () => {
  assert.equal(PLUGIN_API_VERSION, 1);
});