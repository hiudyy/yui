import { extractText, unwrapMessage } from '../whatsapp/message-text.js';

const GROUP_SUFFIX = '@g.us';

/** Every ambient zapo event the host forwards to plugins (raw). */
export const RAW_EVENT_NAMES = Object.freeze([
  'auth_qr',
  'auth_pairing_code',
  'auth_pairing_required',
  'auth_paired',
  'auth_passkey_required',
  'connection',
  'message',
  'message_send',
  'message_addon',
  'message_bot_chunk',
  'message_protocol',
  'message_unavailable',
  'receipt',
  'newsletter',
  'newsletter_message_update',
  'presence',
  'chatstate',
  'call',
  'mex_notification',
  'group',
  'business',
  'picture',
  'privacy',
  'blocklist',
  'own_username',
  'mutation',
  'mutation_send',
  'history_sync_chunk',
  'group_history_bundle',
  'offline_resume',
  'offline_thread_metadata',
  'stream_failure',
  'stanza_error',
  'mobile_registration_code',
  'mobile_account_takeover_notice',
  'companion_host_linked',
  'companion_host_revoked',
  'companion_host_error',
]);

/** Opt-in debug events (`pluginDebugEvents` em `config.js`). */
export const DEBUG_EVENT_NAMES = Object.freeze([
  'debug_connection_success',
  'debug_notification',
  'debug_privacy_token',
  'debug_client_error',
  'debug_unhandled_stanza',
  'debug_decrypted_payload',
  'debug_transport_frame_in',
  'debug_transport_frame_out',
  'debug_transport_node_in',
  'debug_transport_node_out',
  'debug_transport_decode_error',
]);

/** Message kinds derived from the proto field that carries the content. */
const MESSAGE_KIND_FIELDS = Object.freeze([
  ['conversation', 'text'],
  ['extendedTextMessage', 'text'],
  ['imageMessage', 'image'],
  ['videoMessage', 'video'],
  ['ptvMessage', 'video'],
  ['audioMessage', 'audio'],
  ['documentMessage', 'document'],
  ['documentWithCaptionMessage', 'document'],
  ['stickerMessage', 'sticker'],
  ['locationMessage', 'location'],
  ['liveLocationMessage', 'location'],
  ['contactMessage', 'contact'],
  ['contactsArrayMessage', 'contact'],
  ['reactionMessage', 'reaction'],
  ['pollCreationMessage', 'poll'],
  ['pollCreationMessageV2', 'poll'],
  ['pollCreationMessageV3', 'poll'],
  ['eventMessage', 'event'],
  ['protocolMessage', 'protocol'],
  ['albumMessage', 'album'],
  ['buttonsMessage', 'interactive'],
  ['templateMessage', 'interactive'],
  ['listMessage', 'interactive'],
  ['interactiveMessage', 'interactive'],
]);

const GROUP_PARTICIPANT_ACTIONS = Object.freeze(['add', 'remove', 'promote', 'demote', 'invite']);

function toJidUser(jid) {
  return typeof jid === 'string' ? jid.split('@')[0] : undefined;
}

function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith(GROUP_SUFFIX);
}

/**
 * Detects the coarse kind of a message from its content field.
 */
export function detectMessageKind(message) {
  const inner = unwrapMessage(message);

  if (!inner) return 'unknown';

  for (const [field, kind] of MESSAGE_KIND_FIELDS) {
    if (inner[field] !== undefined && inner[field] !== null) return kind;
  }

  return 'unknown';
}

function normalizeParticipants(participants) {
  if (!Array.isArray(participants)) return Object.freeze([]);

  return Object.freeze(
    participants.map((participant) =>
      Object.freeze({
        jid: participant?.jid,
        lidJid: participant?.lidJid,
        phoneJid: participant?.phoneJid,
        displayName: participant?.displayName,
        username: participant?.username,
        role: participant?.role,
      }),
    ),
  );
}

function normalizeMessage(event) {
  const key = event?.key ?? {};
  const remoteJid = key.remoteJid;
  const isGroup = key.isGroup === true || isGroupJid(remoteJid);
  const senderJid = isGroup ? key.participant ?? remoteJid : remoteJid;

  return {
    type: 'message.received',
    data: Object.freeze({
      text: extractText(event.message),
      kind: detectMessageKind(event.message),
      chat: Object.freeze({ jid: remoteJid, isGroup }),
      sender: Object.freeze({
        jid: senderJid,
        phoneJid: toJidUser(senderJid),
        displayName: event.pushName,
      }),
      isGroup,
      fromMe: key.fromMe === true,
      timestampSeconds: event.timestampSeconds,
      message: event.message,
      raw: event,
    }),
  };
}

