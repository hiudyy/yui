import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSettingsAdmin } from '../../../src/internal/plugins/admin.js';
import { createSettingsStore } from '../../../src/internal/plugins/settings.js';

function createFakeDb(initial = {}) {
  const rows = new Map(Object.entries(initial));
  let menuMedia = null;

  const meta = () => {
    if (!menuMedia) return null;

    const { data, ...rest } = menuMedia;

    return Object.freeze(rest);
  };

  return {
    rows,
    getAllSettings: () => Object.fromEntries(rows),
    setSetting: (key, value) => rows.set(key, value),
    deleteSetting: (key) => rows.delete(key),
    getMenuMedia: () => (menuMedia
      ? Object.freeze({ ...menuMedia, data: new Uint8Array(menuMedia.data) })
      : null),
    getMenuMediaMeta: meta,
    setMenuMedia: (input) => {
      menuMedia = { ...input, updatedAt: 999 };
      return meta();
    },
    deleteMenuMedia: () => {
      const had = Boolean(menuMedia);
      menuMedia = null;
      return had;
    },
  };
}

function setup({ rows = {}, downloadMedia = null, ...storeOptions } = {}) {
  const db = createFakeDb(rows);
  const store = createSettingsStore({ db, ...storeOptions });
  const admin = createSettingsAdmin({ settings: store, downloadMedia });
  const replies = [];

  const reply = async (text) => {
    replies.push(text);
    return { id: 'reply' };
  };

  return { admin, store, db, replies, reply };
}

function sender(overrides = {}) {
  return {
    jid: '5511999999999@s.whatsapp.net',
    altJid: '123@lid',
    displayName: 'Ana',
    ...overrides,
  };
}

const DM = Object.freeze({ jid: '5511999999999@s.whatsapp.net', isGroup: false });
const GROUP = Object.freeze({ jid: 'g@g.us', isGroup: true });

test('claim define o dono no privado usando jid e alt jid', async () => {
  const { admin, store, replies, reply } = setup();

  await admin.run({ tokens: ['claim'], sender: sender(), chat: DM, reply });

  assert.deepEqual(store.get().ownerJids, ['5511999999999@s.whatsapp.net', '123@lid']);
  assert.equal(store.get().ownerName, 'Ana');
  assert.match(replies[0], /Dono definido/);
});

test('claim é recusado em grupo', async () => {
  const { admin, store, replies, reply } = setup();

  await admin.run({ tokens: ['claim'], sender: sender(), chat: GROUP, reply });

  assert.deepEqual(store.get().ownerJids, []);
  assert.match(replies[0], /no privado/);
});

test('claim não sobrescreve dono existente', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '999@lid' } });

  await admin.run({ tokens: ['claim'], sender: sender(), chat: DM, reply });
  assert.match(replies[0], /já foi definido/);
});

test('dono atual recebe "você já é o dono"', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['claim'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /já é o dono/);
});

test('sem dono, list orienta o claim', async () => {
  const { admin, replies, reply } = setup();

  await admin.run({ tokens: [], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Nenhum dono configurado/);
  assert.match(replies[0], /!config claim/);
});

test('não-dono é recusado quando existe dono', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '999@lid' } });

  await admin.run({ tokens: [], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Apenas o dono/);
});

test('dono lista a configuração atual', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid', bot_name: 'Yui' } });

  await admin.run({ tokens: ['list'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /\*Prefixo:\* `!`/);
  assert.match(replies[0], /\*Comando desconhecido:\* ignorar/);
  assert.match(replies[0], /\*Dono:\* `123@lid`/);
  assert.match(replies[0], /\*Nome do bot:\* Yui/);
});

test('set troca o prefixo e responde com a nova configuração', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'prefix', '?'], sender: sender(), chat: DM, reply });

  assert.equal(store.get().commandPrefix, '?');
  assert.match(replies[0], /\*Prefixo:\* `\?`/);
  assert.match(replies[0], /Altere com \*\?config set/);
});

test('set valida o valor e o uso', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'unknown_command', 'gritar'], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['set', 'prefix'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /ignore ou reply/);
  assert.match(replies[1], /Uso: \*!config set/);
});

test('set owner com valor redireciona para o transfer', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'owner', '5511888888888'], sender: sender(), chat: DM, reply });

  assert.deepEqual(store.get().ownerJids, ['123@lid']);
  assert.match(replies[0], /config transfer\*/);
  assert.match(replies[0], /dois códigos/);
});

