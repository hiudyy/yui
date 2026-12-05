import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createWhatsAppFacade } from '../../../src/internal/plugins/whatsapp.js';

function createClient(overrides = {}) {
  const client = new EventEmitter();
  client.sends = [];
  client.message = {
    send: async (...args) => {
      client.sends.push(args);
      return { id: 'sent' };
    },
  };
  client.group = {
    queryGroupMetadata: async () => ({
      participants: [
        { id: '5511@s.whatsapp.net', admin: 'admin' },
        { id: '5522@s.whatsapp.net', admin: null },
      ],
    }),
  };
  client.getSelfJid = () => '5511@s.whatsapp.net';
  return Object.assign(client, overrides);
}

test('sendText envia texto com e sem citação', async () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });
  const quote = { key: { id: 'x' } };

  await whatsapp.sendText('g@g.us', 'oi', { quote });
  await whatsapp.sendText('g@g.us', 'olá');

  assert.deepEqual(client.sends, [
    ['g@g.us', 'oi', { quote }],
    ['g@g.us', 'olá', undefined],
  ]);
});

test('sendText valida jid e texto', async () => {
  const whatsapp = createWhatsAppFacade({ client: createClient() });

  await assert.rejects(whatsapp.sendText('', 'x'), /jid/);
  await assert.rejects(whatsapp.sendText('g@g.us', 1), /string/);
});

test('on registra e disposeAll remove o listener', () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });
  let calls = 0;

  whatsapp.on('message', () => { calls += 1; });
  client.emit('message', {});
  whatsapp.disposeAll();
  client.emit('message', {});

  assert.equal(calls, 1);
});

test('once é rastreado para dispose', () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });

  whatsapp.once('x', () => {});
  whatsapp.disposeAll();

  assert.equal(client.listenerCount('x'), 0);
});

test('isGroupAdmin reconhece admin e nega membro comum/desconhecido', async () => {
  const whatsapp = createWhatsAppFacade({ client: createClient() });

  assert.equal(await whatsapp.isGroupAdmin('g@g.us', '5511:4@s.whatsapp.net'), true);
  assert.equal(await whatsapp.isGroupAdmin('g@g.us', '5522@s.whatsapp.net'), false);
  assert.equal(await whatsapp.isGroupAdmin('g@g.us', '5599@s.whatsapp.net'), false);
});

test('isGroupAdmin devolve false sem suporte a metadata', async () => {
  const client = createClient({ group: undefined });
  const whatsapp = createWhatsAppFacade({ client });

  assert.equal(await whatsapp.isGroupAdmin('g@g.us', '5511@s.whatsapp.net'), false);
  assert.equal(await whatsapp.getGroupMetadata('g@g.us'), null);
});

test('getSelfJid e raw expõem o cliente', () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });

  assert.equal(whatsapp.getSelfJid(), '5511@s.whatsapp.net');
  assert.equal(whatsapp.raw, client);
});

test('createWhatsAppFacade exige cliente', () => {
  assert.throws(() => createWhatsAppFacade({}), /client/);
});

test('send valida e repassa conteúdo', async () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });

  await whatsapp.send('g@g.us', 'oi');
  await whatsapp.send('g@g.us', { type: 'text', text: 'olá' });

  assert.deepEqual(client.sends, [
    ['g@g.us', 'oi', undefined],
    ['g@g.us', { type: 'text', text: 'olá' }, undefined],
  ]);

  await assert.rejects(whatsapp.send('', 'x'), /jid/);
  await assert.rejects(whatsapp.send('g@g.us', 1), /content/);
});

