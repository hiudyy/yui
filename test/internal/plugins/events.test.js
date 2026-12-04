import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEventBus } from '../../../src/internal/plugins/events.js';

test('emit chama listeners do tipo na ordem de prioridade', async () => {
  const bus = createEventBus();
  const order = [];

  bus.on('p1', 'message.received', () => { order.push('low'); }, { priority: 1 });
  bus.on('p2', 'message.received', () => { order.push('high'); }, { priority: 10 });

  await bus.emit('message.received', {});

  assert.deepEqual(order, ['high', 'low']);
});

test('on devolve unsubscribe e off remove', async () => {
  const bus = createEventBus();
  let calls = 0;
  const handler = () => { calls += 1; };
  const unsubscribe = bus.on('p1', 'x', handler);

  unsubscribe();
  await bus.emit('x', {});

  assert.equal(calls, 0);
  assert.equal(bus.off('p1', 'x', handler), false);
});

test('filter impede a entrega', async () => {
  const bus = createEventBus();
  let calls = 0;

  bus.on('p1', 'x', () => { calls += 1; }, { filter: (payload) => payload.ok === true });

  await bus.emit('x', { ok: false });
  await bus.emit('x', { ok: true });

  assert.equal(calls, 1);
});

test('includeSelf=false ignora eventos do próprio plugin', async () => {
  const bus = createEventBus();
  let calls = 0;

  bus.on('p1', 'x', () => { calls += 1; }, { includeSelf: false });

  await bus.emit('x', {}, { fromSelf: true });
  await bus.emit('x', {}, { fromSelf: false });

  assert.equal(calls, 1);
});

test('includeSelf padrão é false', async () => {
  const bus = createEventBus();
  let calls = 0;

  bus.on('p1', 'x', () => { calls += 1; });

  await bus.emit('x', {}, { fromSelf: true });
  await bus.emit('x', {}, { fromSelf: false });

  assert.equal(calls, 1);
});

test('pluginFilter bloqueia plugins específicos', async () => {
  const bus = createEventBus();
  const seen = [];

  bus.on('p1', 'x', () => seen.push('p1'));
  bus.on('p2', 'x', () => seen.push('p2'));

  await bus.emit('x', {}, { pluginFilter: (pluginId) => pluginId !== 'p1' });

  assert.deepEqual(seen, ['p2']);
});

test('emitRaw entrega o evento nomeado e o raw embrulhado', async () => {
  const bus = createEventBus();
  const named = [];
  const raw = [];

  bus.on('p1', 'group', (payload) => { named.push(payload); });
  bus.on('p1', 'raw', (event) => { raw.push(event); });

  await bus.emitRaw('group', { action: 'add' });

  assert.deepEqual(named, [{ action: 'add' }]);
  assert.deepEqual(raw, [{ name: 'group', payload: { action: 'add' } }]);
});

test('emit não entrega eventos normalizados aos listeners raw', async () => {
  const bus = createEventBus();
  let rawCalls = 0;

  bus.on('p1', 'raw', () => { rawCalls += 1; });

  await bus.emit('group.participants.add', { groupJid: 'g@g.us' });

  assert.equal(rawCalls, 0);
});

test('erro de um listener não impede os demais', async () => {
  const errors = [];
  const bus = createEventBus({ logger: { error: (...args) => errors.push(args) } });
  const seen = [];

  bus.on('p1', 'x', () => { throw new Error('boom'); });
  bus.on('p2', 'x', () => { seen.push('ok'); });

  await bus.emit('x', {});

  assert.deepEqual(seen, ['ok']);
  assert.equal(errors.length, 1);
});

test('onError recebe plugin, erro e tipo da falha', async () => {
  const seen = [];
  const bus = createEventBus({ onError: (pluginId, error, type) => seen.push([pluginId, error.message, type]) });

  bus.on('p1', 'x', () => { throw new Error('boom'); });

  await bus.emit('x', {});

  assert.deepEqual(seen, [['p1', 'boom', 'x']]);
});

test('execução é sequencial na ordem de registro', async () => {
  const bus = createEventBus();
  const order = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });

  bus.on('p1', 'x', async () => {
    order.push('first:start');
    await gate;
    order.push('first:end');
  });
  bus.on('p2', 'x', () => { order.push('second'); });

  const pending = bus.emit('x', {});

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ['first:start']);

  release();
  await pending;

  assert.deepEqual(order, ['first:start', 'first:end', 'second']);
});

test('timeout do listener não bloqueia os demais e é logado', async () => {
  const errors = [];
  const bus = createEventBus({ logger: { error: (...args) => errors.push(args) } });
  const seen = [];

  bus.on('p1', 'x', () => new Promise(() => {}));
  bus.on('p2', 'x', () => { seen.push('ok'); });

  await bus.emit('x', {}, { timeoutMs: 20 });

  assert.deepEqual(seen, ['ok']);
  assert.equal(errors.length, 1);
  assert.match(errors[0][1].message, /Timeout de 20ms/);
});

test('timeoutMs pode variar por plugin', async () => {
  const errors = [];
  const bus = createEventBus({ logger: { error: (...args) => errors.push(args) } });

  bus.on('slow', 'x', () => new Promise(() => {}), { priority: 10 });
  bus.on('fast', 'x', () => {});

  await bus.emit('x', {}, { timeoutMs: (pluginId) => (pluginId === 'slow' ? 10 : 1_000) });

  assert.equal(errors.length, 1);
  assert.match(errors[0][0], /plugin slow/);
});

test('erro no filter não impede os demais listeners', async () => {
  const errors = [];
  const bus = createEventBus({ logger: { error: (...args) => errors.push(args) } });
  const seen = [];

  bus.on('p1', 'x', () => { seen.push('p1'); }, { filter: () => { throw new Error('boom'); } });
  bus.on('p2', 'x', () => { seen.push('p2'); });

  await bus.emit('x', {});

  assert.deepEqual(seen, ['p2']);
  assert.equal(errors.length, 1);
});

test('removePlugin e countFor rastreiam por plugin', async () => {
  const bus = createEventBus();

  bus.on('p1', 'a', () => {});
  bus.on('p1', 'b', () => {});
  bus.on('p2', 'a', () => {});

  assert.equal(bus.countFor('p1'), 2);
  assert.equal(bus.removePlugin('p1'), 2);
  assert.equal(bus.countFor('p1'), 0);
  assert.equal(bus.countFor('p2'), 1);
});

test('on valida que o handler é função', () => {
  const bus = createEventBus();

  assert.throws(() => bus.on('p1', 'x', 'nope'), /função/);
});
