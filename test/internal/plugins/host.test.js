import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPluginHost } from '../../../src/internal/plugins/host.js';
import { createPluginHarness, writePlugin } from '../../helpers/plugin-harness.js';

const OWNER = 'owner@s.whatsapp.net';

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
      menu: 'utilidades',
      cooldownMs: ctx.config.get('cooldownMs') ?? 0,
      async run({ reply }) { await reply('pong'); },
    });
  },
};
`;

function createHost(harness, overrides = {}) {
  return createPluginHost({
    client: harness.client,
    config: {
      pluginsDir: harness.pluginsDir,
      pluginDbPath: harness.dbPath,
      commandPrefix: '!',
      ownerJids: [OWNER],
      pluginsEnabled: ['*'],
      pluginsDisabled: [],
      pluginsStrict: false,
      logLevel: 'error',
      ...overrides,
    },
    logger: harness.logger,
  });
}

function message(text, { jid = '5511999999999@s.whatsapp.net', fromMe = false, participant } = {}) {
  const key = { id: 'message-id', remoteJid: jid, fromMe };

  if (participant) key.participant = participant;

  return { key, message: { conversation: text }, pushName: 'Tester' };
}

function mediaMessage(field, media, { jid = OWNER, caption = '!config set menu_media' } = {}) {
  return {
    key: { id: 'media-id', remoteJid: jid, fromMe: false },
    message: { [field]: { ...media, caption } },
    pushName: 'Tester',
  };
}

async function startHost(t, { plugins = [], config } = {}) {
  const harness = await createPluginHarness();

  for (const [id, spec] of plugins) await writePlugin(harness, id, spec);

  const host = createHost(harness, config);

  t.after(async () => {
    await host.stop();
    await harness.cleanup();
  });

  await host.start();

  return { harness, host };
}

test('!ping responde pong via plugin e cita a mensagem', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });
  const event = message('!ping');

  await host.handleMessage(event);

  assert.deepEqual(harness.client.sends, [[event.key.remoteJid, 'pong', { quote: event }]]);
  assert.equal(host.getPlugin('ping').status, 'loaded');
  assert.equal(host.getPlugin('ping').commandCount, 1);
});

test('timeoutMs do manifest pode ser maior que o padrão do host', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'slow',
      async run({ reply }) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        await reply('ok');
      },
    });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['slow', { manifest: manifest('slow', { timeoutMs: 2000 }), code }]],
    config: { pluginTimeoutMs: 20 },
  });

  await host.handleMessage(message('!slow'));

  assert.deepEqual(harness.client.sends.map(([, text]) => text), ['ok']);
});

test('start hook roda quando a conexão abre', async (t) => {
  const code = `
export default {
  async setup(ctx) { ctx.commands.register({ name: 'ping', run: async ({ reply }) => reply('pong') }); },
  async start(ctx) { await ctx.whatsapp.sendText('me@s.whatsapp.net', 'started'); },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code }]],
  });

  await host.notifyConnectionOpen();

  assert.equal(host.getPlugin('ping').status, 'started');
  assert.equal(harness.client.sends[0][1], 'started');
});

