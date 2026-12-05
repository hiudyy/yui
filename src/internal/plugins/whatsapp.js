function requireFunction(value, field) {
  if (typeof value !== 'function') {
    throw new TypeError(`${field} deve ser uma função.`);
  }
}

function requireJid(jid, field = 'jid') {
  if (typeof jid !== 'string' || jid === '') {
    throw new TypeError(`${field}: jid inválido.`);
  }

  return jid;
}

function requireContent(content) {
  if (typeof content === 'string' && content !== '') return content;

  if (content && typeof content === 'object' && typeof content.type === 'string') return content;

  throw new TypeError('content deve ser texto ou objeto com `type`.');
}

function requireTarget(target, field = 'target') {
  if (!target || typeof target !== 'object') {
    throw new TypeError(`${field}: alvo de mensagem inválido.`);
  }

  return target;
}

function normalizeJid(jid) {
  return String(jid ?? '').split('@')[0].split(':')[0];
}

function requireGroupMethod(client, name) {
  const method = client.group?.[name];

  if (typeof method !== 'function') {
    throw new Error(`client.group.${name} indisponível.`);
  }

  return method.bind(client.group);
}

function toArray(value, field) {
  const list = Array.isArray(value) ? value : [value];

  if (list.length === 0) throw new TypeError(`${field}: lista vazia.`);

  return list;
}

const MEDIA_TYPES = Object.freeze(['image', 'video', 'ptv', 'audio', 'document', 'sticker']);

/**
 * Convenience facade over the raw zapo client.
 * Tracked listeners are disposed automatically when the plugin unloads.
 * Media/poll/reaction/group helpers are thin passthroughs over
 * `client.message.send` and the group coordinator.
 *
 * @param {{ client: any }} options
 */