function normalizeMessageSent(event) {
  return {
    type: 'message.sent',
    data: Object.freeze({ to: event?.to, id: event?.id, message: event?.message, raw: event }),
  };
}

function normalizeReceipt(event) {
  const messageIds = Array.isArray(event?.messageIds)
    ? Object.freeze([...event.messageIds])
    : Object.freeze(event?.stanzaId ? [event.stanzaId] : []);

  return {
    type: 'message.receipt',
    data: Object.freeze({
      chatJid: event?.chatJid,
      messageIds,
      status: event?.status,
      fromSelfDevice: event?.fromSelfDevice === true,
      participantJid: event?.participantJid,
      raw: event,
    }),
  };
}

function normalizePresence(event) {
  return {
    type: 'presence.update',
    data: Object.freeze({
      from: event?.chatJid,
      type: event?.type,
      lastSeen: event?.lastSeen,
      raw: event,
    }),
  };
}

function normalizeChatstate(event) {
  return {
    type: 'chatstate.update',
    data: Object.freeze({
      chatJid: event?.chatJid,
      state: event?.state,
      media: event?.media,
      participantJid: event?.participantJid,
      raw: event,
    }),
  };
}

function normalizeCall(event) {
  return {
    type: 'call.received',
    data: Object.freeze({
      from: event?.callCreatorJid ?? event?.chatJid,
      type: event?.type,
      callId: event?.callId,
      groupJid: event?.groupJid,
      isVideo: event?.isVideo === true,
      raw: event,
    }),
  };
}

function normalizeGroup(event) {
  const groupJid = event?.groupJid ?? event?.chatJid;
  const base = {
    groupJid,
    authorJid: event?.authorJid ?? null,
    action: event?.action,
    timestampSeconds: event?.timestampSeconds,
    raw: event,
  };

  if (GROUP_PARTICIPANT_ACTIONS.includes(event?.action)) {
    return {
      type: `group.participants.${event.action}`,
      data: Object.freeze({ ...base, participants: normalizeParticipants(event.participants) }),
    };
  }

  if (event?.action === 'create') return { type: 'group.created', data: Object.freeze(base) };
  if (event?.action === 'delete') return { type: 'group.deleted', data: Object.freeze(base) };

  return {
    type: 'group.updated',
    data: Object.freeze({ ...base, subject: event?.subject, description: event?.description }),
  };
}

function normalizeConnection(event) {
  if (event?.status === 'open') {
    return {
      type: 'connection.open',
      data: Object.freeze({ status: 'open', reason: event.reason, code: null, isLogout: false, raw: event }),
    };
  }

  if (event?.status === 'close') {
    return {
      type: 'connection.close',
      data: Object.freeze({
        status: 'close',
        reason: event.reason,
        code: event.code ?? null,
        isLogout: event.isLogout === true,
        raw: event,
      }),
    };
  }

  return null;
}

function normalizeHistorySync(event) {
  return {
    type: 'history.sync',
    data: Object.freeze({
      progress: event?.progress,
      messagesCount: event?.messagesCount,
      conversationsCount: event?.conversationsCount,
      syncType: event?.syncType,
      raw: event,
    }),
  };
}

function normalizeOfflineResume(event) {
  return {
    type: 'offline.resume',
    data: Object.freeze({
      status: event?.status,
      totalStanzas: event?.totalStanzas,
      remainingStanzas: event?.remainingStanzas,
      forced: event?.forced === true,
      raw: event,
    }),
  };
}

const NORMALIZERS = Object.freeze({
  message: normalizeMessage,
  message_send: normalizeMessageSent,
  receipt: normalizeReceipt,
  presence: normalizePresence,
  chatstate: normalizeChatstate,
  call: normalizeCall,
  group: normalizeGroup,
  connection: normalizeConnection,
  history_sync_chunk: normalizeHistorySync,
  offline_resume: normalizeOfflineResume,
});

/**
 * Maps a raw zapo event to a normalized Yui event.
 * Returns `{ type, data }` or null when the event has no normalization yet.
 */
export function normalizeEvent(name, payload) {
  const normalizer = NORMALIZERS[name];
  return normalizer ? normalizer(payload) : null;
}

/**
 * Extracts the group JID an event refers to, if any.
 */
export function extractGroupJid(data) {
  if (!data || typeof data !== 'object') return null;

  const candidates = [data.groupJid, data.chatJid, data.chat?.jid, data.from];

  for (const candidate of candidates) {
    if (isGroupJid(candidate)) return candidate;
  }

  return null;
}