test('falha no setup marca o plugin como failed e remove comandos', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'boom', run: async () => {} });
    throw new Error('setup falhou');
  },
};
`;
  const { host } = await startHost(t, {
    plugins: [['broken', { manifest: manifest('broken'), code }]],
  });

  assert.equal(host.getPlugin('broken').status, 'failed');
  assert.match(host.getPlugin('broken').error, /setup falhou/);
  assert.equal(host.commands.resolve('boom'), null);
});

test('conflito de comando falha o segundo plugin', async (t) => {
  const code = 'export default { async setup(ctx) { ctx.commands.register({ name: "dup", run: async () => {} }); } };';
  const { host } = await startHost(t, {
    plugins: [
      ['aaa', { manifest: manifest('aaa'), code }],
      ['zzz', { manifest: manifest('zzz'), code }],
    ],
  });

  assert.equal(host.getPlugin('aaa').status, 'loaded');
  assert.equal(host.getPlugin('zzz').status, 'failed');
  assert.match(host.getPlugin('zzz').error, /já está registrado/);
  assert.equal(host.commands.countFor('aaa'), 1);
});

test('seed de desabilitado impede o setup', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
    config: { pluginsDisabled: ['ping'] },
  });

  assert.equal(host.getPlugin('ping').status, 'disabled');
  assert.equal(host.getPlugin('ping').enabled, false);

  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, 0);
});

test('modo estrito rejeita start quando há erro de carregamento', async (t) => {
  const harness = await createPluginHarness();

  t.after(async () => {
    await harness.cleanup();
  });

  await writePlugin(harness, 'bad', {
    manifest: manifest('bad'),
    code: 'export default { async setup() {} };',
  });

  // Sobrescreve o manifesto com JSON inválido.
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await writeFile(join(harness.pluginsDir, 'bad', 'plugin.json'), '{ nope');

  const host = createHost(harness, { pluginsStrict: true });

  t.after(async () => {
    await host.stop();
  });

  await assert.rejects(host.start(), /estrito/);
});

test('!plugins list responde apenas ao dono', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!plugins list', { jid: OWNER }));
  await host.handleMessage(message('!plugins list', { jid: 'other@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /Plugins \(1\)/);
  assert.match(harness.client.sends[0][1], /ping/);
  assert.match(harness.client.sends[1][1], /Apenas o dono/);
});

test('!plugins fica desabilitado sem dono configurado', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
    config: { ownerJids: [] },
  });

  await host.handleMessage(message('!plugins list', { jid: OWNER }));

  assert.match(harness.client.sends[0][1], /desabilitado/);
});

test('!plugins status mostra detalhes', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!plugins status ping', { jid: OWNER }));

  assert.match(harness.client.sends[0][1], /\*ping\*/);
  assert.match(harness.client.sends[0][1], /\*Comandos:\* 1/);
});

test('ignora mensagens próprias, status e texto sem comando', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!ping', { fromMe: true }));
  await host.handleMessage(message('!ping', { jid: 'status@broadcast' }));
  await host.handleMessage(message('olá'));

  assert.equal(harness.client.sends.length, 0);
});

test('validateConfig inválida marca o plugin como failed', async (t) => {
  const code = `
