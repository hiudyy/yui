import { unwrapMessage } from '../whatsapp/message-text.js';

/** WhatsApp's own media ceiling; base media bigger than this is rejected. */
export const MENU_MEDIA_MAX_BYTES = 16 * 1024 * 1024;

const DEFAULT_MIMETYPE = Object.freeze({
  image: 'image/jpeg',
  video: 'video/mp4',
});

const EXTENSIONS = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
  'video/quicktime': 'mov',
});

const QUOTE_FIELDS = Object.freeze([
  'imageMessage',
  'videoMessage',
  'extendedTextMessage',
  'documentMessage',
  'audioMessage',
  'stickerMessage',
]);

function mediaOf(message) {
  if (message?.imageMessage) {
    return Object.freeze({
      type: 'image',
      source: message,
      mimetype: message.imageMessage.mimetype || DEFAULT_MIMETYPE.image,
    });
  }

  if (message?.videoMessage) {
    return Object.freeze({
      type: 'video',
      source: message,
      mimetype: message.videoMessage.mimetype || DEFAULT_MIMETYPE.video,
    });
  }

  return null;
}

function quotedMessageOf(message) {
  for (const field of QUOTE_FIELDS) {
    const quoted = message?.[field]?.contextInfo?.quotedMessage;

    if (quoted) return quoted;
  }

  return null;
}

/**
 * Locates the image/video that should become the menu media. Accepts both a
 * media message sent with the command as caption and a media message quoted
 * by the command. Returns null for anything else (audio, document, sticker).
 */
export function findMenuMediaSource(message) {
  const inner = unwrapMessage(message);

  if (!inner) return null;

  const own = mediaOf(inner);

  if (own) return own;

  const quoted = quotedMessageOf(inner);

  if (!quoted) return null;

  return mediaOf(unwrapMessage(quoted));
}

/** File name stored alongside the bytes; the extension follows the mimetype. */
export function menuMediaFileName(type, mimetype) {
  const extension = EXTENSIONS[String(mimetype).toLowerCase()] ?? DEFAULT_MIMETYPE[type].split('/')[1];

  return `menu.${extension}`;
}

/** Human-readable byte size in PT-BR (`1,5 MB`). */
export function formatBytes(bytes) {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size <= 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(size) / Math.log(1024)), units.length - 1);
  const value = size / 1024 ** exponent;
  const text = exponent === 0 ? String(Math.round(value)) : value.toFixed(1).replace('.', ',');

  return `${text} ${units[exponent]}`;
}
