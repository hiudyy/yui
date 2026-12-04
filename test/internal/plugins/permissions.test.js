import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRunCommand, isOwner } from '../../../src/internal/plugins/permissions.js';

test('isOwner exige JID presente e lista configurada', () => {
  assert.equal(isOwner('a@s.whatsapp.net', ['a@s.whatsapp.net']), true);
  assert.equal(isOwner('b@s.whatsapp.net', ['a@s.whatsapp.net']), false);
  assert.equal(isOwner('a@s.whatsapp.net', []), false);
  assert.equal(isOwner(undefined, ['a@s.whatsapp.net']), false);
});

test('isOwner aceita lista de JIDs (endereçamento alternativo)', () => {
  assert.equal(isOwner(['a@s.whatsapp.net', '1@lid'], ['1@lid']), true);
  assert.equal(isOwner(['a@s.whatsapp.net', undefined], ['a@s.whatsapp.net']), true);
  assert.equal(isOwner(['a@s.whatsapp.net', '1@lid'], ['2@lid']), false);
});

test('permissão owner usa senderJids quando presente', async () => {
  assert.equal(
    await canRunCommand({
      permission: 'owner',
      senderJid: 'a@s.whatsapp.net',
      senderJids: ['a@s.whatsapp.net', '1@lid'],
      ownerJids: ['1@lid'],
    }),
    true,
  );
});

test('permissão everyone libera qualquer remetente', async () => {
  assert.equal(await canRunCommand({ permission: 'everyone' }), true);
});

test('permissão owner depende do dono configurado', async () => {
  assert.equal(
    await canRunCommand({ permission: 'owner', senderJid: 'x@s.whatsapp.net', ownerJids: ['x@s.whatsapp.net'] }),
    true,
  );
  assert.equal(
    await canRunCommand({ permission: 'owner', senderJid: 'x@s.whatsapp.net', ownerJids: [] }),
    false,
  );
});

test('group_admin nega em DM ou sem metadata', async () => {
  assert.equal(
    await canRunCommand({ permission: 'group_admin', senderJid: 'x', group: null }),
    false,
  );
  assert.equal(
    await canRunCommand({ permission: 'group_admin', senderJid: 'x', group: { jid: 'g@g.us' } }),
    false,
  );
});

test('group_admin consulta a fachada do WhatsApp', async () => {
  const calls = [];
  const whatsapp = {
    isGroupAdmin: async (groupJid, participantJid) => {
      calls.push([groupJid, participantJid]);
      return true;
    },
  };

  const allowed = await canRunCommand({
    permission: 'group_admin',
    senderJid: 'x@s.whatsapp.net',
    group: { jid: 'g@g.us' },
    whatsapp,
  });

  assert.equal(allowed, true);
  assert.deepEqual(calls, [['g@g.us', 'x@s.whatsapp.net']]);
});

test('group_admin nega (fail closed) quando a checagem lança', async () => {
  const whatsapp = { isGroupAdmin: async () => { throw new Error('boom'); } };

  assert.equal(
    await canRunCommand({
      permission: 'group_admin',
      senderJid: 'x',
      group: { jid: 'g@g.us' },
      whatsapp,
    }),
    false,
  );
});

test('permissão desconhecida nega por padrão', async () => {
  assert.equal(await canRunCommand({ permission: 'root' }), false);
});
