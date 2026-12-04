import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPluginDatabase } from '../../../src/internal/plugins/database.js';
import { buildPluginDefaults, buildPluginSchema, coerceConfigValue, createPluginConfig } from '../../../src/internal/plugins/plugin-config.js';
import { createTempWorkspace } from '../../helpers/plugin-harness.js';

function createDb(t) {
  return (async () => {
    const workspace = await createTempWorkspace();
    t.after(() => workspace.cleanup());

    return openPluginDatabase({ path: workspace.dbPath });
  })();
}

test('buildPluginSchema infere primitivos e respeita schema explícito', () => {
  const schema = buildPluginSchema(
    { cooldownMs: 1000, extra: { nested: true } },
    { cooldownMs: Object.freeze({ type: 'number', default: 2000 }) },
  );

  assert.equal(schema.cooldownMs.default, 2000);
  assert.equal('extra' in schema, false);
});

test('coerceConfigValue converte número e booleano a partir de string', () => {
  assert.equal(coerceConfigValue({ type: 'number' }, '2000', 'cooldownMs'), 2000);
  assert.equal(coerceConfigValue({ type: 'boolean' }, 'on', 'flag'), true);
  assert.equal(coerceConfigValue({ type: 'boolean' }, 'off', 'flag'), false);
  assert.equal(coerceConfigValue({ type: 'string' }, 'oi', 'template'), 'oi');

  assert.throws(() => coerceConfigValue({ type: 'number' }, 'abc', 'cooldownMs'), /número/);
  assert.throws(() => coerceConfigValue({ type: 'boolean' }, 'talvez', 'flag'), /true ou false/);
  assert.throws(
    () => coerceConfigValue({ type: 'string', choices: ['on', 'off'] }, 'x', 'mode'),
    /um de/,
  );
});

test('createPluginConfig persiste overrides e aplica reset', async (t) => {
  const db = await createDb(t);
  const manifest = {
    defaultConfig: { cooldownMs: 1000 },
    configSchema: { mode: Object.freeze({ type: 'string', choices: ['on', 'off'], default: 'on' }) },
  };
  const config = createPluginConfig({ pluginId: 'ping', manifest, db });

  assert.equal(config.get('cooldownMs'), 1000);
  assert.equal(config.get('mode'), 'on');

  config.set('cooldownMs', '2000');
  assert.equal(config.get('cooldownMs'), 2000);
  assert.equal(db.pluginConfigGet('ping', 'cooldownMs'), 2000);

  config.reset('cooldownMs');
  assert.equal(config.get('cooldownMs'), 1000);

  config.set('mode', 'off');
  config.reset();
  assert.deepEqual(config.all(), { cooldownMs: 1000, mode: 'on' });
});

test('createPluginConfig rejeita chave inválida e valor fora do schema', async (t) => {
  const db = await createDb(t);
  const config = createPluginConfig({
    pluginId: 'ping',
    manifest: { defaultConfig: {}, configSchema: { mode: Object.freeze({ type: 'string', choices: ['on', 'off'], default: 'on' }) } },
    db,
  });

  assert.throws(() => config.set('', 'x'), /chave inválida/);
  assert.throws(() => config.set('mode', 'x'), /um de/);
});

test('buildPluginDefaults prioriza default do schema', () => {
  const defaults = buildPluginDefaults(
    { cooldownMs: 1000 },
    { cooldownMs: Object.freeze({ type: 'number', default: 2000 }) },
  );

  assert.equal(defaults.cooldownMs, 2000);
});
