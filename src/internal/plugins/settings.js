import { randomInt } from 'node:crypto';
import { MENU_MEDIA_MAX_BYTES, formatBytes, menuMediaFileName } from './menu-media.js';

export const SETTING_KEYS = Object.freeze({
  commandPrefix: 'command_prefix',
  ownerJids: 'owner_jids',
  ownerName: 'owner_name',
  botName: 'bot_name',
  unknownCommand: 'unknown_command',
  cooldownNotice: 'cooldown_notice',
  updateChannel: 'update_channel',
  updateMode: 'update_mode',
  pluginUpdateMode: 'plugin_update_mode',
});

export const UPDATE_CHANNELS = Object.freeze(['stable', 'beta']);
export const UPDATE_MODES = Object.freeze(['manual', 'notify', 'auto']);
/** Plugin updates never auto-apply: a third-party change needs owner approval. */
export const PLUGIN_UPDATE_MODES = Object.freeze(['manual', 'notify']);

export const DEFAULT_SETTINGS = Object.freeze({
  commandPrefix: '!',
  ownerJids: Object.freeze([]),
  ownerName: null,
  botName: 'Yui',
  unknownCommand: 'ignore',
  cooldownNotice: 'ignore',
  updateChannel: 'stable',
  updateMode: 'manual',
  pluginUpdateMode: 'manual',
});

/** Field name for the configurable menu photo/video (stored outside `_settings`). */
export const MENU_MEDIA_FIELD = 'menu_media';

export const SETTING_FIELDS = Object.freeze([
  'prefix',
  'unknown_command',
  'owner',
  'owner_name',
  'bot_name',
  'cooldown_notice',
  'update_channel',
  'update_mode',
  'plugin_update_mode',
  MENU_MEDIA_FIELD,
]);

/** Internal `_settings` key for a pending ownership transfer (not a user field). */
export const TRANSFER_PENDING_KEY = 'transfer_pending';

/** How long a transfer invite code stays valid. */
export const TRANSFER_CODE_TTL_MS = 24 * 60 * 60 * 1000;

export const SETTING_META = Object.freeze({
  prefix: Object.freeze({
    label: 'Prefixo',
    description: 'Símbolo que inicia os comandos.',
    example: '!config set prefix ?',
    tip: 'Toda mensagem que começa com ele vira comando. O resto o bot ignora.',
    rule: 'sem espaços, no máximo 8 caracteres',
  }),
  unknown_command: Object.freeze({
    label: 'Comando desconhecido',
    description: 'O que fazer quando alguém digita um comando que não existe: ignore ou reply.',
    example: '!config set unknown_command reply',
    tip: 'No modo ignorar o bot fica quieto. No modo responder ele avisa que não conhece o comando.',
    rule: 'só aceita: ignore ou reply',
  }),
  cooldown_notice: Object.freeze({
    label: 'Aviso de cooldown',
    description: 'Avisa quem usa comando em cooldown: ignore ou reply.',
    example: '!config set cooldown_notice reply',
    tip: 'Alguns comandos têm um tempinho de espera. Aqui você escolhe se o bot avisa a pessoa ou fica quieto.',
    rule: 'só aceita: ignore ou reply',
  }),
  owner: Object.freeze({
    label: 'Dono',
    description: 'Quem pode usar os comandos de admin. Aceita número (DDI+DDD+número) ou JID.',
    example: '!config set owner 5511999999999',
    tip: 'É quem manda no bot. Só o dono usa !plugins e !config.',
    rule: 'número com DDI e DDD ou JID completo',
  }),
  owner_name: Object.freeze({
    label: 'Nome do dono',
    description: 'Nome exibido em ctx.bot.ownerName().',
    example: '!config set owner_name Ana',
    tip: 'É só um nome para os plugins mostrarem. Não muda nada no funcionamento.',
    rule: 'no máximo 64 caracteres',
  }),
  bot_name: Object.freeze({
    label: 'Nome do bot',
    description: 'Nome exibido em ctx.bot.name().',
    example: '!config set bot_name Yui',
    tip: 'É como os plugins chamam o bot nas mensagens.',
    rule: 'no máximo 64 caracteres',
  }),
  menu_media: Object.freeze({
    label: 'Mídia do menu',
    description: 'Foto ou vídeo que aparece quando alguém envia o menu.',
    example: '!config set menu_media',
    tip: 'Envie a foto/vídeo com essa legenda ou responda uma mídia com esse comando. O vídeo vira GIF.',
    rule: 'foto ou vídeo de até 16 MB',
  }),
  update_channel: Object.freeze({
    label: 'Canal de atualização',
    description: 'De onde o bot baixa atualizações: stable (releases) ou beta (código do branch main).',
    example: '!config set update_channel beta',
    tip: 'Use beta só para testar: o código do main pode estar quebrado. O stable baixa apenas versões publicadas.',
    rule: 'só aceita: stable ou beta',
  }),
  update_mode: Object.freeze({
    label: 'Modo de atualização',
    description: 'O que o bot faz quando encontra uma versão nova: manual, notify ou auto.',
    example: '!config set update_mode notify',
    tip: 'manual não faz nada; notify avisa o dono; auto instala e reinicia sozinho (precisa do supervisor).',
    rule: 'só aceita: manual, notify ou auto',
  }),
  plugin_update_mode: Object.freeze({
    label: 'Modo de update dos plugins',
    description: 'O que o bot faz quando um plugin tem versão nova: manual ou notify.',
    example: '!config set plugin_update_mode notify',
    tip: 'Plugins de terceiros nunca atualizam sozinhos: manual espera você rodar !plugins update; notify avisa o dono quando há novidade.',
    rule: 'só aceita: manual ou notify',
  }),
});