export default {
  validateConfig(config) {
    return ['modo bloqueado pelo validador'];
  },
  async setup(ctx) {
    ctx.commands.register({ name: 'ping', run: async ({ reply }) => reply('pong') });
  },
};
`;
  const { host } = await startHost(t, {
    plugins: [[
      'badcfg',
      {
        manifest: manifest('badcfg', {
          defaultConfig: { mode: 'on' },
          configSchema: { mode: { type: 'string', choices: ['on', 'off'], default: 'on' } },
        }),
        code,
      }],
    ],
  });

  assert.equal(host.getPlugin('badcfg').status, 'failed');
  assert.match(host.getPlugin('badcfg').error, /modo bloqueado/);
});

test('!plugins config edita a config do plugin em runtime', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'modo',
      async run({ reply }) { await reply(ctx.config.get('mode')); },
    });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [[
      'modo',
      {
        manifest: manifest('modo', {
          defaultConfig: { mode: 'on' },
          configSchema: { mode: { type: 'string', choices: ['on', 'off'], default: 'on' } },
        }),
        code,
      }],
    ],
  });

  await host.handleMessage(message('!plugins config modo', { jid: OWNER }));
  assert.match(harness.client.sends[0][1], /Config de modo/);
  assert.match(harness.client.sends[0][1], /`on`/);

  await host.handleMessage(message('!plugins config modo mode off', { jid: OWNER }));
  assert.match(harness.client.sends[1][1], /`off`/);

  await host.handleMessage(message('!modo'));
  assert.equal(harness.client.sends.at(-1)[1], 'off');
});

test('!plugins config rejeita valor fora do schema', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'modo', run: async ({ reply }) => reply('ok') });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [[
      'modo',
      {
        manifest: manifest('modo', {
          configSchema: { mode: { type: 'string', choices: ['on', 'off'], default: 'on' } },
        }),
        code,
      }],
    ],
  });

  await host.handleMessage(message('!plugins config modo mode x', { jid: OWNER }));

  assert.match(harness.client.sends[0][1], /um de/);
});

test('ctx.events.emit entrega evento a outro plugin', async (t) => {
  const emitter = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'boom',
      async run() { await ctx.events.emit('psp:test:ping', { n: 42 }); },
    });
  },
};
`;
  const listener = `
export default {
  async setup(ctx) {
    ctx.events.on('psp:test:ping', async (payload) => {
      await ctx.whatsapp.sendText('log@s.whatsapp.net', 'got:' + payload.n);
    });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [
      ['aaa-emit', { manifest: manifest('aaa-emit'), code: emitter }],
      ['zzz-listen', { manifest: manifest('zzz-listen'), code: listener }],
    ],
  });

  await host.handleMessage(message('!boom'));

  assert.deepEqual(harness.client.sends, [['log@s.whatsapp.net', 'got:42', undefined]]);
});

test('ctx.host.self e ctx.client ficam disponíveis no setup', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'quem',
      async run({ reply }) {
        await reply(ctx.host.self().id + '|' + (ctx.client === ctx.whatsapp.raw ? 'raw-ok' : 'raw-no'));
      },
    });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['quem', { manifest: manifest('quem'), code }]],
  });

  await host.handleMessage(message('!quem'));

  assert.equal(harness.client.sends[0][1], 'quem|raw-ok');
});

test('bot.settings.changed dispara ao trocar o prefixo', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.events.on('bot.settings.changed', async ({ settings }) => {
      await ctx.whatsapp.sendText('log@s.whatsapp.net', 'prefix:' + settings.commandPrefix);
    });
    ctx.commands.register({ name: 'x', run: async () => {} });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['watch', { manifest: manifest('watch'), code }]],
    config: { ownerJids: ['5511999999999@s.whatsapp.net'] },
  });

  await host.handleMessage(message('!config set prefix ?'));

  assert.ok(harness.client.sends.some(([jid, text]) => jid === 'log@s.whatsapp.net' && text === 'prefix:?'));
});

test('cooldown suprime chamadas repetidas até expirar', async (t) => {
  let clock = 1_000;
  const harness = await createPluginHarness();

  t.after(async () => {
    await harness.cleanup();
  });

  await writePlugin(harness, 'ping', {
    manifest: manifest('ping', { defaultConfig: { cooldownMs: 1_000 } }),
    code: PING_CODE,
  });

  const host = createPluginHost({
    client: harness.client,
    config: {
      pluginsDir: harness.pluginsDir,
      pluginDbPath: harness.dbPath,
      ownerJids: [OWNER],
      logLevel: 'error',
    },
    logger: harness.logger,
    now: () => clock,
  });

  t.after(async () => {
    await host.stop();
  });

  await host.start();

  await host.handleMessage(message('!ping'));
  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, 1);

  clock = 2_001;
  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, 2);
});

test('stop remove listeners rastreados e ignora comandos depois', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.whatsapp.on('custom', () => {});
    ctx.scheduler.after(60_000, () => {});
    ctx.commands.register({ name: 'ping', run: async ({ reply }) => reply('pong') });
  },
};
`;
  const harness = await createPluginHarness();

  t.after(async () => {
    await harness.cleanup();
  });

  await writePlugin(harness, 'ping', { manifest: manifest('ping'), code });

  const host = createHost(harness);
  await host.start();

  assert.equal(harness.client.listenerCount('custom'), 1);
  await host.stop();

  assert.equal(harness.client.listenerCount('custom'), 0);
  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, 0);
});

test('escopo dm não responde em grupo', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'secret', scope: 'dm', run: async ({ reply }) => reply('dm') });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['priv', { manifest: manifest('priv'), code }]],
  });

  await host.handleMessage(message('!secret', { jid: '123@g.us', participant: '5511@s.whatsapp.net' }));
  assert.equal(harness.client.sends.length, 0);

  await host.handleMessage(message('!secret'));
  assert.equal(harness.client.sends.length, 1);
});

test('exige client ao criar o host', () => {
  assert.throws(() => createPluginHost({}), /client/);
});