export function createWhatsAppFacade({ client } = {}) {
  if (!client || typeof client !== 'object') {
    throw new TypeError('client é obrigatório para a fachada do WhatsApp.');
  }

  const disposers = [];

  function track(dispose) {
    disposers.push(dispose);
    return dispose;
  }

  function detach(event, handler) {
    if (typeof client.off === 'function') client.off(event, handler);
    else if (typeof client.removeListener === 'function') client.removeListener(event, handler);
  }

  function on(event, handler) {
    requireFunction(handler, 'handler');
    client.on(event, handler);
    return track(() => detach(event, handler));
  }

  function once(event, handler) {
    requireFunction(handler, 'handler');
    client.once(event, handler);
    return track(() => detach(event, handler));
  }

  function off(event, handler) {
    requireFunction(handler, 'handler');
    detach(event, handler);
  }

  async function send(jid, content, options) {
    requireJid(jid);
    requireContent(content);

    return client.message.send(jid, content, options);
  }

  async function sendText(jid, text, { quote } = {}) {
    if (typeof text !== 'string') throw new TypeError('sendText: text deve ser string.');

    return send(jid, text, quote ? { quote } : undefined);
  }

  async function sendMedia(type, jid, media, options = {}) {
    if (!MEDIA_TYPES.includes(type)) throw new TypeError(`sendMedia: tipo inválido "${type}".`);
    if (media === undefined || media === null || media === '') {
      throw new TypeError('sendMedia: media é obrigatória.');
    }

    // Content-level fields (e.g. caption, isAnimated) go in the content, while
    // send-level options (quote, mentions, ...) must reach the client as the
    // third argument. Passing the same object keeps both paths working.
    return send(jid, { type, media, ...options }, options);
  }

  function mediaSender(type) {
    return (jid, media, options) => sendMedia(type, jid, media, options);
  }

  async function sendPoll(jid, name, options, extra = {}) {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new TypeError('sendPoll: name deve ser uma string não vazia.');
    }

    const list = toArray(options, 'options').map((option) => {
      if (typeof option === 'string' && option.trim() !== '') return option;
      if (option && typeof option === 'object' && typeof option.name === 'string') return option;
      throw new TypeError('sendPoll: cada opção deve ser texto ou { name }.');
    });

    if (list.length < 2 || list.length > 12) {
      throw new TypeError('sendPoll: use entre 2 e 12 opções.');
    }

    return send(jid, { type: 'poll', name, options: list, ...extra });
  }

  async function react(jid, target, emoji) {
    if (typeof emoji !== 'string') throw new TypeError('react: emoji deve ser string.');

    return send(jid, { type: 'reaction', emoji, target: requireTarget(target) });
  }

  async function revoke(jid, target) {
    return send(jid, { type: 'revoke', target: requireTarget(target) });
  }

  async function pin(jid, target, options = {}) {
    return send(jid, { type: 'pin', target: requireTarget(target), ...options });
  }

  async function unpin(jid, target, options = {}) {
    return send(jid, { type: 'unpin', target: requireTarget(target), ...options });
  }

  async function markRead(target, ids, options) {
    if (typeof client.message?.sendReceipt !== 'function') {
      throw new Error('client.message.sendReceipt indisponível.');
    }

    if (typeof target === 'string') {
      if (ids === undefined) throw new TypeError('markRead: ids é obrigatório com jid.');
      return client.message.sendReceipt(target, ids, options ?? { type: 'read' });
    }

    return client.message.sendReceipt(target, ids);
  }

  async function typing(jid, state = true) {
    requireJid(jid);

    if (typeof client.presence?.sendChatstate !== 'function') return null;

    const mapped = state === true ? 'composing' : state === false ? 'paused' : state;

    return client.presence.sendChatstate(jid, { state: mapped });
  }

  async function downloadMedia(source, options) {
    if (!source || typeof source !== 'object') {
      throw new TypeError('downloadMedia: mensagem de origem inválida.');
    }

    if (typeof client.message?.downloadBytes === 'function') {
      return client.message.downloadBytes(source, options);
    }

    if (typeof client.message?.download === 'function') {
      return client.message.download(source, options);
    }

    throw new Error('client.message.downloadBytes indisponível.');
  }

  async function getProfilePicture(jid, type) {
    requireJid(jid);

    if (typeof client.profile?.getProfilePicture !== 'function') return null;

    return client.profile.getProfilePicture(jid, type);
  }

  async function getGroupMetadata(groupJid) {
    if (typeof client.group?.queryGroupMetadata !== 'function') return null;
    return client.group.queryGroupMetadata(groupJid);
  }

  async function isGroupAdmin(groupJid, participantJid) {
    const metadata = await getGroupMetadata(groupJid);
    const participants = metadata?.participants;

    if (!Array.isArray(participants)) return false;

    const target = normalizeJid(participantJid);
    const participant = participants.find((item) => normalizeJid(item?.id ?? item?.jid) === target);

    if (!participant) return false;

    return (
      participant.admin === 'admin' ||
      participant.admin === 'superadmin' ||
      participant.isAdmin === true ||
      participant.isSuperAdmin === true
    );
  }

  const groups = Object.freeze({
    metadata: getGroupMetadata,
    isAdmin: isGroupAdmin,
    create: (subject, participants, options) => {
      if (typeof subject !== 'string' || subject.trim() === '') {
        throw new TypeError('groups.create: subject deve ser uma string não vazia.');
      }

      return requireGroupMethod(client, 'createGroup')(subject, toArray(participants, 'participants'), options);
    },
    add: (groupJid, participants) => requireGroupMethod(client, 'addParticipants')(
      requireJid(groupJid, 'groupJid'),
      toArray(participants, 'participants'),
    ),
    remove: (groupJid, participants) => requireGroupMethod(client, 'removeParticipants')(
      requireJid(groupJid, 'groupJid'),
      toArray(participants, 'participants'),
    ),
    promote: (groupJid, participants) => requireGroupMethod(client, 'promoteParticipants')(
      requireJid(groupJid, 'groupJid'),
      toArray(participants, 'participants'),
    ),
    demote: (groupJid, participants) => requireGroupMethod(client, 'demoteParticipants')(
      requireJid(groupJid, 'groupJid'),
      toArray(participants, 'participants'),
    ),
    leave: (groupJids) => requireGroupMethod(client, 'leaveGroup')(toArray(groupJids, 'groupJids')),
    setSubject: (groupJid, subject) => requireGroupMethod(client, 'setSubject')(
      requireJid(groupJid, 'groupJid'),
      subject,
    ),
    setDescription: (groupJid, description, prevDescId) => requireGroupMethod(client, 'setDescription')(
      requireJid(groupJid, 'groupJid'),
      description,
      prevDescId,
    ),
    inviteCode: (groupJid) => requireGroupMethod(client, 'queryInviteCode')(requireJid(groupJid, 'groupJid')),
    revokeInvite: (groupJid) => requireGroupMethod(client, 'revokeInvite')(requireJid(groupJid, 'groupJid')),
    joinViaLink: (code) => requireGroupMethod(client, 'joinGroupViaLink')(code),
    joinViaInvite: (code) => requireGroupMethod(client, 'joinGroupViaInvite')(code),
  });

  function getSelfJid() {
    return typeof client.getSelfJid === 'function' ? client.getSelfJid() : null;
  }

  function disposeAll() {
    while (disposers.length > 0) {
      const dispose = disposers.pop();

      try {
        dispose();
      } catch {
        // Disposal must never throw during unload.
      }
    }
  }

  return Object.freeze({
    raw: client,
    on,
    once,
    off,
    send,
    sendText,
    sendImage: mediaSender('image'),
    sendVideo: mediaSender('video'),
    sendPtv: mediaSender('ptv'),
    sendAudio: mediaSender('audio'),
    sendDocument: mediaSender('document'),
    sendSticker: mediaSender('sticker'),
    sendPoll,
    react,
    revoke,
    pin,
    unpin,
    markRead,
    typing,
    downloadMedia,
    getProfilePicture,
    getGroupMetadata,
    isGroupAdmin,
    groups,
    getSelfJid,
    disposeAll,
  });
}