const MAX_PREFIX_LENGTH = 8;
const MAX_NAME_LENGTH = 64;
const UNKNOWN_COMMAND_VALUES = Object.freeze(['ignore', 'reply']);
const JID_PATTERN = /^[^@\s]+@[^@\s]+$/;

export class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SettingsError';
  }
}

function requireText(raw, field) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new SettingsError(`${field} não pode ficar vazio.`);
  }

  return raw.trim();
}

function parsePrefix(raw) {
  const value = requireText(raw, 'prefix');

  if (/\s/.test(value)) throw new SettingsError('prefix não pode conter espaços.');
  if (value.length > MAX_PREFIX_LENGTH) {
    throw new SettingsError(`prefix deve ter no máximo ${MAX_PREFIX_LENGTH} caracteres.`);
  }

  return value;
}

function parseUnknownCommand(raw) {
  const value = requireText(raw, 'unknown_command');

  if (!UNKNOWN_COMMAND_VALUES.includes(value)) {
    throw new SettingsError('unknown_command deve ser ignore ou reply.');
  }

  return value;
}

function parseCooldownNotice(raw) {
  const value = requireText(raw, 'cooldown_notice');

  if (!UNKNOWN_COMMAND_VALUES.includes(value)) {
    throw new SettingsError('cooldown_notice deve ser ignore ou reply.');
  }

  return value;
}

function parseUpdateChannel(raw) {
  const value = requireText(raw, 'update_channel').toLowerCase();

  if (!UPDATE_CHANNELS.includes(value)) {
    throw new SettingsError('update_channel deve ser stable ou beta.');
  }

  return value;
}

function parseUpdateMode(raw) {
  const value = requireText(raw, 'update_mode').toLowerCase();

  if (!UPDATE_MODES.includes(value)) {
    throw new SettingsError('update_mode deve ser manual, notify ou auto.');
  }

  return value;
}

function parsePluginUpdateMode(raw) {
  const value = requireText(raw, 'plugin_update_mode').toLowerCase();

  if (!PLUGIN_UPDATE_MODES.includes(value)) {
    throw new SettingsError('plugin_update_mode deve ser manual ou notify.');
  }

  return value;
}

function parseName(raw, field) {
  const value = requireText(raw, field);

  if (value.length > MAX_NAME_LENGTH) {
    throw new SettingsError(`${field} deve ter no máximo ${MAX_NAME_LENGTH} caracteres.`);
  }

  return value;
}

/**
 * Validates the menu media at the boundary and normalizes its metadata.
 * Bytes are never logged; only type/size/mimetype are exposed.
 */
function normalizeMenuMedia({ type, data, mimetype } = {}) {
  if (type !== 'image' && type !== 'video') {
    throw new SettingsError('A mídia do menu deve ser uma foto ou um vídeo.');
  }

  if (!(data instanceof Uint8Array) || data.length === 0) {
    throw new SettingsError('Não recebi os bytes dessa mídia. Tente enviar de novo.');
  }

  if (data.length > MENU_MEDIA_MAX_BYTES) {
    throw new SettingsError(`A mídia do menu deve ter no máximo ${formatBytes(MENU_MEDIA_MAX_BYTES)}.`);
  }

  const expected = type === 'image' ? /^image\//i : /^video\//i;
  const resolved = typeof mimetype === 'string' && expected.test(mimetype)
    ? mimetype.toLowerCase()
    : (type === 'image' ? 'image/jpeg' : 'video/mp4');

  return Object.freeze({
    type,
    data,
    mimetype: resolved,
    fileName: menuMediaFileName(type, resolved),
    size: data.length,
  });
}

/**
 * Accepts a full JID or a bare phone number and returns a WhatsApp JID.
 */
