import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findMenuMediaSource,
  formatBytes,
  menuMediaFileName,
  MENU_MEDIA_MAX_BYTES,
} from '../../../src/internal/plugins/menu-media.js';

const IMAGE = Object.freeze({ imageMessage: Object.freeze({ mimetype: 'image/png', caption: 'oi' }) });
const VIDEO = Object.freeze({ videoMessage: Object.freeze({ mimetype: 'video/mp4', caption: 'oi' }) });

test('aceita foto enviada com a legenda do comando', () => {
  const found = findMenuMediaSource(IMAGE);

  assert.equal(found.type, 'image');
  assert.equal(found.mimetype, 'image/png');
  assert.equal(found.source, IMAGE);
});

test('aceita vídeo enviado com a legenda do comando', () => {
  const found = findMenuMediaSource(VIDEO);

  assert.equal(found.type, 'video');
  assert.equal(found.mimetype, 'video/mp4');
});

test('aceita foto citada por uma mensagem de texto', () => {
  const quoted = { imageMessage: { mimetype: 'image/jpeg' } };
  const message = {
    extendedTextMessage: {
      text: '!config set menu_media',
      contextInfo: { quotedMessage: quoted },
    },
  };

  const found = findMenuMediaSource(message);

  assert.equal(found.type, 'image');
  assert.equal(found.mimetype, 'image/jpeg');
  assert.equal(found.source, quoted);
});

test('aceita vídeo citado por uma mensagem de texto', () => {
  const quoted = { videoMessage: { mimetype: 'video/mp4' } };
  const message = {
    extendedTextMessage: {
      text: '!config set menu_media',
      contextInfo: { quotedMessage: quoted },
    },
  };

  const found = findMenuMediaSource(message);

  assert.equal(found.type, 'video');
  assert.equal(found.source, quoted);
});

test('abre envelopes de mensagem efêmera e de visualização única', () => {
  const inner = { imageMessage: { mimetype: 'image/webp' } };
  const wrapped = { viewOnceMessage: { message: inner } };

  const found = findMenuMediaSource(wrapped);

  assert.equal(found.type, 'image');
  assert.equal(found.mimetype, 'image/webp');
  assert.equal(found.source, inner);
});

test('aceita mídia visualizada uma vez quando citada', () => {
  const inner = { videoMessage: { mimetype: 'video/mp4' } };
  const message = {
    extendedTextMessage: {
      text: '!config set menu_media',
      contextInfo: { quotedMessage: { viewOnceMessageV2: { message: inner } } },
    },
  };

  const found = findMenuMediaSource(message);

  assert.equal(found.type, 'video');
  assert.equal(found.source, inner);
});

test('ignora áudio, documento, figurinha e mensagem sem mídia', () => {
  assert.equal(findMenuMediaSource({ audioMessage: { mimetype: 'audio/ogg' } }), null);
  assert.equal(findMenuMediaSource({ documentMessage: { mimetype: 'application/pdf' } }), null);
  assert.equal(findMenuMediaSource({ stickerMessage: { mimetype: 'image/webp' } }), null);
  assert.equal(findMenuMediaSource({ conversation: '!config set menu_media' }), null);
  assert.equal(findMenuMediaSource(null), null);
});

test('usa mimetype padrão quando a mídia não informa', () => {
  assert.equal(findMenuMediaSource({ imageMessage: {} }).mimetype, 'image/jpeg');
  assert.equal(findMenuMediaSource({ videoMessage: {} }).mimetype, 'video/mp4');
});

test('nome do arquivo segue o mimetype', () => {
  assert.equal(menuMediaFileName('image', 'image/png'), 'menu.png');
  assert.equal(menuMediaFileName('video', 'video/mp4'), 'menu.mp4');
  assert.equal(menuMediaFileName('image', 'desconhecido'), 'menu.jpeg');
});

test('formata bytes em PT-BR', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1,0 KB');
  assert.equal(formatBytes(1.5 * 1024 * 1024), '1,5 MB');
});

test('limite de mídia é 16 MB', () => {
  assert.equal(MENU_MEDIA_MAX_BYTES, 16 * 1024 * 1024);
});