test('unset volta ao default', async () => {
  const { admin, store, reply } = setup({ rows: { owner_jids: '123@lid', bot_name: 'Outro' } });

  await admin.run({ tokens: ['unset', 'bot_name'], sender: sender(), chat: DM, reply });

  assert.equal(store.get().botName, 'Yui');
});

test('subcomando desconhecido mostra ajuda', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['wat'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /desconhecido/);
  assert.match(replies[0], /config set/);
});

test('help mostra a lista de opções', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['help'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Configuração do bot/);
  assert.match(replies[0], /config help <chave ou comando>/);
});

test('help com chave mostra tutorial completo', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['help', 'prefix'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /⚙️ \*Prefixo\*/);
  assert.match(replies[0], /Toda mensagem que começa com ele/);
  assert.match(replies[0], /• \*Valor atual:\* `!` \(padrão\)/);
  assert.match(replies[0], /• \*Regra:\* sem espaços/);
  assert.match(replies[0], /• \*Para mudar:\* `!config set prefix <valor>`/);
  assert.match(replies[0], /Exemplo: `!config set prefix \?`/);
});

test('help de owner avisa sobre a troca', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['help', 'owner'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /É quem manda no bot/);
  assert.match(replies[0], /⚠️ Atenção: depois de trocar/);
});

test('help com subcomando mostra o passo a passo', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['help', 'transfer'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Passar a posse/);
  assert.match(replies[0], /Como usar: `!config transfer \[nome ou número\]`/);
  assert.match(replies[0], /5511999999999/);
  assert.match(replies[0], /24 horas/);
});

test('help desconhecido orienta', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['help', 'wat'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Não conheço \*wat\*/);
  assert.match(replies[0], /Configuração do bot/);
});

test('set sem valor aponta para o help da chave', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'prefix'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Uso: \*!config set prefix/);
  assert.match(replies[0], /Para saber mais: \*!config help prefix\*/);
});

test('get mostra um valor isolado', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid', bot_name: 'Outro' } });

  await admin.run({ tokens: ['get', 'bot_name'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /\*Nome do bot:\* Outro/);
  assert.doesNotMatch(replies[0], /Prefixo/);
});

test('get exige chave válida', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['get', 'nope'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Uso: \*!config get/);
});

test('set sem valor mostra ajuda da chave', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'prefix'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /Uso: \*!config set prefix/);
  assert.match(replies[0], /Símbolo que inicia/);
});

test('reset sem chave limpa tudo menos o dono', async () => {
  const { admin, store, replies, reply } = setup({
    rows: { owner_jids: '123@lid', bot_name: 'Outro', command_prefix: '?' },
  });

  await admin.run({ tokens: ['reset'], sender: sender(), chat: DM, reply });

  assert.equal(store.get().botName, 'Yui');
  assert.equal(store.get().commandPrefix, '!');
  assert.deepEqual(store.get().ownerJids, ['123@lid']);
  assert.match(replies[0], /\*Prefixo:\* `!` \(padrão\)/);
});

test('whoami mostra JID e alt JID', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['whoami'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /5511999999999@s.whatsapp.net/);
  assert.match(replies[0], /123@lid/);
});

test('set owner sem valor também redireciona para o transfer', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'owner'], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /config transfer\*/);
  assert.match(replies[0], /dois códigos/);
});

test('transfer cria convite com código', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer', '5511888888888'], sender: sender(), chat: DM, reply });

  const pending = store.getTransferPending();

  assert.match(pending.code, /^\d{6}$/);
  assert.equal(pending.label, '5511888888888@s.whatsapp.net');
  assert.deepEqual(store.get().ownerJids, ['123@lid']);
  assert.match(replies[0], /Convite criado/);
  assert.match(replies[0], new RegExp(`config claim ${pending.code}`));
  assert.match(replies[0], /24 horas/);
});

test('transfer aceita apelido livre e normaliza número', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer'], sender: sender(), chat: DM, reply });
  assert.equal(store.getTransferPending().label, null);
  assert.match(replies[0], /Convite criado/);

  await admin.run({ tokens: ['transfer', 'Beto'], sender: sender(), chat: DM, reply });
  assert.equal(store.getTransferPending().label, 'Beto');
});