export function normalizeOwnerJid(raw) {
  const value = requireText(raw, 'owner').replace(/^\+/, '');

  if (/^\d{8,15}$/.test(value)) return `${value}@s.whatsapp.net`;
  if (JID_PATTERN.test(value)) return value;

  throw new SettingsError('owner deve ser um número (DDI+DDD+número) ou um JID completo.');
}

function parseOwner(raw) {
  const jids = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map(normalizeOwnerJid);

  if (jids.length === 0) throw new SettingsError('owner não pode ficar vazio.');

  return Object.freeze([...new Set(jids)]);
}

const PARSERS = Object.freeze({
  prefix: parsePrefix,
  unknown_command: parseUnknownCommand,
  cooldown_notice: parseCooldownNotice,
  update_channel: parseUpdateChannel,
  update_mode: parseUpdateMode,
  plugin_update_mode: parsePluginUpdateMode,
  owner: parseOwner,
  owner_name: (raw) => parseName(raw, 'owner_name'),
  bot_name: (raw) => parseName(raw, 'bot_name'),
});

const FIELD_TO_KEY = Object.freeze({
  prefix: SETTING_KEYS.commandPrefix,
  unknown_command: SETTING_KEYS.unknownCommand,
  cooldown_notice: SETTING_KEYS.cooldownNotice,
  update_channel: SETTING_KEYS.updateChannel,
  update_mode: SETTING_KEYS.updateMode,
  plugin_update_mode: SETTING_KEYS.pluginUpdateMode,
  owner: SETTING_KEYS.ownerJids,
  owner_name: SETTING_KEYS.ownerName,
  bot_name: SETTING_KEYS.botName,
});

export function isSettingField(field) {
  return SETTING_FIELDS.includes(field);
}

/**
 * Validates a raw value for a setting field.
 * @returns {string|string[]} normalized value ready for the database
 */
export function parseSettingValue(field, raw) {
  const parser = PARSERS[field];

  if (!parser) {
    throw new SettingsError(`Configuração desconhecida: ${field}.`);
  }

  return parser(raw);
}

/**
 * Merges database rows over the defaults. Empty/malformed rows fall back.
 */
export function resolveSettings(rows = {}, defaults = DEFAULT_SETTINGS) {
  const settings = {
    commandPrefix: defaults.commandPrefix,
    ownerJids: defaults.ownerJids ?? Object.freeze([]),
    ownerName: defaults.ownerName ?? null,
    botName: defaults.botName,
    unknownCommand: defaults.unknownCommand,
    cooldownNotice: defaults.cooldownNotice,
    updateChannel: defaults.updateChannel ?? 'stable',
    updateMode: defaults.updateMode ?? 'manual',
    pluginUpdateMode: defaults.pluginUpdateMode ?? 'manual',
  };

  try {
    settings.commandPrefix = parsePrefix(rows[SETTING_KEYS.commandPrefix]);
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.unknownCommand = parseUnknownCommand(rows[SETTING_KEYS.unknownCommand]);
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.cooldownNotice = parseCooldownNotice(rows[SETTING_KEYS.cooldownNotice]);
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.updateChannel = parseUpdateChannel(rows[SETTING_KEYS.updateChannel]);
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.updateMode = parseUpdateMode(rows[SETTING_KEYS.updateMode]);
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.pluginUpdateMode = parsePluginUpdateMode(rows[SETTING_KEYS.pluginUpdateMode]);
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    const ownerJids = parseOwner(rows[SETTING_KEYS.ownerJids]);

    if (ownerJids.length > 0) settings.ownerJids = ownerJids;
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.ownerName = parseName(rows[SETTING_KEYS.ownerName], 'owner_name');
  } catch {
    // Invalid or missing row: keep the default.
  }

  try {
    settings.botName = parseName(rows[SETTING_KEYS.botName], 'bot_name');
  } catch {
    // Invalid or missing row: keep the default.
  }

  return Object.freeze(settings);
}

/**
 * Live view over `_settings` with validation and in-memory caching.
 * `onChange` fires after every mutation with the new settings.
 */
