import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractText, isIncomingMessage } from '../../../src/internal/whatsapp/message-text.js';

function event(overrides = {}) {
  return {
    key: {
      id: 'message-id',
      remoteJid: '5511999999999@s.whatsapp.net',
      fromMe: false,
      ...overrides,
    },
  };
}

test('extractText lê os formatos de texto e legenda suportados', () => {
  assert.equal(extractText({ conversation: 'texto' }), 'texto');
  assert.equal(extractText({ extendedTextMessage: { text: 'texto estendido' } }), 'texto estendido');
  assert.equal(extractText({ imageMessage: { caption: 'legenda' } }), 'legenda');
  assert.equal(extractText({ videoMessage: { caption: 'vídeo' } }), 'vídeo');
  assert.equal(extractText(undefined), undefined);
});

test('isIncomingMessage aceita mensagem recebida normal', () => {
  assert.equal(isIncomingMessage(event()), true);
  assert.equal(isIncomingMessage(event({ remoteJid: '123@g.us', participant: 'x@s.whatsapp.net' })), true);
});

test('isIncomingMessage rejeita mensagens próprias, status e sem jid', () => {
  assert.equal(isIncomingMessage(event({ fromMe: true })), false);
  assert.equal(isIncomingMessage(event({ remoteJid: 'status@broadcast' })), false);
  assert.equal(isIncomingMessage({ key: {} }), false);
  assert.equal(isIncomingMessage(undefined), false);
});