test('transfer sem argumento mostra o convite existente', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer', '5511888888888'], sender: sender(), chat: DM, reply });

  const { code } = store.getTransferPending();

  await admin.run({ tokens: ['transfer'], sender: sender(), chat: DM, reply });

  assert.match(replies[1], /convite pendente/);
  assert.match(replies[1], new RegExp(code));
  assert.match(replies[1], /config transfer cancel/);
});

test('transfer cancel limpa o convite', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer', 'Beto'], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['transfer', 'cancel'], sender: sender(), chat: DM, reply });

  assert.equal(store.getTransferPending(), null);
  assert.match(replies[1], /Convite cancelado/);

  await admin.run({ tokens: ['transfer', 'cancel'], sender: sender(), chat: DM, reply });

  assert.match(replies[2], /nenhum convite pendente/i);
});

test('claim com o código transfere com os endereços de quem confirmou', async () => {
  const other = { jid: '5511888888888@s.whatsapp.net', altJid: '888@lid', displayName: 'Beto' };
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid', owner_name: 'Ana' } });

  await admin.run({ tokens: ['transfer', 'Beto'], sender: sender(), chat: DM, reply });

  const { code } = store.getTransferPending();

  await admin.run({ tokens: ['claim', code], sender: other, chat: DM, reply });

  assert.deepEqual(store.get().ownerJids, ['5511888888888@s.whatsapp.net', '888@lid']);
  assert.equal(store.get().ownerName, 'Beto');
  assert.equal(store.getTransferPending(), null);
  assert.match(replies[1], /Posse transferida/);
});

test('claim com código errado é recusado', async () => {
  const other = { jid: '5511888888888@s.whatsapp.net', displayName: 'Beto' };
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer'], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['claim', '000000'], sender: other, chat: DM, reply });

  assert.deepEqual(store.get().ownerJids, ['123@lid']);
  assert.notEqual(store.getTransferPending(), null);
  assert.match(replies[1], /Código inválido/);
});

test('claim sem código com convite pendente pede o código', async () => {
  const other = { jid: '5511888888888@s.whatsapp.net', displayName: 'Beto' };
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer'], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['claim'], sender: other, chat: DM, reply });

  assert.match(replies[1], /convite pendente/);
  assert.match(replies[1], /config claim <código>/);
});

test('dono atual vê o convite ao tentar claim', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer'], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['claim'], sender: sender(), chat: DM, reply });

  assert.match(replies[1], /já é o dono/);
  assert.match(replies[1], /transfer cancel/);
});

test('lista mostra o convite pendente', async () => {
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['transfer'], sender: sender(), chat: DM, reply });

  const { code } = store.getTransferPending();

  await admin.run({ tokens: [], sender: sender(), chat: DM, reply });

  assert.match(replies[1], /Convite pendente:/);
  assert.match(replies[1], new RegExp(code));
  assert.match(replies[1], /transfer cancel/);
});

test('lista marca valores padrão', async () => {
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: [], sender: sender(), chat: DM, reply });

  assert.match(replies[0], /\(padrão\)/);
  assert.match(replies[0], /Aviso de cooldown/);
});

test('cooldown_notice aceita ignore ou reply', async () => {
  const { admin, store, reply } = setup({ rows: { owner_jids: '123@lid' } });

  await admin.run({ tokens: ['set', 'cooldown_notice', 'reply'], sender: sender(), chat: DM, reply });

  assert.equal(store.get().cooldownNotice, 'reply');
});

test('set menu_media salva foto enviada com a legenda', async () => {
  const calls = [];
  const downloadMedia = async (source, options) => {
    calls.push({ source, options });
    return new Uint8Array([1, 2, 3, 4]);
  };
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' }, downloadMedia });
  const message = { imageMessage: { mimetype: 'image/png', caption: '!config set menu_media' } };

  await admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply, message });

  assert.equal(store.getMenuMediaMeta().type, 'image');
  assert.deepEqual(store.getMenuMedia().data, new Uint8Array([1, 2, 3, 4]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, message);
  assert.equal(calls[0].options.maxBytes, 16 * 1024 * 1024 + 1);
  assert.match(replies[0], /Mídia do menu salva/);
  assert.match(replies[0], /foto/);
  assert.match(replies[0], /4 B/);
});