export function createSettingsStore({ db, defaults = DEFAULT_SETTINGS, onChange = null, now = Date.now } = {}) {
  if (!db || typeof db.getAllSettings !== 'function') {
    throw new TypeError('createSettingsStore: banco inválido.');
  }

  let current = resolveSettings(db.getAllSettings(), defaults);

  function reload() {
    current = resolveSettings(db.getAllSettings(), defaults);
    return current;
  }

  function notify() {
    if (typeof onChange === 'function') {
      try {
        onChange(current);
      } catch {
        // Listener errors must not break the settings write.
      }
    }
  }

  function get() {
    return current;
  }

  function set(field, raw) {
    if (field === MENU_MEDIA_FIELD) {
      throw new SettingsError('Para definir a mídia do menu, envie ou responda uma foto/vídeo com o comando.');
    }

    const key = FIELD_TO_KEY[field];

    if (!key) throw new SettingsError(`Configuração desconhecida: ${field}.`);

    const value = parseSettingValue(field, raw);

    db.setSetting(key, Array.isArray(value) ? value.join(',') : value);

    reload();
    notify();

    return current;
  }

  function unset(field) {
    if (field === MENU_MEDIA_FIELD) {
      clearMenuMedia();
      return current;
    }

    const key = FIELD_TO_KEY[field];

    if (!key) throw new SettingsError(`Configuração desconhecida: ${field}.`);

    db.deleteSetting(key);
    reload();
    notify();

    return current;
  }

  function getMenuMedia() {
    return typeof db.getMenuMedia === 'function' ? db.getMenuMedia() : null;
  }

  function getMenuMediaMeta() {
    return typeof db.getMenuMediaMeta === 'function' ? db.getMenuMediaMeta() : null;
  }

  function setMenuMedia(input) {
    if (typeof db.setMenuMedia !== 'function') {
      throw new SettingsError('Mídia do menu indisponível neste banco.');
    }

    const saved = db.setMenuMedia(normalizeMenuMedia(input));

    notify();

    return saved;
  }

  function clearMenuMedia() {
    if (typeof db.deleteMenuMedia !== 'function') return false;

    const removed = db.deleteMenuMedia();

    if (removed) notify();

    return removed;
  }

  /**
   * Claims ownership. Re-reads the database first so two concurrent claims
   * cannot both succeed. Returns the updated settings.
   */
  function claimOwner({ jids, name } = {}) {
    const rows = db.getAllSettings();

    if (resolveSettings(rows, defaults).ownerJids.length > 0) {
      throw new SettingsError('O dono já foi definido.');
    }

    const ownerJids = parseOwner([...new Set(jids ?? [])].join(','));

    db.setSetting(SETTING_KEYS.ownerJids, ownerJids.join(','));

    if (typeof name === 'string' && name.trim() !== '' && !rows[SETTING_KEYS.ownerName]) {
      db.setSetting(SETTING_KEYS.ownerName, name.trim().slice(0, MAX_NAME_LENGTH));
    }

    reload();
    notify();

    return current;
  }

  /**
   * Completes a pending transfer: overwrites the owner with the claimant's
   * addresses (JID + LID), updates the name and clears the invite.
   */
  function transferOwner({ jids, name } = {}) {
    const ownerJids = parseOwner([...new Set(jids ?? [])].join(','));

    db.setSetting(SETTING_KEYS.ownerJids, ownerJids.join(','));

    if (typeof name === 'string' && name.trim() !== '') {
      db.setSetting(SETTING_KEYS.ownerName, name.trim().slice(0, MAX_NAME_LENGTH));
    }

    db.deleteSetting(TRANSFER_PENDING_KEY);
    reload();
    notify();

    return current;
  }

  function getTransferPending() {
    const raw = db.getAllSettings()[TRANSFER_PENDING_KEY];

    if (typeof raw !== 'string' || raw === '') return null;

    let invite;

    try {
      invite = JSON.parse(raw);
    } catch {
      invite = null;
    }

    if (!invite || typeof invite.code !== 'string' || !Number.isFinite(invite.createdAt)) {
      db.deleteSetting(TRANSFER_PENDING_KEY);
      return null;
    }

    if (now() - invite.createdAt > TRANSFER_CODE_TTL_MS) {
      db.deleteSetting(TRANSFER_PENDING_KEY);
      return null;
    }

    return Object.freeze({
      code: invite.code,
      label: typeof invite.label === 'string' && invite.label !== '' ? invite.label : null,
      createdAt: invite.createdAt,
    });
  }

  /**
   * Creates a single-use transfer invite. Anyone presenting the code in a
   * private `!config claim <code>` becomes the owner with their own
   * addresses — no address matching needed.
   */
  function createTransferInvite(label = null) {
    const invite = {
      code: String(randomInt(100000, 1000000)),
      label: typeof label === 'string' && label.trim() !== '' ? label.trim().slice(0, 64) : null,
      createdAt: now(),
    };

    db.setSetting(TRANSFER_PENDING_KEY, JSON.stringify(invite));

    return Object.freeze({ ...invite });
  }

  function clearTransferPending() {
    db.deleteSetting(TRANSFER_PENDING_KEY);
  }

  return Object.freeze({
    get,
    reload,
    set,
    unset,
    getMenuMedia,
    getMenuMediaMeta,
    setMenuMedia,
    clearMenuMedia,
    claimOwner,
    transferOwner,
    getTransferPending,
    createTransferInvite,
    clearTransferPending,
  });
}