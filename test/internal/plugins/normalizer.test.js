import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEBUG_EVENT_NAMES,
  RAW_EVENT_NAMES,
  detectMessageKind,
  extractGroupJid,
  normalizeEvent,
} from '../../../src/internal/plugins/normalizer.js';

function incoming(overrides = {}) {
  return {
    key: {
      id: 'm1',
      remoteJid: '5511@s.whatsapp.net',
      fromMe: false,
      isGroup: false,
      ...overrides.key,
    },
    message: overrides.message ?? { conversation: 'oi' },
    pushName: 'Ana',
    timestampSeconds: 123,
  };
}

test('RAW_EVENT_NAMES cobre eventos centrais e separa debug', () => {
  for (const name of ['message', 'group', 'receipt', 'connection', 'offline_resume', 'history_sync_chunk']) {
    assert.ok(RAW_EVENT_NAMES.includes(name), `faltou ${name}`);
  }

  assert.equal(RAW_EVENT_NAMES.some((name) => name.startsWith('debug_')), false);
  assert.ok(DEBUG_EVENT_NAMES.includes('debug_client_error'));
});

test('message vira message.received com texto, tipo e remetente', () => {
  const event = normalizeEvent('message', incoming());

  assert.equal(event.type, 'message.received');
  assert.equal(event.data.text, 'oi');
  assert.equal(event.data.kind, 'text');
  assert.deepEqual(event.data.chat, { jid: '5511@s.whatsapp.net', isGroup: false });
  assert.equal(event.data.sender.jid, '5511@s.whatsapp.net');
  assert.equal(event.data.isGroup, false);
  assert.equal(event.data.fromMe, false);
  assert.equal(event.data.raw.message.conversation, 'oi');
});

test('message de grupo usa o participant como remetente', () => {
  const event = normalizeEvent(
    'message',
    incoming({ key: { remoteJid: '123@g.us', isGroup: true, participant: '5511@s.whatsapp.net' } }),
  );

  assert.equal(event.data.isGroup, true);
  assert.equal(event.data.sender.jid, '5511@s.whatsapp.net');
  assert.equal(event.data.chat.jid, '123@g.us');
});

test('kind e texto lidam com imagem, ephemeral e desconhecido', () => {
  const image = normalizeEvent('message', incoming({ message: { imageMessage: { caption: 'foto' } } }));
  assert.equal(image.data.kind, 'image');
  assert.equal(image.data.text, 'foto');

  const ephemeral = normalizeEvent('message', incoming({
    message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'sumido' } } } },
  }));
  assert.equal(ephemeral.data.kind, 'text');
  assert.equal(ephemeral.data.text, 'sumido');

  const unknown = normalizeEvent('message', incoming({ message: { stickerMessage: { mimetype: 'x' } } }));
  assert.equal(unknown.data.kind, 'sticker');

  assert.equal(detectMessageKind(undefined), 'unknown');
});

test('message_send vira message.sent', () => {
  const event = normalizeEvent('message_send', { to: 'g@g.us', id: 'x', message: { conversation: 'a' } });

  assert.equal(event.type, 'message.sent');
  assert.equal(event.data.to, 'g@g.us');
});

test('receipt vira message.receipt com messageIds', () => {
  const event = normalizeEvent('receipt', { chatJid: 'c@s.whatsapp.net', messageIds: ['a', 'b'], status: 'read' });

  assert.equal(event.type, 'message.receipt');
  assert.deepEqual(event.data.messageIds, ['a', 'b']);
  assert.equal(event.data.status, 'read');

  const fallback = normalizeEvent('receipt', { chatJid: 'c', stanzaId: 'z', status: 'delivered' });
  assert.deepEqual(fallback.data.messageIds, ['z']);
});

test('presence, chatstate e call são normalizados', () => {
  const presence = normalizeEvent('presence', { chatJid: 'p@s.whatsapp.net', type: 'available' });
  assert.equal(presence.type, 'presence.update');
  assert.equal(presence.data.from, 'p@s.whatsapp.net');

  const chatstate = normalizeEvent('chatstate', { chatJid: 'p@s.whatsapp.net', state: 'composing' });
  assert.equal(chatstate.type, 'chatstate.update');
  assert.equal(chatstate.data.state, 'composing');

  const call = normalizeEvent('call', { callCreatorJid: 'p@s.whatsapp.net', type: 'offer', isVideo: true });
  assert.equal(call.type, 'call.received');
  assert.equal(call.data.from, 'p@s.whatsapp.net');
  assert.equal(call.data.isVideo, true);
});

test('grupo mapeia ações de participantes, criação, remoção e atualização', () => {
  const base = {
    groupJid: 'g@g.us',
    authorJid: 'a@s.whatsapp.net',
    participants: [{ jid: 'p@s.whatsapp.net', role: 'admin', lidJid: '1@lid' }],
  };

  for (const action of ['add', 'remove', 'promote', 'demote', 'invite']) {
    const event = normalizeEvent('group', { ...base, action });
    assert.equal(event.type, `group.participants.${action}`);
    assert.equal(event.data.groupJid, 'g@g.us');
    assert.equal(event.data.participants[0].jid, 'p@s.whatsapp.net');
    assert.equal(event.data.participants[0].role, 'admin');
  }

  assert.equal(normalizeEvent('group', { ...base, action: 'create' }).type, 'group.created');
  assert.equal(normalizeEvent('group', { ...base, action: 'delete' }).type, 'group.deleted');

  const updated = normalizeEvent('group', { groupJid: 'g@g.us', action: 'subject', subject: 'Novo' });
  assert.equal(updated.type, 'group.updated');
  assert.equal(updated.data.subject, 'Novo');

  const other = normalizeEvent('group', { groupJid: 'g@g.us', action: 'restrict' });
  assert.equal(other.type, 'group.updated');
});

test('connection vira open/close', () => {
  const open = normalizeEvent('connection', { status: 'open', reason: 'connect', isNewLogin: true });
  assert.equal(open.type, 'connection.open');
  assert.equal(open.data.code, null);

  const close = normalizeEvent('connection', { status: 'close', reason: 'network', code: 1006, isLogout: false });
  assert.equal(close.type, 'connection.close');
  assert.equal(close.data.code, 1006);

  assert.equal(normalizeEvent('connection', { status: 'connecting' }), null);
});

test('history_sync_chunk e offline_resume são normalizados', () => {
  const history = normalizeEvent('history_sync_chunk', { progress: 50, messagesCount: 10 });
  assert.equal(history.type, 'history.sync');
  assert.equal(history.data.progress, 50);

  const offline = normalizeEvent('offline_resume', { status: 'resuming', remainingStanzas: 3 });
  assert.equal(offline.type, 'offline.resume');
  assert.equal(offline.data.remainingStanzas, 3);
});

test('eventos sem normalização retornam null', () => {
  for (const name of ['business', 'picture', 'mex_notification', 'debug_client_error']) {
    assert.equal(normalizeEvent(name, {}), null, name);
  }
});

test('extractGroupJid reconhece JIDs de grupo', () => {
  assert.equal(extractGroupJid({ groupJid: 'g@g.us' }), 'g@g.us');
  assert.equal(extractGroupJid({ chat: { jid: 'g@g.us', isGroup: true } }), 'g@g.us');
  assert.equal(extractGroupJid({ from: 'u@s.whatsapp.net' }), null);
  assert.equal(extractGroupJid(null), null);
});