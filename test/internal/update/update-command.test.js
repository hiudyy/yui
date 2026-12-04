import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUpdateCommand } from '../../../src/internal/plugins/update-command.js';

const OWNER = '5511999999999@s.whatsapp.net';

function createHarness({ updater = {}, mode = 'manual', channel = 'stable' } = {}) {
  const replies = [];
  let restarts = 0;
  let activeChannel = channel;
  const base = {
    status: () => ({
      version: '1.0.0',
      installed: { version: '1.0.0', channel: 'stable', at: 1 },
      pending: null,
      lastCheck: null,
      backups: [],
    }),
    check: async ({ channel: checked }) => ({
      upToDate: true,
      channel: checked,
      current: '1.0.0',
      latest: '1.0.0',
    }),
    apply: async ({ channel: applied }) => ({
      updated: true,
      from: '1.0.0',
      to: '2.0.0',
      channel: applied,
      ranNpmCi: true,
      notes: 'notas',
    }),
    rollback: () => ({ rolledBack: true, backupDir: '/tmp/backup' }),
    ...updater,
  };

  const command = createUpdateCommand({
    updater: base,
    getOwnerJids: () => [OWNER],
    getChannel: () => activeChannel,
    setChannel: (next) => {
      activeChannel = next;
    },
    getMode: () => mode,
    requestRestart: () => {
      restarts += 1;
    },
    prefix: () => '!',
    logger: { error: () => {} },
  });

  return {
    command,
    replies,
    get restarts() {
      return restarts;
    },
    get channel() {
      return activeChannel;
    },
    run: (tokens, senderJids = [OWNER]) => command.run({
      tokens,
      senderJids,
      reply: (text) => {
        replies.push(text);
        return Promise.resolve();
      },
    }),
  };
}

test('somente o dono pode atualizar', async () => {
  const harness = createHarness();

  await harness.run([], ['5511888888888@s.whatsapp.net']);

  assert.match(harness.replies[0], /Apenas o dono/);

  const noOwner = createUpdateCommand({
    updater: {},
    getOwnerJids: () => [],
    prefix: () => '!',
  });
  const replies = [];

  await noOwner.run({ tokens: [], senderJids: [OWNER], reply: async (text) => replies.push(text) });

  assert.match(replies[0], /Nenhum dono/);
});

test('help e opção desconhecida', async () => {
  const harness = createHarness();

  await harness.run(['help']);
  assert.match(harness.replies[0], /Atualizações/);
  assert.match(harness.replies[0], /update beta/);

  await harness.run(['xpto']);
  assert.match(harness.replies[1], /Opção desconhecida/);
});

test('status mostra versão, canal e backups', async () => {
  const harness = createHarness();

  await harness.run(['status']);

  assert.match(harness.replies[0], /Versão em disco:\* 1\.0\.0/);
  assert.match(harness.replies[0], /Canal:\* stable/);
  assert.match(harness.replies[0], /Backups guardados:\* 0/);
});

test('check informa versão atual e disponibilidade', async () => {
  const harness = createHarness({
    updater: {
      check: async ({ channel }) => ({
        upToDate: false,
        channel,
        current: '1.0.0',
        latest: '2.0.0',
        tag: 'v2.0.0',
        notes: 'novidades',
      }),
    },
  });

  await harness.run(['check']);

  assert.match(harness.replies[0], /atualização disponível/);
  assert.match(harness.replies[0], /v2\.0\.0/);
  assert.match(harness.replies[0], /novidades/);
});

test('update aplica, avisa e pede restart', async () => {
  const harness = createHarness();
  let beforeBackupCalled = false;
  const command = createUpdateCommand({
    updater: {
      status: () => ({ version: '1.0.0', installed: null, pending: null, lastCheck: null, backups: [] }),
      apply: async () => ({
        updated: true,
        from: '1.0.0',
        to: '2.0.0',
        channel: 'stable',
        ranNpmCi: true,
        notes: '',
      }),
    },
    getOwnerJids: () => [OWNER],
    requestRestart: () => {
      beforeBackupCalled = true;
    },
    beforeBackup: () => {},
    prefix: () => '!',
    logger: { error: () => {} },
  });
  const replies = [];

  await command.run({ tokens: [], senderJids: [OWNER], reply: async (text) => replies.push(text) });

  assert.equal(beforeBackupCalled, true);
  assert.match(replies[0], /Verificando/);
  assert.match(replies[1], /Atualização aplicada/);
  assert.match(replies[1], /Reiniciando/);
});

test('update já atualizado não reinicia', async () => {
  const harness = createHarness({
    updater: {
      apply: async () => ({ upToDate: true, current: '1.0.0', latest: '1.0.0' }),
    },
  });

  await harness.run([]);

  assert.match(harness.replies[1], /Já está na última versão/);
  assert.equal(harness.restarts, 0);
});

test('falha no update não reinicia e explica o motivo', async () => {
  const harness = createHarness({
    updater: {
      apply: async () => {
        throw new Error('checksum do download não confere.');
      },
    },
  });

  await harness.run([]);

  assert.match(harness.replies[1], /Não consegui atualizar/);
  assert.match(harness.replies[1], /checksum/);
  assert.equal(harness.restarts, 0);
});

test('beta e stable trocam o canal e aplicam', async () => {
  const harness = createHarness();

  await harness.run(['beta']);

  assert.equal(harness.channel, 'beta');
  assert.match(harness.replies[1], /Canal:\* beta/);

  await harness.run(['stable']);

  assert.equal(harness.channel, 'stable');
});

test('rollback aplica e reinicia', async () => {
  const harness = createHarness();

  await harness.run(['rollback']);

  assert.equal(harness.restarts, 1);
  assert.match(harness.replies[0], /Rollback aplicado/);
});
