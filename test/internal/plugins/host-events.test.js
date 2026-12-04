import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { openPluginDatabase } from '../../../src/internal/plugins/database.js';
import { createPluginHost } from '../../../src/internal/plugins/host.js';
import { createPluginHarness, writePlugin } from '../../helpers/plugin-harness.js';

const LOG_JID = 'log@s.whatsapp.net';

function manifest(id, overrides = {}) {
  return {
    id,
    name: id,
    version: '1.0.0',
    apiVersion: 1,
    description: `${id} plugin`,
    entry: 'index.js',
    ...overrides,
  };
}

function listenCode(type, options = '') {
  return [
    'export default {',
    '  async setup(ctx) {',
    `    ctx.events.on(${JSON.stringify(type)}, async () => {`,
    `      await ctx.whatsapp.sendText(${JSON.stringify(LOG_JID)}, 'hit');`,
    `    }${options});`,
    '  },',
    '};',
    '',
  ].join('\n');
}

function groupCode() {
  return [
    'export default {',
    '  async setup(ctx) {',
    "    ctx.events.on('group.participants.add', async (event) => {",
    `      await ctx.whatsapp.sendText(${JSON.stringify(LOG_JID)}, event.groupJid);`,
    '    });',
    '  },',
    '};',
    '',
  ].join('\n');
}

function rawCode() {
  return [
    'export default {',
    '  async setup(ctx) {',
    "    ctx.events.on('raw', async ({ name }) => {",
    `      await ctx.whatsapp.sendText(${JSON.stringify(LOG_JID)}, name);`,
    '    });',
    '  },',
    '};',
    '',
  ].join('\n');
}

function createHost(harness, overrides = {}) {
  return createPluginHost({
    client: harness.client,
    config: {
      pluginsDir: harness.pluginsDir,
      pluginDbPath: harness.dbPath,
      commandPrefix: '!',
      ownerJids: [],
      logLevel: 'error',
      ...overrides,
    },
    logger: harness.logger,
  });
}

function incoming(text, overrides = {}) {
  return {
    key: { id: 'm1', remoteJid: '5511@s.whatsapp.net', fromMe: false, ...overrides.key },
    message: { conversation: text },
    pushName: 'Ana',
  };
}

async function startHost(t, plugins, config = {}) {
  const harness = await createPluginHarness();

  for (const [id, spec] of plugins) await writePlugin(harness, id, spec);

  const host = createHost(harness, config);

  t.after(async () => {
    await host.stop();
    await harness.cleanup();
  });

  await host.start();

  return { harness, host };
}

test('entrega message.received normalizado ao plugin', async (t) => {
  const { harness } = await startHost(t, [['ev', { manifest: manifest('ev'), code: listenCode('message.received') }]]);

  harness.client.emit('message', incoming('oi'));
  await setImmediate();

  assert.equal(harness.client.sends.length, 1);
  assert.deepEqual(harness.client.sends[0].slice(0, 2), [LOG_JID, 'hit']);
});

test('entrega eventos brutos embrulhados no listener raw', async (t) => {
  const { harness } = await startHost(t, [['ev', { manifest: manifest('ev'), code: rawCode() }]]);

  harness.client.emit('receipt', { chatJid: 'c@s.whatsapp.net', status: 'read', messageIds: ['a'] });
  await setImmediate();

  assert.equal(harness.client.sends[0][1], 'receipt');
});

test('includeSelf padrão ignora mensagens enviadas; opt-in entrega', async (t) => {
  const off = await startHost(t, [['ev', { manifest: manifest('ev'), code: listenCode('message.sent') }]]);
  off.harness.client.emit('message_send', { to: 'g@g.us', id: 'x', message: {} });
  await setImmediate();
  assert.equal(off.harness.client.sends.length, 0);

  const on = await startHost(t, [[
    'ev',
    { manifest: manifest('ev'), code: listenCode('message.sent', ', { includeSelf: true }') },
  ]]);
  on.harness.client.emit('message_send', { to: 'g@g.us', id: 'x', message: {} });
  await setImmediate();
  assert.equal(on.harness.client.sends.length, 1);
});

test('respeita o estado por grupo dos plugins', async (t) => {
  const { harness } = await startHost(t, [['ev', { manifest: manifest('ev'), code: groupCode() }]]);
  const side = openPluginDatabase({ path: harness.dbPath });

  t.after(() => side.close());

  const groupEvent = { groupJid: 'g@g.us', action: 'add', authorJid: 'a@s.whatsapp.net', participants: [] };

  harness.client.emit('group', groupEvent);
  await setImmediate();
  assert.equal(harness.client.sends.length, 1);

  side.setGroupState('ev', 'g@g.us', false);
  harness.client.emit('group', groupEvent);
  await setImmediate();
  assert.equal(harness.client.sends.length, 1);

  side.setGroupState('ev', 'g@g.us', true);
  harness.client.emit('group', groupEvent);
  await setImmediate();
  assert.equal(harness.client.sends.length, 2);
});

test('stop remove as assinaturas de eventos do cliente', async (t) => {
  const harness = await createPluginHarness();

  t.after(() => harness.cleanup());

  await writePlugin(harness, 'ev', { manifest: manifest('ev'), code: listenCode('message.received') });

  const host = createHost(harness);
  await host.start();

  assert.ok(harness.client.listenerCount('group') >= 1);

  await host.stop();

  assert.equal(harness.client.listenerCount('group'), 0);
  assert.equal(harness.client.listenerCount('message'), 0);
});

test('handler travado sofre timeout e não bloqueia outro plugin', async (t) => {
  const hung = [
    'export default {',
    '  async setup(ctx) {',
    "    ctx.events.on('message.received', () => new Promise(() => {}));",
    '  },',
    '};',
    '',
  ].join('\\n');

  const { harness } = await startHost(t, [
    ['hung', { manifest: manifest('hung', { timeoutMs: 1_000 }), code: hung }],
    ['ev', { manifest: manifest('ev'), code: listenCode('message.received') }],
  ]);

  harness.client.emit('message', incoming('oi'));
  await new Promise((resolve) => setTimeout(resolve, 1_100));

  assert.equal(harness.client.sends.length, 1);
  assert.ok(harness.logger.entries.some((entry) => entry.level === 'error'));
});

test('pluginTimeoutMs funciona como teto sobre o timeout do manifesto', async (t) => {
  const hung = [
    'export default {',
    '  async setup(ctx) {',
    "    ctx.events.on('message.received', () => new Promise(() => {}));",
    '  },',
    '};',
    '',
  ].join('\\n');

  const { harness } = await startHost(
    t,
    [
      ['hung', { manifest: manifest('hung', { timeoutMs: 60_000 }), code: hung }],
      ['ev', { manifest: manifest('ev'), code: listenCode('message.received') }],
    ],
    { pluginTimeoutMs: 20 },
  );

  harness.client.emit('message', incoming('oi'));
  await setImmediate();

  assert.equal(harness.client.sends.length, 1);
});

test('eventos debug só são assinados quando habilitados', async (t) => {
  const enabled = await startHost(
    t,
    [['ev', { manifest: manifest('ev'), code: rawCode() }]],
    { pluginDebugEvents: true },
  );

  assert.equal(enabled.harness.client.listenerCount('debug_client_error'), 1);

  enabled.harness.client.emit('debug_client_error', { error: new Error('x') });
  await setImmediate();
  assert.equal(enabled.harness.client.sends[0][1], 'debug_client_error');

  const disabled = await startHost(t, [['ev', { manifest: manifest('ev'), code: rawCode() }]]);
  assert.equal(disabled.harness.client.listenerCount('debug_client_error'), 0);
});