test('!help sem alvo mostra o modo de uso, sem listar comandos', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!help', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /!help <comando>/);
  assert.doesNotMatch(harness.client.sends[0][1], /!ping/);
});

test('!menu mostra os comandos de submenu no visual da bot antiga', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menu', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /╭┈⊰ 🌸/);
  assert.match(harness.client.sends[0][1], /Olá, @any!/);
  assert.match(harness.client.sends[0][1], /MENU PRINCIPAL/);
  assert.match(harness.client.sends[0][1], /┊•\.̇𖥨֗💖⭟!menudono/);
  assert.match(harness.client.sends[0][1], /┊•\.̇𖥨֗💖⭟!menuutils/);
  assert.doesNotMatch(harness.client.sends[0][1], /menudown|menuadm|menuferramentas|menualteradores/);
  assert.doesNotMatch(harness.client.sends[0][1], /comando/);
  assert.doesNotMatch(harness.client.sends[0][1], /`/);
});

test('!menuadm existe mesmo vazio e orienta voltar', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menuadm', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /ADMINISTRAÇÃO/);
  assert.match(harness.client.sends[0][1], /Nenhum comando por aqui ainda/);
  assert.match(harness.client.sends[0][1], /Volte ao menu/);
});

test('!help menuadm explica o submenu vazio', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!help menuadm', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /!menuadm/);
  assert.match(harness.client.sends[0][1], /Administração/);
  assert.match(harness.client.sends[0][1], /Ainda não há comandos/);
});

test('!menuutils lista o submenu pelo atalho', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menuutils', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /UTILIDADES/);
  assert.match(harness.client.sends[0][1], /!ping/);
});

test('!menuutilidades e !menuutil abrem o mesmo submenu', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menuutilidades', { jid: 'any@s.whatsapp.net' }));
  await host.handleMessage(message('!menuutil', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /UTILIDADES/);
  assert.match(harness.client.sends[1][1], /UTILIDADES/);
});

test('!menudono lista os comandos do dono', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menudono', { jid: OWNER }));

  assert.match(harness.client.sends[0][1], /DONO/);
  assert.match(harness.client.sends[0][1], /!plugins/);
  assert.match(harness.client.sends[0][1], /!config/);
});

test('!menusist não existe mais e sugere o menu', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menusist', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /Não tem nada em \*sist\*/);
  assert.match(harness.client.sends[0][1], /MENU PRINCIPAL/);
});

test('!help menuutils ensina o atalho do submenu', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!help menuutils', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /!menuutils/);
  assert.match(harness.client.sends[0][1], /Utilidades/);
  assert.match(harness.client.sends[0][1], /!menuutilidades/);
});

test('!menuxxx desconhecido sugere o menu', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!menuxxx', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /Não tem nada em \*xxx\*/);
  assert.match(harness.client.sends[0][1], /MENU PRINCIPAL/);
});

test('!menu é nome reservado para plugins', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'menu', async run() {} });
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

test('!ajuda funciona como alias do !help', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!ajuda', { jid: 'any@s.whatsapp.net' }));
  await host.handleMessage(message('!ajuda ping', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /!help <comando>/);
  assert.match(harness.client.sends[1][1], /📖 \*!ping\*/);
});

test('!help detalha o tutorial passado pelo plugin', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'eco',
      description: 'Repete o texto.',
      tutorial: 'Envie {prefix}eco seguido do texto. O bot devolve igual.',
      menu: 'utilidades',
      usage: '{prefix}eco <texto>',
      examples: ['{prefix}eco oi'],
      args: [{ name: 'texto', required: true, rest: true }],
      async run({ args, reply }) { await reply(args.texto); },
    });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['eco', { manifest: manifest('eco'), code }]],
  });

  await host.handleMessage(message('!help eco', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /Repete o texto/);
  assert.match(harness.client.sends[0][1], /O bot devolve igual/);
  assert.match(harness.client.sends[0][1], /Envie !eco seguido do texto/);
  assert.match(harness.client.sends[0][1], /Como usar/);
  assert.match(harness.client.sends[0][1], /!eco <texto>/);
  assert.match(harness.client.sends[0][1], /O que informar/);
  assert.match(harness.client.sends[0][1], /aceita várias palavras/);
  assert.match(harness.client.sends[0][1], /!eco oi/);
  assert.doesNotMatch(harness.client.sends[0][1], /\{prefix\}/);
});

test('erro de uso troca {prefix} pelo prefixo atual', async (t) => {
  const code = `
export default {
  async setup(ctx) {
    ctx.commands.register({
      name: 'eco',
      description: 'Repete o texto.',
      menu: 'utilidades',
      usage: '{prefix}eco <texto>',
      args: [{ name: 'texto', required: true, rest: true }],
      async run({ args, reply }) { await reply(args.texto); },
    });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [['eco', { manifest: manifest('eco'), code }]],
  });

  await host.handleMessage(message('!eco', { jid: 'any@s.whatsapp.net' }));

  assert.match(harness.client.sends[0][1], /📖 Uso: `!eco <texto>`/);
  assert.doesNotMatch(harness.client.sends[0][1], /\{prefix\}/);
});

