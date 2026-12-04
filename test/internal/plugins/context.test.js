import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPluginContext } from '../../../src/internal/plugins/context.js';

function createDeps() {
  const calls = { commands: [], events: [] };

  return {
    calls,
    commands: {
      register: (pluginId, definition) => {
        calls.commands.push([pluginId, definition]);
        return definition;
      },
    },
    events: {
      on: (pluginId, type, handler, options) => {
        calls.events.push([pluginId, type, handler, options]);
        return () => {};
      },
    },
  };
}

test('monta o contexto com identidade e config store', () => {
  const deps = createDeps();
  const config = {
    get: (key) => ({ template: 'oi' })[key],
    all: () => ({ template: 'oi' }),
    set: () => {},
    reset: () => {},
    reload: () => {},
    schema: {},
    defaults: { template: 'oi' },
  };
  const ctx = createPluginContext({
    pluginId: 'welcome',
    manifest: { version: '1.2.3' },
    dir: '/plugins/welcome',
    config,
    db: { marker: 'db' },
    whatsapp: { marker: 'wa' },
    scheduler: { marker: 'sched' },
    commands: deps.commands,
    events: deps.events,
    bot: { name: () => 'Yui', ownerName: () => 'Ana' },
  });

  assert.equal(ctx.id, 'welcome');
  assert.equal(ctx.version, '1.2.3');
  assert.equal(ctx.dir, '/plugins/welcome');
  assert.equal(ctx.config.get('template'), 'oi');
  assert.deepEqual(ctx.config.all(), { template: 'oi' });
  assert.equal(ctx.db.marker, 'db');
  assert.equal(ctx.whatsapp.marker, 'wa');
  assert.equal(ctx.scheduler.marker, 'sched');
  assert.equal(ctx.bot.name(), 'Yui');
  assert.equal(ctx.bot.ownerName(), 'Ana');
  assert.equal(ctx.ui.bold('x'), '*x*');
  assert.equal(ctx.ui.plural(1, 'a', 'as'), '1 a');
  assert.equal(Object.isFrozen(ctx.ui), true);
  assert.equal('env' in ctx, false);
  assert.equal(Object.isFrozen(ctx), true);
  assert.equal(Object.isFrozen(ctx.bot), true);
});

test('commands.register injeta o pluginId', () => {
  const deps = createDeps();
  const ctx = createPluginContext({
    pluginId: 'ping',
    manifest: { version: '1.0.0' },
    commands: deps.commands,
    events: deps.events,
  });
  const def = { name: 'ping', run: () => {} };

  ctx.commands.register(def);

  assert.deepEqual(deps.calls.commands, [['ping', def]]);
});

test('events.on injeta o pluginId e repassa opções', () => {
  const deps = createDeps();
  const ctx = createPluginContext({
    pluginId: 'welcome',
    manifest: { version: '1.0.0' },
    commands: deps.commands,
    events: deps.events,
  });
  const handler = () => {};

  ctx.events.on('group.participants.add', handler, { priority: 5 });

  assert.deepEqual(deps.calls.events, [['welcome', 'group.participants.add', handler, { priority: 5 }]]);
});

test('usa logger padrão prefixado quando não injetado', () => {
  const ctx = createPluginContext({
    pluginId: 'ping',
    manifest: { version: '1.0.0' },
    commands: { register: () => {} },
    events: { on: () => {} },
  });

  assert.equal(typeof ctx.logger.error, 'function');
  assert.doesNotThrow(() => ctx.logger.debug('silencioso'));
});

test('bot usa defaults quando não injetado', () => {
  const ctx = createPluginContext({
    pluginId: 'ping',
    manifest: { version: '1.0.0' },
    commands: { register: () => {} },
    events: { on: () => {} },
  });

  assert.equal(ctx.bot.name(), 'Yui');
  assert.equal(ctx.bot.ownerName(), null);
  assert.equal(ctx.bot.settings(), null);
});

test('events.emit repassa ao bus com timeout por listener', async () => {
  const seen = [];
  const bus = {
    on: () => {},
    emit: async (type, payload, context) => {
      seen.push([type, payload, context]);
    },
  };
  const ctx = createPluginContext({
    pluginId: 'ping',
    manifest: { version: '1.0.0' },
    commands: { register: () => {} },
    events: bus,
    eventTimeout: (id) => (id === 'other' ? 123 : undefined),
  });

  await ctx.events.emit('psp:ping:done', { ok: true });

  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], 'psp:ping:done');
  assert.deepEqual(seen[0][1], { ok: true });
  assert.equal(typeof seen[0][2].timeoutMs, 'function');
  assert.equal(seen[0][2].timeoutMs('other'), 123);

  await assert.rejects(ctx.events.emit('', {}), /type/);
});

test('expõe host e client injetados', () => {
  const host = { list: () => [] };
  const client = { marker: 'raw' };
  const ctx = createPluginContext({
    pluginId: 'ping',
    manifest: { version: '1.0.0' },
    commands: { register: () => {} },
    events: { on: () => {} },
    bot: { name: () => 'Yui', ownerName: () => null, settings: () => ({ botName: 'Yui' }) },
    host,
    client,
  });

  assert.equal(ctx.host, host);
  assert.equal(ctx.client, client);
  assert.deepEqual(ctx.bot.settings(), { botName: 'Yui' });
});

test('exige pluginId', () => {
  assert.throws(() => createPluginContext({ manifest: {} }), /pluginId/);
});