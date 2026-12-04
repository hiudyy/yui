import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPluginDatabase } from '../../../src/internal/plugins/database.js';
import { createPluginHost } from '../../../src/internal/plugins/host.js';
import { createPluginHarness, writePlugin } from '../../helpers/plugin-harness.js';

const OWNER_JID = '5511999999999@s.whatsapp.net';
const OWNER_LID = '123@lid';

function manifest(id, overrides = {}) {
  return {
    id,
    name: id,
    version: '1.0.0',
    apiVersion: 1,
    description: `${id} plugin`,
    entry: 'index.js',
    ...overrides,
  };
}

const PING_CODE = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'ping',
      async run({ reply }) { await reply('pong'); },
    });
    ctx.commands.register({
      name: 'who',
      async run({ reply }) { await reply(\`\${ctx.bot.name()}|\${ctx.bot.ownerName() ?? '-'}\`); },
    });
  },
};
`;

function seedSettings(dbPath, rows) {
  const db = openPluginDatabase({ path: dbPath });

  for (const [key, value] of Object.entries(rows)) db.setSetting(key, value);

  db.close();
}

function message(text, { jid = OWNER_JID, altJid, fromMe = false } = {}) {
  const key = { id: 'message-id', remoteJid: jid, fromMe };

  if (altJid) key.remoteJidAlt = altJid;

  return { key, message: { conversation: text }, pushName: 'Tester' };
}

async function startHost(t, { settings = {}, plugins = [['ping', PING_CODE]] } = {}) {
  const harness = await createPluginHarness();

  if (Object.keys(settings).length > 0) seedSettings(harness.dbPath, settings);

  for (const [id, code] of plugins) await writePlugin(harness, id, { manifest: manifest(id), code });

  const host = createPluginHost({
    client: harness.client,
    config: {
      pluginsDir: harness.pluginsDir,
      pluginDbPath: harness.dbPath,
      pluginsEnabled: ['*'],
      pluginsDisabled: [],
      pluginsStrict: false,
    },
    logger: harness.logger,
  });

  t.after(async () => {
    await host.stop();
    await harness.cleanup();
  });

  await host.start();

  return { harness, host };
}

function lastReply(harness) {
  return harness.client.sends.at(-1)?.[1];
}

test('prefixo salvo no banco define o parser', async (t) => {
  const { harness, host } = await startHost(t, { settings: { command_prefix: '?' } });

  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, 0);

  await host.handleMessage(message('?ping'));
  assert.equal(lastReply(harness), 'pong');
});

test('!config claim no privado define o dono e libera !plugins', async (t) => {
  const { harness, host } = await startHost(t);

  await host.handleMessage(message('!plugins list'));
  assert.match(lastReply(harness), /desabilitado/);

  await host.handleMessage(message('!config claim', { altJid: OWNER_LID }));
  assert.match(lastReply(harness), /Dono definido/);

  await host.handleMessage(message('!plugins list'));
  assert.match(lastReply(harness), /Plugins \(1\)/);
});

test('dono cadastrado pelo alt JID também é reconhecido', async (t) => {
  const { harness, host } = await startHost(t, { settings: { owner_jids: OWNER_LID } });

  await host.handleMessage(message('!plugins list', { altJid: OWNER_LID }));

  assert.match(lastReply(harness), /Plugins \(1\)/);
});

test('!config set prefix vale na mensagem seguinte', async (t) => {
  const { harness, host } = await startHost(t, { settings: { owner_jids: OWNER_JID } });

  await host.handleMessage(message('!config set prefix ?'));
  assert.match(lastReply(harness), /\*Prefixo:\* `\?`/);

  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, 1);

  await host.handleMessage(message('?ping'));
  assert.equal(lastReply(harness), 'pong');
});

test('unknown_command do banco controla a resposta a comando inexistente', async (t) => {
  const { harness, host } = await startHost(t, { settings: { unknown_command: 'reply' } });

  await host.handleMessage(message('!nope'));

  assert.match(lastReply(harness), /Não conheço o comando/);
});

test('ctx.bot lê os nomes atuais do banco', async (t) => {
  const { harness, host } = await startHost(t, {
    settings: { owner_jids: OWNER_JID, bot_name: 'Yui', owner_name: 'Ana' },
  });

  await host.handleMessage(message('!who'));
  assert.equal(lastReply(harness), 'Yui|Ana');

  await host.handleMessage(message('!config set bot_name Yui 2'));
  await host.handleMessage(message('!who'));

  assert.equal(lastReply(harness), 'Yui 2|Ana');
});

test('preferências sobrevivem ao restart do host', async (t) => {
  const harness = await createPluginHarness();

  await writePlugin(harness, 'ping', { manifest: manifest('ping'), code: PING_CODE });

  const config = {
    pluginsDir: harness.pluginsDir,
    pluginDbPath: harness.dbPath,
    pluginsEnabled: ['*'],
  };
  const create = () => createPluginHost({ client: harness.client, config, logger: harness.logger });

  t.after(() => harness.cleanup());

  const first = create();
  await first.start();
  await first.handleMessage(message('!config claim'));
  await first.handleMessage(message('!config set bot_name Yui 2'));
  await first.handleMessage(message('!config set prefix ?'));
  await first.stop();

  const second = create();
  t.after(() => second.stop());
  await second.start();

  await second.handleMessage(message('?who'));

  assert.equal(lastReply(harness), 'Yui 2|Tester');
});

test('transferência de posse por convite funciona de ponta a ponta', async (t) => {
  const { harness, host } = await startHost(t, { settings: { owner_jids: OWNER_JID } });
  const newOwner = { jid: '5511888888888@s.whatsapp.net', altJid: '888@lid' };

  await host.handleMessage(message('!config transfer Beto'));
  assert.match(lastReply(harness), /Convite criado/);

  const code = lastReply(harness).match(/claim (\d{6})/)?.[1];

  assert.ok(code, 'convite tem código');

  await host.handleMessage(message(`!config claim 000000`, newOwner));
  assert.match(lastReply(harness), /Código inválido/);

  await host.handleMessage(message(`!config claim ${code}`, newOwner));
  assert.match(lastReply(harness), /Posse transferida/);

  await host.handleMessage(message('!plugins list', newOwner));
  assert.match(lastReply(harness), /Plugins \(1\)/);

  await host.handleMessage(message('!plugins list'));
  assert.match(lastReply(harness), /Apenas o dono/);
});

test('comando !config é reservado para plugins', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'config', async run() {} });
  },
};
`;
  const harness = await createPluginHarness();

  t.after(() => harness.cleanup());

  await writePlugin(harness, 'bad', { manifest: manifest('bad'), code });

  const host = createPluginHost({
    client: harness.client,
    config: { pluginsDir: harness.pluginsDir, pluginDbPath: harness.dbPath, pluginsEnabled: ['*'] },
    logger: harness.logger,
  });

  t.after(() => host.stop());

  await host.start();

  assert.equal(host.getPlugin('bad').status, 'failed');
  assert.match(host.getPlugin('bad').error, /reservado/);
});