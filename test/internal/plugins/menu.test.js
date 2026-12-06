import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommandRegistry } from '../../../src/internal/plugins/commands.js';
import { createMenuHandler } from '../../../src/internal/plugins/menu.js';

const run = async () => {};

function setup({ entries = [], ownerJids = ['owner@s.whatsapp.net'], prefix = '!', botName = 'Yui', menuMedia = null } = {}) {
  const registry = createCommandRegistry();

  for (const definition of entries) registry.register('p', definition);

  const menu = createMenuHandler({
    getCommands: () => registry.list(),
    getOwnerJids: () => ownerJids,
    getPrefix: () => prefix,
    getBotName: () => botName,
    getMenuMedia: () => menuMedia,
  });
  const replies = [];
  const calls = [];
  const reply = async (text, options) => {
    replies.push(text);
    calls.push({ text, options });
    return text;
  };

  return { menu, replies, reply, calls };
}

const PING = Object.freeze({
  name: 'ping',
  description: 'Responde pong.',
  menu: 'utilidades',
  run,
});
const ECO = Object.freeze({
  name: 'eco',
  description: 'Repete o texto.',
  menu: 'utilidades',
  run,
});
const SECRET = Object.freeze({
  name: 'secret',
  description: 'Oculto.',
  menu: 'dono',
  hidden: true,
  permission: 'owner',
  run,
});

