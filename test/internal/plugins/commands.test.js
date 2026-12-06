import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CommandRegistrationError,
  createCommandRegistry,
  RESERVED_COMMAND_NAMES,
} from '../../../src/internal/plugins/commands.js';

const run = async () => {};

test('registra e resolve por nome e alias', () => {
  const registry = createCommandRegistry();
  const entry = registry.register('welcome', { name: 'welcome', aliases: ['bv'], run });

  assert.equal(registry.resolve('welcome'), entry);
  assert.equal(registry.resolve('bv'), entry);
  assert.equal(registry.resolve('nope'), null);
  assert.equal(registry.has('bv'), true);
  assert.equal(entry.pluginId, 'welcome');
  assert.deepEqual(entry.aliases, ['bv']);
});

test('aplica defaults de scope, permission, cooldown e hidden', () => {
  const entry = createCommandRegistry().register('p', { name: 'ping', run });

  assert.equal(entry.scope, 'both');
  assert.equal(entry.permission, 'everyone');
  assert.equal(entry.cooldownMs, 0);
  assert.equal(entry.hidden, false);
  assert.equal(entry.menu, 'geral');
  assert.equal(entry.section, null);
  assert.equal(entry.tutorial, '');
  assert.equal(entry.args, null);
});

test('aceita menu customizado e normaliza', () => {
  const entry = createCommandRegistry().register('p', {
    name: 'ping',
    menu: '  Utilidades  ',
    tutorial: 'Envie !ping.',
    run,
  });

  assert.equal(entry.menu, 'utilidades');
  assert.equal(entry.tutorial, 'Envie !ping.');
});

test('rejeita menu vazio, longo ou com símbolos', () => {
  const registry = createCommandRegistry();

  for (const menu of ['', '   ', 'a'.repeat(25), 'olá!']) {
    assert.throws(() => registry.register('p', { name: 'ping', menu, run }), /menu/);
  }
});

test('aceita e normaliza seção do submenu', () => {
  const entry = createCommandRegistry().register('p', {
    name: 'ban',
    menu: 'adm',
    section: '  👥 Membros  ',
    run,
  });

  assert.equal(entry.section, '👥 Membros');
});

test('rejeita seção inválida', () => {
  const registry = createCommandRegistry();

  for (const section of ['', '   ', 'a'.repeat(33), 'a\nb', 1]) {
    assert.throws(() => registry.register('p', { name: 'ping', section, run }), /section/);
  }
});

test('rejeita tutorial que não é string', () => {
  const registry = createCommandRegistry();

  assert.throws(() => registry.register('p', { name: 'ping', tutorial: 1, run }), /tutorial/);
});

test('rejeita nome duplicado, inclusive alias cruzado', () => {
  const registry = createCommandRegistry();
  registry.register('a', { name: 'welcome', aliases: ['bv'], run });

  assert.throws(() => registry.register('b', { name: 'welcome', run }), CommandRegistrationError);
  assert.throws(() => registry.register('b', { name: 'bv', run }), /já está registrado/);
  assert.throws(() => registry.register('b', { name: 'other', aliases: ['welcome'], run }), /já está registrado/);
});

test('rejeita nomes reservados para comando e alias', () => {
  const registry = createCommandRegistry();

  for (const reserved of RESERVED_COMMAND_NAMES) {
    assert.throws(() => registry.register('p', { name: reserved, run }), /reservado/);
    assert.throws(() => registry.register('p', { name: 'x', aliases: [reserved], run }), /reservado/);
  }
});

test('rejeita aliases que repetem o nome ou duplicam', () => {
  const registry = createCommandRegistry();
  const entry = registry.register('p', { name: 'ping', aliases: ['p', 'p'], run });

  assert.deepEqual(entry.aliases, ['p']);
  assert.throws(() => registry.register('q', { name: 'x', aliases: ['x'], run }), /repetir o nome/);
});

test('rejeita definições inválidas', () => {
  const registry = createCommandRegistry();

  assert.throws(() => registry.register('p', { name: 'Ping', run }), /name/);
  assert.throws(() => registry.register('p', { name: 'ping' }), /run/);
  assert.throws(() => registry.register('p', { run }), /name/);
  assert.throws(() => registry.register('p', { name: 'ping', scope: 'x', run }), /scope/);
  assert.throws(() => registry.register('p', { name: 'ping', permission: 'x', run }), /permission/);
  assert.throws(() => registry.register('p', { name: 'ping', cooldownMs: -1, run }), /cooldownMs/);
  assert.throws(() => registry.register('p', { name: 'ping', aliases: 'x', run }), /aliases/);
});

test('normaliza argumentos e valida tipos', () => {
  const registry = createCommandRegistry();
  const entry = registry.register('p', {
    name: 'welcome',
    args: [
      { name: 'action', choices: ['on', 'off'] },
      { name: 'text', rest: true },
    ],
    run,
  });

  assert.equal(entry.args[0].type, 'string');
  assert.deepEqual(entry.args[0].choices, ['on', 'off']);
  assert.equal(entry.args[1].rest, true);

  assert.throws(
    () => registry.register('q', { name: 'q', args: [{ name: 'n', type: 'date' }], run }),
    /tipo inválido/,
  );
  assert.throws(
    () => registry.register('q', { name: 'q', args: [{ name: 'n', choices: 'x' }], run }),
    /choices/,
  );
});

test('countFor e removePlugin limpam por plugin', () => {
  const registry = createCommandRegistry();
  registry.register('a', { name: 'a1', run });
  registry.register('a', { name: 'a2', aliases: ['a2x'], run });
  registry.register('b', { name: 'b1', run });

  assert.equal(registry.countFor('a'), 2);
  assert.equal(registry.removePlugin('a'), 2);
  assert.equal(registry.countFor('a'), 0);
  assert.equal(registry.resolve('a2x'), null);
  assert.equal(registry.list().length, 1);

  registry.clear();
  assert.equal(registry.list().length, 0);
});