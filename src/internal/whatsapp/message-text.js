const STATUS_JID = 'status@broadcast';
const MAX_UNWRAP_DEPTH = 8;

/**
 * Unwraps container messages (ephemeral, view-once, document-with-caption)
 * until the message that actually carries the content is reached.
 */
export function unwrapMessage(message) {
  let current = message;
  let depth = 0;

  while (current && depth < MAX_UNWRAP_DEPTH) {
    const inner =
      current.ephemeralMessage?.message ??
      current.viewOnceMessage?.message ??
      current.viewOnceMessageV2?.message ??
      current.documentWithCaptionMessage?.message;

    if (!inner) break;

    current = inner;
    depth += 1;
  }

  return current;
}

/**
 * Extracts plain text from the supported zapo message shapes.
 */
export function extractText(message) {
  const inner = unwrapMessage(message);

  return (
    inner?.conversation ??
    inner?.extendedTextMessage?.text ??
    inner?.imageMessage?.caption ??
    inner?.videoMessage?.caption
  );
}

/**
 * Whether an incoming event is a message the bot should consider.
 * Filters own messages, status broadcasts and events without a chat JID.
 */
export function isIncomingMessage(event) {
  const jid = event?.key?.remoteJid;

  if (!jid || jid === STATUS_JID) return false;
  if (event.key.fromMe === true) return false;

  return true;
}