test('cooldown com reply avisa o tempo restante', async (t) => {
  let clock = 1_000;
  const harness = await createPluginHarness();

  t.after(async () => {
    await harness.cleanup();
  });

  await writePlugin(harness, 'ping', {
    manifest: manifest('ping', { defaultConfig: { cooldownMs: 5_000 } }),
    code: PING_CODE,
  });

  const { openPluginDatabase: openDb } = await import('../../../src/internal/plugins/database.js');
  const db = openDb({ path: harness.dbPath });
  db.setSetting('cooldown_notice', 'reply');
  db.setSetting('owner_jids', OWNER);
  db.close();

  const host = createPluginHost({
    client: harness.client,
    config: {
      pluginsDir: harness.pluginsDir,
      pluginDbPath: harness.dbPath,
      pluginsEnabled: ['*'],
    },
    logger: harness.logger,
    now: () => clock,
  });

  t.after(async () => {
    await host.stop();
  });

  await host.start();

  await host.handleMessage(message('!ping'));
  await host.handleMessage(message('!ping'));

  assert.match(harness.client.sends[1][1], /Espere 5s/);
});

test('reload recarrega o código sem restart', async (t) => {
  const harness = await createPluginHarness();
  t.after(() => harness.cleanup());

  await writePlugin(harness, 'ping', { manifest: manifest('ping'), code: PING_CODE });

  const host = createPluginHost({
    client: harness.client,
    config: { pluginsDir: harness.pluginsDir, pluginDbPath: harness.dbPath, pluginsEnabled: ['*'], ownerJids: [OWNER] },
    logger: harness.logger,
  });
  t.after(() => host.stop());
  await host.start();

  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.at(-1)[1], 'pong');

  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await writeFile(join(harness.pluginsDir, 'ping', 'index.js'), `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'ping', async run({ reply }) { await reply('pong2'); } });
  },
};
`);

  await host.reloadPlugin('ping');
  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.at(-1)[1], 'pong2');

  await host.handleMessage(message('!plugins reload ping', { jid: OWNER }));
  assert.match(harness.client.sends.at(-1)[1], /recarregado/);
});

test('enable/disable liga e desliga o plugin', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
    config: { pluginsDisabled: ['ping'] },
  });

  assert.equal(host.getPlugin('ping').status, 'disabled');

  await host.handleMessage(message('!plugins enable ping', { jid: OWNER }));
  assert.match(harness.client.sends.at(-1)[1], /habilitado/);
  assert.equal(host.getPlugin('ping').status, 'loaded');

  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.at(-1)[1], 'pong');

  await host.handleMessage(message('!plugins disable ping', { jid: OWNER }));
  assert.match(harness.client.sends.at(-1)[1], /desabilitado/);
  assert.equal(host.getPlugin('ping').status, 'disabled');

  const count = harness.client.sends.length;
  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, count);
});

