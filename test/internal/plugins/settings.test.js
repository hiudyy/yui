import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SETTINGS,
  SETTING_FIELDS,
  SETTING_KEYS,
  SettingsError,
  createSettingsStore,
  isSettingField,
  normalizeOwnerJid,
  parseSettingValue,
  resolveSettings,
} from '../../../src/internal/plugins/settings.js';

function createFakeDb() {
  const rows = new Map();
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

test('resolveSettings usa defaults e aplica linhas do banco', () => {
  const defaults = resolveSettings({});

  assert.equal(defaults.commandPrefix, '!');
  assert.equal(defaults.unknownCommand, 'ignore');
  assert.deepEqual(defaults.ownerJids, []);
  assert.equal(defaults.ownerName, null);
  assert.equal(defaults.botName, 'Yui');
  assert.equal(defaults.updateMode, 'manual');
  assert.equal(defaults.pluginUpdateMode, 'manual');
  assert.equal(Object.isFrozen(defaults), true);

  const merged = resolveSettings({
    command_prefix: '?',
    unknown_command: 'reply',
    owner_jids: 'a@s.whatsapp.net,b@s.whatsapp.net',
    owner_name: 'Ana',
    bot_name: 'Yui',
    plugin_update_mode: 'notify',
  });

  assert.equal(merged.commandPrefix, '?');
  assert.equal(merged.unknownCommand, 'reply');
  assert.deepEqual(merged.ownerJids, ['a@s.whatsapp.net', 'b@s.whatsapp.net']);
  assert.equal(merged.ownerName, 'Ana');
  assert.equal(merged.pluginUpdateMode, 'notify');
});

test('linhas vazias caem para o default', () => {
  const settings = resolveSettings({
    command_prefix: '',
    owner_jids: '',
    owner_name: '',
    bot_name: '',
    unknown_command: '',
  });

  assert.deepEqual(settings, DEFAULT_SETTINGS);
});

test('linhas inválidas caem para o default', () => {
  const settings = resolveSettings({
    command_prefix: 'a b',
    owner_jids: 'nope',
    unknown_command: 'gritar',
    bot_name: '   ',
  });

  assert.deepEqual(settings, DEFAULT_SETTINGS);
});

test('parseSettingValue valida prefix', () => {
  assert.equal(parseSettingValue('prefix', '  ?  '), '?');
  assert.throws(() => parseSettingValue('prefix', ''), SettingsError);
  assert.throws(() => parseSettingValue('prefix', 'a b'), /espaços/);
  assert.throws(() => parseSettingValue('prefix', '123456789'), /máximo/);
});

test('parseSettingValue valida unknown_command', () => {
  assert.equal(parseSettingValue('unknown_command', 'reply'), 'reply');
  assert.throws(() => parseSettingValue('unknown_command', 'gritar'), /ignore ou reply/);
});

test('parseSettingValue valida plugin_update_mode', () => {
  assert.equal(parseSettingValue('plugin_update_mode', 'NOTIFY'), 'notify');
  assert.throws(() => parseSettingValue('plugin_update_mode', 'auto'), /manual ou notify/);
});

test('normalizeOwnerJid aceita número e JID', () => {
  assert.equal(normalizeOwnerJid('+5511999999999'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeOwnerJid(' 5511999999999 '), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeOwnerJid('x@lid'), 'x@lid');
  assert.throws(() => normalizeOwnerJid('abc'), /número/);
  assert.throws(() => normalizeOwnerJid('a b@x'), /número/);
  assert.throws(() => normalizeOwnerJid(''), /vazio/);
});

test('parseSettingValue aceita lista de owners e remove duplicados', () => {
  const value = parseSettingValue('owner', '5511999999999, 5511999999999, x@lid');

  assert.deepEqual(value, ['5511999999999@s.whatsapp.net', 'x@lid']);
});

test('parseSettingValue valida nomes', () => {
  assert.equal(parseSettingValue('bot_name', '  Yui  '), 'Yui');
  assert.throws(() => parseSettingValue('owner_name', ''), /vazio/);
  assert.throws(() => parseSettingValue('bot_name', 'a'.repeat(65)), /máximo/);
});

test('campos conhecidos', () => {
  for (const field of ['prefix', 'unknown_command', 'owner', 'owner_name', 'bot_name', 'cooldown_notice', 'menu_media']) {
    assert.equal(isSettingField(field), true, field);
  }

  assert.equal(isSettingField('nope'), false);
  assert.deepEqual(SETTING_FIELDS, ['prefix', 'unknown_command', 'owner', 'owner_name', 'bot_name', 'cooldown_notice', 'update_channel', 'update_mode', 'plugin_update_mode', 'menu_media']);
  assert.equal(SETTING_KEYS.ownerJids, 'owner_jids');
  assert.equal(SETTING_KEYS.cooldownNotice, 'cooldown_notice');
});

test('store aplica, persiste e remove configurações', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  store.set('prefix', '?');
  store.set('owner', '5511999999999');
  store.set('bot_name', 'Yui');

  assert.equal(store.get().commandPrefix, '?');
  assert.deepEqual(store.get().ownerJids, ['5511999999999@s.whatsapp.net']);
  assert.equal(db.rows.get('owner_jids'), '5511999999999@s.whatsapp.net');

  store.unset('prefix');
  assert.equal(store.get().commandPrefix, '!');
  assert.equal(db.rows.has('command_prefix'), false);
});

test('convite de transferência tem código, apelido e validade', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  assert.equal(store.getTransferPending(), null);

  const invite = store.createTransferInvite('5511888888888@s.whatsapp.net');

  assert.match(invite.code, /^\d{6}$/);
  assert.equal(invite.label, '5511888888888@s.whatsapp.net');
  assert.deepEqual(store.getTransferPending(), invite);

  store.clearTransferPending();
  assert.equal(store.getTransferPending(), null);
});