test('menu lista um comando por submenu, sem contagem', async () => {
  const { menu, replies, reply } = setup({ entries: [PING, ECO, SECRET] });

  await menu.run({ senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /╭┈⊰ 🌸 『 \*Yui\* 』/);
  assert.match(replies[0], /┊Olá, @owner!/);
  assert.match(replies[0], /MENU PRINCIPAL/);
  assert.match(replies[0], /┊•\.̇𖥨֗💖⭟!menudono/);
  assert.match(replies[0], /┊•\.̇𖥨֗💖⭟!menuutils/);
  assert.doesNotMatch(replies[0], /comando/);
  assert.doesNotMatch(replies[0], /`/);
});

test('submenus vazios existem mas ficam fora do menu', async () => {
  const { menu, replies, reply } = setup({ entries: [PING] });

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /!menuutils/);
  for (const command of [
    'menudown', 'menuadm', 'menubn', 'menudono', 'menumemb',
    'menuferramentas', 'menufig', 'menualteradores', 'menurpg', 'menuvip', 'menugeral',
  ]) {
    assert.doesNotMatch(replies[0], new RegExp(command));
  }

  await menu.showSubmenu({ key: 'adm', senderJid: 'x@s.whatsapp.net', reply });
  assert.match(replies[1], /ADMINISTRAÇÃO/);
  assert.match(replies[1], /Nenhum comando por aqui ainda/);
  assert.match(replies[1], /🔙 \*Volte ao menu\*/);
  assert.match(replies[1], /!menu/);

  await menu.showSubmenu({ key: 'ferramentas', senderJid: 'x@s.whatsapp.net', reply });
  assert.match(replies[2], /FERRAMENTAS/);
  assert.match(replies[2], /Nenhum comando por aqui ainda/);
});

test('cabeçalho menciona quem chamou em vez de usar o nome', async () => {
  const { menu, replies, reply, calls } = setup({ entries: [PING], botName: 'Verde' });

  await menu.run({ senderJid: 'x@s.whatsapp.net', senderName: 'Ana', reply });

  assert.match(replies[0], /『 \*Verde\* 』/);
  assert.match(replies[0], /Olá, @x!/);
  assert.deepEqual(calls[0].options.mentions, ['x@s.whatsapp.net']);
});

test('submenu lista só os comandos, sem descrição', async () => {
  const { menu, replies, reply } = setup({ entries: [PING, ECO] });

  await menu.showSubmenu({ key: 'utilidades', senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /UTILIDADES/);
  assert.match(replies[0], /!ping/);
  assert.match(replies[0], /!eco/);
  assert.doesNotMatch(replies[0], /Responde pong/);
  assert.doesNotMatch(replies[0], /Repete o texto/);
  assert.match(replies[0], /📖 \*Tutorial\*/);
  assert.match(replies[0], /!help <comando>/);
});

test('submenu aceita nome completo, atalho e prefixos', async () => {
  const { menu, replies, reply } = setup({ entries: [PING] });

  for (const key of ['utilidades', 'utils', 'util', 'uti']) {
    await menu.showSubmenu({ key, senderJid: 'x@s.whatsapp.net', reply });
  }

  assert.equal(replies.length, 4);
  assert.ok(replies.every((text) => /UTILIDADES/.test(text)));
});

test('submenu inexistente sugere o menu principal', async () => {
  const { menu, replies, reply } = setup({ entries: [PING] });

  await menu.showSubmenu({ key: 'nope', senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Não tem nada em \*nope\*/);
  assert.match(replies[0], /MENU PRINCIPAL/);
});

test('chave maiúscula resolve igual', async () => {
  const { menu, replies, reply } = setup({ entries: [PING] });

  await menu.showSubmenu({ key: 'Utilidades', senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /UTILIDADES/);
});

test('oculto some para não-dono e leva o submenu junto', async () => {
  const { menu, replies, reply } = setup({ entries: [PING, SECRET] });

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply });
  assert.doesNotMatch(replies[0], /menudono/);

  await menu.showSubmenu({ key: 'dono', senderJid: 'x@s.whatsapp.net', reply });
  assert.match(replies[1], /Não tem nada em \*dono\*/);
});

test('dono vê submenu de comando oculto', async () => {
  const { menu, replies, reply } = setup({ entries: [SECRET] });

  await menu.run({ senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[0], /!menudono/);

  await menu.showSubmenu({ key: 'dono', senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[1], /!secret/);
});

test('submenu lista comando de dono sem cadeado nem descrição', async () => {
  const { menu, replies, reply } = setup({
    entries: [{ name: 'ban', description: 'Bane.', menu: 'grupo', permission: 'owner', run }],
  });

  await menu.showSubmenu({ key: 'grupo', senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /!ban/);
  assert.doesNotMatch(replies[0], /Bane/);
  assert.doesNotMatch(replies[0], /🔒/);
});

test('comando menu não se lista dentro do submenu', async () => {
  const menu = createMenuHandler({
    getCommands: () => [
      { name: 'menu', description: 'Abre o menu.', menu: 'utilidades' },
      { name: 'help', description: 'Ajuda.', menu: 'utilidades' },
    ],
  });
  const replies = [];
  const reply = async (text) => {
    replies.push(text);
    return text;
  };

  await menu.showSubmenu({ key: 'utilidades', senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /!help/);
  assert.doesNotMatch(replies[0], /!menu/);
});

test('usa prefixo atual', async () => {
  const { menu, replies, reply } = setup({ entries: [PING], prefix: '?' });

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /\?menuutils/);
});
test('menu envia a foto salva com o texto na legenda', async () => {
  const media = Object.freeze({
    type: 'image',
    data: new Uint8Array([1, 2, 3]),
    mimetype: 'image/png',
    size: 3,
  });
  const { menu, replies, reply } = setup({ entries: [PING], menuMedia: media });
  const sent = [];
  const sendMedia = async (content) => {
    sent.push(content);
  };

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply, sendMedia });

  assert.equal(replies.length, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'image');
  assert.deepEqual(sent[0].media, media.data);
  assert.equal(sent[0].mimetype, 'image/png');
  assert.match(sent[0].caption, /MENU PRINCIPAL/);
  assert.match(sent[0].caption, /!menuutils/);
  assert.equal(sent[0].gifPlayback, undefined);
});

test('menu envia vídeo como GIF', async () => {
  const media = Object.freeze({
    type: 'video',
    data: new Uint8Array([9, 9]),
    mimetype: 'video/mp4',
    size: 2,
  });
  const { menu, reply } = setup({ entries: [PING], menuMedia: media });
  const sent = [];
  const sendMedia = async (content) => {
    sent.push(content);
  };

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply, sendMedia });

  assert.equal(sent[0].type, 'video');
  assert.equal(sent[0].gifPlayback, true);
  assert.match(sent[0].caption, /MENU PRINCIPAL/);
});

test('menu cai no texto quando o envio da mídia falha', async () => {
  const media = Object.freeze({
    type: 'image',
    data: new Uint8Array([1]),
    mimetype: 'image/jpeg',
    size: 1,
  });
  const { menu, replies, reply } = setup({ entries: [PING], menuMedia: media });
  const sendMedia = async () => {
    throw new Error('boom');
  };

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply, sendMedia });

  assert.equal(replies.length, 1);
  assert.match(replies[0], /MENU PRINCIPAL/);
  assert.match(replies[0], /!menuutils/);
});

test('menu sem mídia continua mandando texto', async () => {
  const { menu, replies, reply } = setup({ entries: [PING] });
  const sent = [];
  const sendMedia = async (content) => {
    sent.push(content);
  };

  await menu.run({ senderJid: 'x@s.whatsapp.net', reply, sendMedia });

  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /MENU PRINCIPAL/);
});

const sectioned = (name, section) => ({
  name,
  description: name,
  menu: 'adm',
  ...(section ? { section } : {}),
  run,
});

test('submenu agrupa comandos em seções na ordem de registro', async () => {
  const { menu, replies, reply } = setup({
    entries: [
      sectioned('promover', '👥 Membros'),
      sectioned('ban', '👥 Membros'),
      sectioned('gp', '⚙️ Grupo'),
      sectioned('avulso'),
    ],
  });

  await menu.showSubmenu({ key: 'adm', senderJid: 'x@s.whatsapp.net', reply });

  const text = replies[0];

  assert.match(text, /❁ \*👥 MEMBROS\*/);
  assert.match(text, /❁ \*⚙️ GRUPO\*/);
  assert.ok(text.indexOf('!avulso') < text.indexOf('👥 MEMBROS'));
  assert.ok(text.indexOf('👥 MEMBROS') < text.indexOf('⚙️ GRUPO'));
  assert.ok(text.indexOf('!ban') < text.indexOf('!promover'));
  assert.ok(text.indexOf('⚙️ GRUPO') < text.indexOf('!gp'));
  assert.match(text, /📖 \*Tutorial\*/);
});

test('submenu com uma seção só continua plano, sem cabeçalho', async () => {
  const { menu, replies, reply } = setup({
    entries: [
      sectioned('antilink', '🔗 Antilink'),
      sectioned('antilinkgp', '🔗 Antilink'),
      sectioned('antilinkch', '🔗 Antilink'),
    ],
  });

  await menu.showSubmenu({ key: 'adm', senderJid: 'x@s.whatsapp.net', reply });

  assert.doesNotMatch(replies[0], /🔗 \*ANTILINK\*/i);
  assert.match(replies[0], /!antilink/);
  assert.match(replies[0], /!antilinkgp/);
  assert.match(replies[0], /!antilinkch/);
});