test('sendMedia, sendPoll, react e revoke montam o conteúdo', async () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });
  const target = { remoteJid: 'g@g.us', id: 'x', fromMe: false };

  await whatsapp.sendImage('g@g.us', '/tmp/a.jpg', { caption: 'oi' });
  await whatsapp.sendPoll('g@g.us', 'almoço?', ['pizza', 'sushi']);
  await whatsapp.react('g@g.us', target, '👍');
  await whatsapp.revoke('g@g.us', target);

  assert.deepEqual(client.sends, [
    ['g@g.us', { type: 'image', media: '/tmp/a.jpg', caption: 'oi' }, { caption: 'oi' }],
    ['g@g.us', { type: 'poll', name: 'almoço?', options: ['pizza', 'sushi'] }, undefined],
    ['g@g.us', { type: 'reaction', emoji: '👍', target }, undefined],
    ['g@g.us', { type: 'revoke', target }, undefined],
  ]);

  await assert.rejects(whatsapp.sendPoll('g@g.us', 'x', ['só']), /2 e 12/);
  await assert.rejects(whatsapp.react('g@g.us', null, '👍'), /alvo/);
});

test('sendMedia repassa quote como opção para o cliente', async () => {
  const client = createClient();
  const whatsapp = createWhatsAppFacade({ client });
  const quote = { key: { id: 'abc', remoteJid: 'g@g.us', fromMe: false }, message: {} };

  await whatsapp.sendSticker('g@g.us', '/tmp/s.webp', { quote, isAnimated: true });

  assert.deepEqual(client.sends, [
    [
      'g@g.us',
      { type: 'sticker', media: '/tmp/s.webp', quote, isAnimated: true },
      { quote, isAnimated: true },
    ],
  ]);
});

test('markRead, typing, downloadMedia e profile delegam aos coordinators', async () => {
  const calls = {};
  const client = createClient({
    message: {
      send: async () => ({}),
      sendReceipt: async (...args) => { calls.receipt = args; },
      downloadBytes: async (source) => { calls.download = source; return new Uint8Array([1]); },
    },
    presence: { sendChatstate: async (...args) => { calls.chatstate = args; } },
    profile: { getProfilePicture: async (...args) => { calls.picture = args; return { url: 'u' }; } },
  });
  const whatsapp = createWhatsAppFacade({ client });

  await whatsapp.markRead('g@g.us', ['a', 'b']);
  await whatsapp.typing('g@g.us', true);
  await whatsapp.downloadMedia({ key: { id: 'm' } });
  await whatsapp.getProfilePicture('5511@s.whatsapp.net');

  assert.deepEqual(calls.receipt, ['g@g.us', ['a', 'b'], { type: 'read' }]);
  assert.deepEqual(calls.chatstate, ['g@g.us', { state: 'composing' }]);
  assert.deepEqual(calls.download, { key: { id: 'm' } });
  assert.deepEqual(calls.picture, ['5511@s.whatsapp.net', undefined]);
});

test('groups gerencia participantes e convites', async () => {
  const calls = {};
  const client = createClient({
    group: {
      queryGroupMetadata: async () => null,
      createGroup: async (...args) => { calls.create = args; return { id: 'g' }; },
      addParticipants: async (...args) => { calls.add = args; return []; },
      queryInviteCode: async (...args) => { calls.invite = args; return 'CODE'; },
      revokeInvite: async (...args) => { calls.revoke = args; return {}; },
    },
  });
  const whatsapp = createWhatsAppFacade({ client });

  await whatsapp.groups.create('Time', ['5511@s.whatsapp.net']);
  await whatsapp.groups.add('g@g.us', '5511@s.whatsapp.net');
  await whatsapp.groups.inviteCode('g@g.us');
  await whatsapp.groups.revokeInvite('g@g.us');

  assert.deepEqual(calls.create[0], 'Time');
  assert.deepEqual(calls.add, ['g@g.us', ['5511@s.whatsapp.net']]);
  assert.deepEqual(calls.invite, ['g@g.us']);
  assert.deepEqual(calls.revoke, ['g@g.us']);

  assert.throws(() => whatsapp.groups.create('', ['a@s.whatsapp.net']), /subject/);
  assert.throws(() => whatsapp.groups.add('g@g.us', []), /vazia/);
});