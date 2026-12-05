import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommandRegistry } from '../../../src/internal/plugins/commands.js';
import { createHelpHandler } from '../../../src/internal/plugins/help.js';

const run = async () => {};

function setup({ entries = [], ownerJids = ['owner@s.whatsapp.net'], prefix = '!' } = {}) {
  const registry = createCommandRegistry();

  for (const definition of entries) registry.register('p', definition);

  const help = createHelpHandler({
    getCommands: () => registry.list(),
    getOwnerJids: () => ownerJids,
    getPrefix: () => prefix,
  });
  const replies = [];
  const reply = async (text) => {
    replies.push(text);
    return text;
  };

  return { help, replies, reply };
}

const PING = Object.freeze({
  name: 'ping',
  description: 'Responde pong.',
  tutorial: 'Envie !ping e receba pong. Útil para testar se o bot está online.',
  menu: 'utilidades',
  run,
});
const SECRET = Object.freeze({
  name: 'secret',
  description: 'Comando oculto.',
  menu: 'utilidades',
  hidden: true,
  permission: 'owner',
  usage: '!secret <palavra>',
  examples: ['!secret oi'],
  run,
});

test('sem alvo mostra apenas o modo de uso, sem listar comandos', async () => {
  const { help, replies, reply } = setup({ entries: [PING] });

  await help.run({ tokens: [], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /!help <comando>/);
  assert.doesNotMatch(replies[0], /!ping/);
});

test('detalhe mostra descrição, tutorial, como usar e exemplos', async () => {
  const { help, replies, reply } = setup({ entries: [SECRET] });

  await help.run({ tokens: ['secret'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Comando oculto/);
  assert.match(replies[0], /╭┈❁ \*!secret\*/);
  assert.match(replies[0], /⚙️ \*Como usar\*/);
  assert.match(replies[0], /!secret <palavra>/);
  assert.match(replies[0], /!secret oi/);
  assert.match(replies[0], /🔒 Só o dono pode usar/);
  assert.doesNotMatch(replies[0], /Escopo/);
  assert.doesNotMatch(replies[0], /Permissão/);
  assert.doesNotMatch(replies[0], /Categoria/);
});

test('detalhe traduz argumentos, aliases e restrição de grupo', async () => {
  const { help, replies, reply } = setup({
    entries: [{
      name: 'eco',
      description: 'Repete.',
      scope: 'group',
      aliases: ['e'],
      args: [
        { name: 'texto', type: 'string', required: true, rest: true },
        { name: 'vezes', type: 'number', default: 1 },
        { name: 'alto', type: 'boolean' },
      ],
      run,
    }],
  });

  await help.run({ tokens: ['eco'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /O que informar/);
  assert.match(replies[0], /texto \(obrigatório, texto, aceita várias palavras\)/);
  assert.match(replies[0], /vezes \(número, padrão: 1\)/);
  assert.match(replies[0], /alto \(sim ou não\)/);
  assert.match(replies[0], /Também atende por/);
  assert.match(replies[0], /!e/);
  assert.match(replies[0], /Funciona só em grupos/);
});

test('sem descrição mostra aviso amigável', async () => {
  const { help, replies, reply } = setup({ entries: [{ name: 'x', run }] });

  await help.run({ tokens: ['x'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Sem descrição cadastrada/);
});

test('tutorial do plugin aparece no detalhe', async () => {
  const { help, replies, reply } = setup({ entries: [PING] });

  await help.run({ tokens: ['ping'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Útil para testar se o bot está online/);
});

test('detalhe resolve por alias', async () => {
  const { help, replies, reply } = setup({
    entries: [{ name: 'ping', aliases: ['p'], description: 'Pong.', tutorial: 'Tuto.', run }],
  });

  await help.run({ tokens: ['p'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Pong/);
  assert.match(replies[0], /Tuto/);
});

test('hidden é indistinguível de inexistente para não-dono', async () => {
  const { help, replies, reply } = setup({ entries: [SECRET] });

  await help.run({ tokens: ['secret'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Não conheço o comando/);
  assert.match(replies[0], /!help <comando>/);
});

test('dono vê o detalhe de comando hidden', async () => {
  const { help, replies, reply } = setup({ entries: [SECRET] });

  await help.run({ tokens: ['secret'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Comando oculto/);
  assert.match(replies[0], /só o dono vê este aviso/);
});

test('alvo desconhecido mostra dica de uso', async () => {
  const { help, replies, reply } = setup({ entries: [PING] });

  await help.run({ tokens: ['nope'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Não conheço o comando \*nope\*/);
  assert.match(replies[0], /!help <comando>/);
  assert.doesNotMatch(replies[0], /!ping/);
});

test('usa o prefixo atual no modo de uso', async () => {
  const { help, replies, reply } = setup({ entries: [], prefix: '?' });

  await help.run({ tokens: [], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /\?help <comando>/);
});

test('detalhe troca {prefix} pelo prefixo atual', async () => {
  const { help, replies, reply } = setup({
    prefix: '?',
    entries: [{
      name: 'eco',
      description: 'Repete.',
      tutorial: 'Envie {prefix}eco e receba de volta.',
      usage: '{prefix}eco <texto>',
      examples: ['{prefix}eco oi'],
      run,
    }],
  });

  await help.run({ tokens: ['eco'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Envie \?eco e receba de volta/);
  assert.match(replies[0], /\?eco <texto>/);
  assert.match(replies[0], /\?eco oi/);
  assert.doesNotMatch(replies[0], /\{prefix\}/);
});