test('set menu_media salva vídeo citado e avisa que vira GIF', async () => {
  const calls = [];
  const downloadMedia = async (source) => {
    calls.push(source);
    return new Uint8Array([9, 9]);
  };
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' }, downloadMedia });
  const quoted = { videoMessage: { mimetype: 'video/mp4' } };
  const message = {
    extendedTextMessage: {
      text: '!config set menu_media',
      contextInfo: { quotedMessage: quoted },
    },
  };

  await admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply, message });

  assert.equal(store.getMenuMediaMeta().type, 'video');
  assert.equal(calls[0], quoted);
  assert.match(replies[0], /vídeo/);
  assert.match(replies[0], /GIF/);
});

test('set menu_media sem mídia mostra o tutorial e não baixa nada', async () => {
  let downloads = 0;
  const downloadMedia = async () => {
    downloads += 1;
    return new Uint8Array([1]);
  };
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' }, downloadMedia });

  await admin.run({
    tokens: ['set', 'menu_media'],
    sender: sender(),
    chat: DM,
    reply,
    message: { conversation: '!config set menu_media' },
  });

  assert.equal(downloads, 0);
  assert.match(replies[0], /Mídia do menu/);
  assert.match(replies[0], /Envie uma \*foto\* ou um \*vídeo\*/);
  assert.match(replies[0], /config unset menu_media/);
});

test('set menu_media trata falha de download e mídia grande', async () => {
  const failing = setup({
    rows: { owner_jids: '123@lid' },
    downloadMedia: async () => {
      throw new Error('boom');
    },
  });
  const message = { imageMessage: { mimetype: 'image/jpeg' } };

  await failing.admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply: failing.reply, message });

  assert.match(failing.replies[0], /Não consegui baixar/);
  assert.equal(failing.store.getMenuMedia(), null);

  const big = setup({
    rows: { owner_jids: '123@lid' },
    downloadMedia: async () => new Uint8Array(16 * 1024 * 1024 + 1),
  });

  await big.admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply: big.reply, message });

  assert.match(big.replies[0], /limite/);
  assert.equal(big.store.getMenuMedia(), null);
});

test('unset e set menu_media remove removem a mídia', async () => {
  const downloadMedia = async () => new Uint8Array([1, 2]);
  const { admin, store, replies, reply } = setup({ rows: { owner_jids: '123@lid' }, downloadMedia });
  const message = { imageMessage: { mimetype: 'image/png' } };

  await admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply, message });
  await admin.run({ tokens: ['unset', 'menu_media'], sender: sender(), chat: DM, reply });

  assert.equal(store.getMenuMedia(), null);
  assert.match(replies[1], /Mídia do menu removida/);

  await admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply, message });
  await admin.run({ tokens: ['set', 'menu_media', 'remove'], sender: sender(), chat: DM, reply });

  assert.equal(store.getMenuMedia(), null);
});

test('list, get e help mostram a mídia salva', async () => {
  const downloadMedia = async () => new Uint8Array([1, 2, 3]);
  const { admin, replies, reply } = setup({ rows: { owner_jids: '123@lid' }, downloadMedia });
  const message = { imageMessage: { mimetype: 'image/png' } };

  await admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply, message });
  await admin.run({ tokens: [], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['get', 'menu_media'], sender: sender(), chat: DM, reply });
  await admin.run({ tokens: ['help', 'menu_media'], sender: sender(), chat: DM, reply });

  assert.match(replies[1], /Mídia do menu:\* foto \(3 B\)/);
  assert.match(replies[2], /Mídia do menu:\* foto \(3 B\)/);
  assert.match(replies[3], /Mídia do menu/);
  assert.match(replies[3], /Valor atual:\* foto \(3 B\)/);
  assert.match(replies[3], /config unset menu_media/);
});

test('reset também apaga a mídia do menu', async () => {
  const downloadMedia = async () => new Uint8Array([1]);
  const { admin, store, reply } = setup({ rows: { owner_jids: '123@lid' }, downloadMedia });
  const message = { imageMessage: { mimetype: 'image/png' } };

  await admin.run({ tokens: ['set', 'menu_media'], sender: sender(), chat: DM, reply, message });
  await admin.run({ tokens: ['reset'], sender: sender(), chat: DM, reply });

  assert.equal(store.getMenuMedia(), null);
});