test('convite expira após 24 horas', () => {
  let clock = 1_000_000;
  const db = createFakeDb();
  const store = createSettingsStore({ db, now: () => clock });

  const invite = store.createTransferInvite(null);

  assert.equal(store.getTransferPending().code, invite.code);

  clock += 24 * 60 * 60 * 1000 + 1;

  assert.equal(store.getTransferPending(), null);
  assert.equal(db.rows.has('transfer_pending'), false);
});

test('convite malformado é descartado', () => {
  const db = createFakeDb();

  db.setSetting('transfer_pending', 'lixo');

  const store = createSettingsStore({ db });

  assert.equal(store.getTransferPending(), null);
  assert.equal(db.rows.has('transfer_pending'), false);
});

test('transferOwner troca o dono, atualiza o nome e limpa o convite', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  store.set('owner', '5511999999999');
  store.set('owner_name', 'Ana');
  store.createTransferInvite('Beto');

  const settings = store.transferOwner({
    jids: ['5511888888888@s.whatsapp.net', '888@lid'],
    name: 'Beto',
  });

  assert.deepEqual(settings.ownerJids, ['5511888888888@s.whatsapp.net', '888@lid']);
  assert.equal(settings.ownerName, 'Beto');
  assert.equal(store.getTransferPending(), null);
});

test('store respeita defaults injetados (config)', () => {
  const db = createFakeDb();
  const store = createSettingsStore({
    db,
    defaults: { ...DEFAULT_SETTINGS, commandPrefix: '#', ownerJids: ['x@lid'] },
  });

  assert.equal(store.get().commandPrefix, '#');
  assert.deepEqual(store.get().ownerJids, ['x@lid']);
});

test('store rejeita campo desconhecido', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  assert.throws(() => store.set('nope', 'x'), /desconhecida/);
  assert.throws(() => store.unset('nope'), /desconhecida/);
});

test('claimOwner define dono, alt JID e nome sem sobrescrever nome existente', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  store.set('owner_name', 'Ana');
  const settings = store.claimOwner({
    jids: ['5511999999999@s.whatsapp.net', '123@lid'],
    name: 'Outro',
  });

  assert.deepEqual(settings.ownerJids, ['5511999999999@s.whatsapp.net', '123@lid']);
  assert.equal(settings.ownerName, 'Ana');
});

test('claimOwner usa o nome do remetente quando vazio', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  const settings = store.claimOwner({ jids: ['123@lid'], name: 'Ana' });

  assert.deepEqual(settings.ownerJids, ['123@lid']);
  assert.equal(settings.ownerName, 'Ana');
});

test('claimOwner não sobrescreve dono existente', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  store.claimOwner({ jids: ['123@lid'] });

  assert.throws(() => store.claimOwner({ jids: ['456@lid'] }), /já foi definido/);
});

test('claimOwner exige ao menos um JID', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });

  assert.throws(() => store.claimOwner({ jids: [] }), SettingsError);
});

test('store grava, consulta e remove a mídia do menu', () => {
  const db = createFakeDb();
  const store = createSettingsStore({ db });
  const data = new Uint8Array([1, 2, 3]);

  const meta = store.setMenuMedia({ type: 'image', data, mimetype: 'image/png' });

  assert.deepEqual(meta, {
    type: 'image',
    mimetype: 'image/png',
    fileName: 'menu.png',
    size: 3,
    updatedAt: 999,
  });
  assert.deepEqual(store.getMenuMedia().data, data);
  assert.equal(store.getMenuMediaMeta().fileName, 'menu.png');

  store.unset('menu_media');

  assert.equal(store.getMenuMedia(), null);
  assert.equal(store.getMenuMediaMeta(), null);
});

test('store valida a mídia do menu', () => {
  const store = createSettingsStore({ db: createFakeDb() });
  const data = new Uint8Array([1]);

  assert.throws(
    () => store.setMenuMedia({ type: 'audio', data, mimetype: 'audio/ogg' }),
    /foto ou um vídeo/,
  );
  assert.throws(
    () => store.setMenuMedia({ type: 'image', data: new Uint8Array(), mimetype: 'image/png' }),
    /bytes/,
  );
  assert.throws(
    () => store.setMenuMedia({
      type: 'video',
      data: new Uint8Array(16 * 1024 * 1024 + 1),
      mimetype: 'video/mp4',
    }),
    /16/,
  );
  assert.throws(() => store.set('menu_media', 'texto'), /envie ou responda/);
});