test('group on/off restringe o plugin ao grupo atual', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  const group = { jid: 'grupo@g.us', participant: '5511@s.whatsapp.net' };

  await host.handleMessage(message('!plugins group ping off', { jid: 'grupo@g.us', participant: OWNER }));
  assert.match(harness.client.sends.at(-1)[1], /desativado neste grupo/);

  await host.handleMessage(message('!ping', group));
  const afterOff = harness.client.sends.length;
  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.length, afterOff + 1);

  await host.handleMessage(message('!plugins group ping on', { jid: 'grupo@g.us', participant: OWNER }));
  await host.handleMessage(message('!ping', group));
  assert.equal(harness.client.sends.at(-1)[1], 'pong');
});

test('group fora de grupo orienta a usar no grupo', async (t) => {
  const { harness, host } = await startHost(t, {
    plugins: [['ping', { manifest: manifest('ping'), code: PING_CODE }]],
  });

  await host.handleMessage(message('!plugins group ping off', { jid: OWNER }));
  assert.match(harness.client.sends.at(-1)[1], /dentro do grupo/);
});

test('breaker pausa o plugin após falhas repetidas', async (t) => {  const bad = `
export default {
  async setup(ctx) {
    ctx.commands.register({ name: 'boom', async run() { throw new Error('sempre falha'); } });
  },
};
`;
  const { harness, host } = await startHost(t, {
    plugins: [
      ['bad', { manifest: manifest('bad'), code: bad }],
      ['ping', { manifest: manifest('ping'), code: PING_CODE }],
    ],
  });

  for (let i = 0; i < 5; i++) {
    await host.handleMessage(message('!boom'));
  }

  assert.equal(host.getPlugin('bad').status, 'paused');

  const count = harness.client.sends.length;
  await host.handleMessage(message('!boom'));
  assert.equal(harness.client.sends.length, count);

  await host.handleMessage(message('!ping'));
  assert.equal(harness.client.sends.at(-1)[1], 'pong');
});

test('!config set menu_media salva foto e !menu envia a imagem', async (t) => {
  const { harness, host } = await startHost(t, { plugins: [] });
  const downloads = [];

  harness.client.message.downloadBytes = async (source, options) => {
    downloads.push({ source, options });
    return new Uint8Array([1, 2, 3, 4]);
  };

  await host.handleMessage(mediaMessage('imageMessage', { mimetype: 'image/png' }));

  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].options.maxBytes, 16 * 1024 * 1024 + 1);
  assert.match(harness.client.sends.at(-1)[1], /Mídia do menu salva/);

  harness.client.sends.length = 0;

  const event = message('!menu', { jid: '5511888888888@s.whatsapp.net' });

  await host.handleMessage(event);

  const [jid, content, options] = harness.client.sends.at(-1);

  assert.equal(jid, event.key.remoteJid);
  assert.equal(content.type, 'image');
  assert.equal(content.mimetype, 'image/png');
  assert.deepEqual(content.media, new Uint8Array([1, 2, 3, 4]));
  assert.match(content.caption, /MENU PRINCIPAL/);
  assert.deepEqual(options, {
    quote: event,
    mentions: ['5511888888888@s.whatsapp.net'],
  });

  harness.client.sends.length = 0;

  await host.handleMessage(message('!config unset menu_media', { jid: OWNER }));
  harness.client.sends.length = 0;

  await host.handleMessage(message('!menu'));

  assert.equal(typeof harness.client.sends.at(-1)[1], 'string');
  assert.match(harness.client.sends.at(-1)[1], /MENU PRINCIPAL/);
});

test('!config set menu_media salva vídeo e !menu envia como GIF', async (t) => {
  const { harness, host } = await startHost(t, { plugins: [] });

  harness.client.message.downloadBytes = async () => new Uint8Array([7, 7]);

  await host.handleMessage(mediaMessage('videoMessage', { mimetype: 'video/mp4' }));

  harness.client.sends.length = 0;

  await host.handleMessage(message('!menu'));

  const content = harness.client.sends.at(-1)[1];

  assert.equal(content.type, 'video');
  assert.equal(content.mimetype, 'video/mp4');
  assert.equal(content.gifPlayback, true);
  assert.match(content.caption, /MENU PRINCIPAL/);
});