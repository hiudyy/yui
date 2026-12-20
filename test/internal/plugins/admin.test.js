import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAdminHandler } from '../../../src/internal/plugins/admin.js';

function setup({
  plugins = [],
  commands = [],
  configs = {},
  ownerJids = ['owner@s.whatsapp.net'],
  calls = null,
  groupStates = {},
  pluginSources = {},
  updateInfo = {},
  checkPluginUpdates = null,
  updatePlugin = null,
  repositories = [{ name: 'oficial', source: 'https://github.com/hiudyy/yui-plugins', official: true }],
  repositorySource = {},
  syncResults = {},
} = {}) {
  const replies = [];
  const seen = calls ?? { reloaded: [], enabled: [], disabled: [], groups: [] };
  let repoList = [...repositories];
  const admin = createAdminHandler({
    listPlugins: () => plugins,
    getPlugin: (id) => plugins.find((p) => p.id === id) ?? null,
    getOwnerJids: () => ownerJids,
    listCommands: () => commands,
    getPluginConfig: (id) => configs[id] ?? null,
    reloadPlugin: async (id) => { seen.reloaded.push(id); },
    enablePlugin: async (id) => { seen.enabled.push(id); },
    disablePlugin: async (id) => { seen.disabled.push(id); },
    setGroupState: (pluginId, groupJid, enabled) => {
      seen.groups.push([pluginId, groupJid, enabled]);
    },
    listGroupStates: (pluginId) => groupStates[pluginId] ?? [],
    getPluginSource: (id) => pluginSources[id] ?? null,
    setPluginSource: (id, source) => {
      seen.sources = seen.sources ?? [];
      seen.sources.push([id, source]);
    },
    clearPluginSource: (id) => { seen.clearedSource = id; },
    getPluginUpdateInfo: (id) => updateInfo[id] ?? null,
    checkPluginUpdates,
    updatePlugin,
    listRepositories: () => repoList,
    getRepository: (name) => repoList.find((repo) => repo.name === name) ?? null,
    addRepository: ({ name, source }) => {
      const repository = { name: name ?? 'novo', source, official: false };
      repoList = [...repoList, repository];
      seen.repoAdded = repository;
      return repository;
    },
    removeRepository: (name) => {
      seen.repoRemoved = name;
      const exists = repoList.some((repo) => repo.name === name);
      repoList = repoList.filter((repo) => repo.name !== name);
      return exists;
    },
    resolveRepositorySource: (name, id) => repositorySource[`${name}:${id}`] ?? null,
    syncRepository: async (name) => {
      seen.synced = [...(seen.synced ?? []), name];
      return syncResults[name] ?? { name, sha: 'a'.repeat(40), results: [] };
    },
  });

  const reply = async (text) => {
    replies.push(text);
    return { id: 'reply' };
  };

  return { admin, replies, reply, seen };
}

const PING = Object.freeze({
  id: 'ping',
  version: '1.0.0',
  description: 'Ping',
  capabilities: Object.freeze([]),
  status: 'started',
  enabled: true,
  commandCount: 1,
  eventCount: 0,
  dir: '/plugins/ping',
  error: null,
});

const SOURCE = 'https://github.com/dono/repo#path=plugins/ping';

test('sem dono o comando responde desabilitado e sugere claim', async () => {
  const { admin, replies, reply } = setup({ ownerJids: [] });

  await admin.run({ tokens: ['list'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /desabilitado/);
  assert.match(replies[0], /!config claim/);
});

test('um não-dono é recusado', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['list'], senderJid: 'x@s.whatsapp.net', reply });

  assert.match(replies[0], /Apenas o dono/);
});

test('list mostra os plugins carregados', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['list'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Plugins \(1\)/);
  assert.match(replies[0], /ping/);
  assert.match(replies[0], /1 comando/);
});

test('list vazio informa que não há plugins', async () => {
  const { admin, replies, reply } = setup({ plugins: [] });

  await admin.run({ tokens: ['list'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Nenhum plugin/);
});

test('sem subcomando assume list', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: [], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Plugins \(1\)/);
});

test('status detalha o plugin', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['status', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /\*ping\*/);
  assert.match(replies[0], /Versão 1\.0\.0/);
  assert.match(replies[0], /\*Estado:\* em execução/);
  assert.match(replies[0], /\*Comandos:\* 1/);
  assert.match(replies[0], /\*Último erro:\* nenhum/);
});

test('status exige id e trata plugin inexistente', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['status'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['status', 'nope'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Uso: \*!plugins status/);
  assert.match(replies[1], /Plugin não encontrado/);
});

test('help e subcomando desconhecido', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['help'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['wat'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Comandos do admin/);
  assert.match(replies[0], /plugins help <opção>/);
  assert.match(replies[1], /desconhecido/);
});

test('help com opção mostra o tutorial', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['help', 'config'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Mudar a configuração de um plugin/);
  assert.match(replies[0], /Como usar: `!plugins config/);
  assert.match(replies[0], /cooldownMs 2000/);
});

test('help resolve alias de subcomando', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['help', 'ls'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Ver os plugins/);
});

test('help com opção desconhecida orienta', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['help', 'wat'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Não conheço a opção \*wat\*/);
  assert.match(replies[0], /Comandos do admin/);
});

test('info e st são aliases de status', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['info', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['st', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /\*ping\*/);
  assert.match(replies[1], /\*ping\*/);
});

test('commands lista comandos com plugin de origem', async () => {
  const commands = [
    { pluginId: 'ping', name: 'ping', description: 'Responde pong.' },
    { pluginId: 'ping', name: 'who', description: 'Mostra nomes.' },
  ];
  const { admin, replies, reply } = setup({ plugins: [PING], commands });

  await admin.run({ tokens: ['commands'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Comandos \(2\)/);
  assert.match(replies[0], /!ping/);
  assert.match(replies[0], /\*ping\*/);
});

test('commands filtra por plugin e trata inexistente', async () => {
  const commands = [{ pluginId: 'ping', name: 'ping', description: 'Pong.' }];
  const { admin, replies, reply } = setup({ plugins: [PING], commands });

  await admin.run({ tokens: ['commands', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['commands', 'nope'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Comandos de ping/);
  assert.match(replies[0], /Ver tutorial/);
  assert.match(replies[1], /Plugin não encontrado/);
});

test('cmds é alias de commands e ls de list', async () => {
  const commands = [{ pluginId: 'ping', name: 'ping', description: 'Pong.' }];
  const { admin, replies, reply } = setup({ plugins: [PING], commands });

  await admin.run({ tokens: ['cmds'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['ls'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Comandos \(1\)/);
  assert.match(replies[1], /Plugins \(1\)/);
});

function fakePluginConfig(initial = {}, schema = {}) {
  const overrides = new Map(Object.entries(initial));
  const defaults = Object.fromEntries(
    Object.entries(schema).map(([key, entry]) => [key, entry.default]),
  );

  return {
    schema,
    defaults,
    get: (key) => (overrides.has(key) ? overrides.get(key) : defaults[key]),
    all: () => ({ ...defaults, ...Object.fromEntries(overrides) }),
    set: (key, value) => {
      overrides.set(key, value);
      return value;
    },
    reset: (key) => {
      if (key === undefined) overrides.clear();
      else overrides.delete(key);
    },
  };
}

test('config lista chaves com padrão e mascara secret', async () => {
  const configs = {
    ping: fakePluginConfig({ mode: 'off' }, {
      cooldownMs: { type: 'number', default: 1000 },
      token: { type: 'string', default: 'abc', secret: true },
    }),
  };
  const { admin, replies, reply } = setup({ plugins: [PING], configs });

  await admin.run({ tokens: ['config', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Config de ping/);
  assert.match(replies[0], /cooldownMs/);
  assert.match(replies[0], /••••••/);
  assert.doesNotMatch(replies[0], /abc/);
});

test('config mostra, define e reseta uma chave', async () => {
  const configs = {
    ping: fakePluginConfig({}, { cooldownMs: { type: 'number', default: 1000 } }),
  };
  const { admin, replies, reply } = setup({ plugins: [PING], configs });

  await admin.run({ tokens: ['config', 'ping', 'cooldownMs'], senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[0], /Atual:/);

  await admin.run({ tokens: ['config', 'ping', 'cooldownMs', '2000'], senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[1], /2000/);

  await admin.run({ tokens: ['config', 'ping', 'cooldownMs', '--reset'], senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[2], /resetada/);
});

test('config exige id e plugin existente', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING], configs: {} });

  await admin.run({ tokens: ['config'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['config', 'nope'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Uso: \*!plugins config/);
  assert.match(replies[1], /Plugin não encontrado/);
});

test('enable/disable chamam o host e confirmam', async () => {
  const { admin, replies, reply, seen } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['enable', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['disable', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.deepEqual(seen.enabled, ['ping']);
  assert.deepEqual(seen.disabled, ['ping']);
  assert.match(replies[0], /habilitado/);
  assert.match(replies[1], /desabilitado/);
});

test('enable/disable exigem id', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['enable'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Uso: \*!plugins enable/);
});

test('reload único e all', async () => {
  const { admin, replies, reply, seen } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['reload', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['reload', 'all'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.deepEqual(seen.reloaded, ['ping', 'ping']);
  assert.match(replies[0], /recarregado/);
  assert.match(replies[1], /1 plugin\(s\) recarregado/);
});

test('reload falha com mensagem amigável', async () => {
  const replies = [];
  const admin = createAdminHandler({
    listPlugins: () => [PING],
    getPlugin: (id) => (id === 'ping' ? PING : null),
    getOwnerJids: () => ['owner@s.whatsapp.net'],
    reloadPlugin: async () => { throw new Error('quebrou'); },
  });
  const reply = async (text) => { replies.push(text); };

  await admin.run({ tokens: ['reload', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Falha ao recarregar/);
  assert.match(replies[0], /quebrou/);
});

test('group on/off configura o grupo atual', async () => {
  const { admin, replies, reply, seen } = setup({ plugins: [PING] });
  const chat = { jid: 'grupo@g.us', isGroup: true };

  await admin.run({ tokens: ['group', 'ping', 'on'], senderJid: 'owner@s.whatsapp.net', chat, reply });

  assert.deepEqual(seen.groups, [['ping', 'grupo@g.us', true]]);
  assert.match(replies[0], /ativado neste grupo/);
});

test('group fora de grupo orienta', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({
    tokens: ['group', 'ping', 'off'],
    senderJid: 'owner@s.whatsapp.net',
    chat: { jid: 'x@s.whatsapp.net', isGroup: false },
    reply,
  });

  assert.match(replies[0], /dentro do grupo/);
});

test('group list mostra estados', async () => {
  const { admin, replies, reply } = setup({
    plugins: [PING],
    groupStates: { ping: [{ groupJid: 'g@g.us', enabled: false }] },
  });

  await admin.run({ tokens: ['group', 'list'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Plugins por grupo/);
  assert.match(replies[0], /g@g\.us/);
  assert.match(replies[0], /off/);
});

test('group exige plugin e ação válida', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });
  const chat = { jid: 'g@g.us', isGroup: true };

  await admin.run({ tokens: ['group', 'nope', 'on'], senderJid: 'owner@s.whatsapp.net', chat, reply });
  await admin.run({ tokens: ['group', 'ping', 'x'], senderJid: 'owner@s.whatsapp.net', chat, reply });

  assert.match(replies[0], /Plugin não encontrado/);
  assert.match(replies[1], /Uso: \*!plugins group/);
});

test('updates mostra versões novas, atualizados e sem fonte', async () => {
  const { admin, replies, reply } = setup({
    plugins: [PING],
    checkPluginUpdates: async () => [
      { id: 'ping', upToDate: false, current: '1.0.0', remote: '1.2.0', notes: 'corrige latência' },
      { id: 'outro', upToDate: true, current: '2.0.0', remote: '2.0.0' },
      { id: 'sem-fonte', skipped: true, reason: 'sem source' },
      { id: 'quebrado', error: true, reason: 'HTTP 500' },
    ],
  });

  await admin.run({ tokens: ['updates'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Atualizações de plugins/);
  assert.match(replies[0], /ping:\* 1\.0\.0 → \*1\.2\.0\*/);
  assert.match(replies[0], /corrige latência/);
  assert.match(replies[0], /outro\* — já atualizado/);
  assert.match(replies[0], /quebrado\* — ⚠️ HTTP 500/);
  assert.match(replies[0], /plugins update all/);
});

test('updates sem fonte configurada ensina a configurar', async () => {
  const { admin, replies, reply } = setup({
    plugins: [PING],
    checkPluginUpdates: async () => [{ id: 'ping', skipped: true, reason: 'sem source' }],
  });

  await admin.run({ tokens: ['updates'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Nenhum plugin declara uma fonte/);
  assert.match(replies[0], /plugins source <id>/);
});

test('update atualiza um plugin e all, relatando falhas', async () => {
  const applied = [];
  let calls = 0;
  const { admin, replies, reply } = setup({
    plugins: [PING],
    pluginSources: { ping: SOURCE },
    updatePlugin: async (id) => {
      applied.push(id);
      calls += 1;

      return { updated: calls === 1, id, from: '1.0.0', to: '1.1.0' };
    },
  });

  await admin.run({ tokens: ['update', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['update', 'all'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.deepEqual(applied, ['ping', 'ping']);
  assert.match(replies[0], /atualizado: 1\.0\.0 → 1\.1\.0/);
  assert.match(replies[1], /já está atualizado/);
});

test('update all sem fontes configuradas orienta o dono', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING], updatePlugin: async () => ({}) });

  await admin.run({ tokens: ['update', 'all'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Nenhum plugin tem fonte configurada/);
});

test('update exige id e plugin existente', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING], updatePlugin: async () => ({}) });

  await admin.run({ tokens: ['update'], senderJid: 'owner@s.whatsapp.net', reply });
  await admin.run({ tokens: ['update', 'nope'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Uso: \*!plugins update/);
  assert.match(replies[1], /Plugin não encontrado/);
});

test('source mostra a fonte e ensina quando não há', async () => {
  const { admin, replies, reply } = setup({
    plugins: [PING],
    pluginSources: { ping: 'https://github.com/dono/repo#path=plugins/ping' },
    updateInfo: {
      ping: {
        id: 'ping',
        version: '1.0.0',
        source: 'https://github.com/dono/repo#path=plugins/ping',
        forge: 'github',
        projectPath: 'dono/repo',
        ref: 'main',
        subdir: 'plugins/ping',
        installed: { sha: 'abcdef1234567' },
      },
    },
  });

  await admin.run({ tokens: ['source', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Fonte de ping/);
  assert.match(replies[0], /github/);
  assert.match(replies[0], /dono\/repo/);
  assert.match(replies[0], /plugins\/ping/);

  const empty = setup({ plugins: [PING] });

  await empty.admin.run({ tokens: ['source', 'ping'], senderJid: 'owner@s.whatsapp.net', reply: empty.reply });

  assert.match(empty.replies[0], /não tem fonte/);
});

test('source define, valida e limpa a fonte', async () => {
  const { admin, replies, reply, seen } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['source', 'ping'], senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[0], /não tem fonte/);

  await admin.run({
    tokens: ['source', 'ping', 'https://github.com/dono/repo#path=plugins/ping'],
    senderJid: 'owner@s.whatsapp.net',
    reply,
  });

  assert.deepEqual(seen.sources, [['ping', 'https://github.com/dono/repo#path=plugins/ping']]);
  assert.match(replies[1], /Fonte de \*ping\* definida/);

  await admin.run({ tokens: ['source', 'ping', 'http://inseguro/x'], senderJid: 'owner@s.whatsapp.net', reply });
  assert.match(replies[2], /https/);

  await admin.run({ tokens: ['source', 'ping', 'clear'], senderJid: 'owner@s.whatsapp.net', reply });
  assert.equal(seen.clearedSource, 'ping');
  assert.match(replies[3], /removida/);
});

test('repo list mostra o oficial e os adicionados', async () => {
  const { admin, replies, reply } = setup({
    repositories: [
      { name: 'oficial', source: 'https://github.com/hiudyy/yui-plugins', official: true },
      { name: 'meu', source: 'https://github.com/owner/repo', official: false },
    ],
  });

  await admin.run({ tokens: ['repo'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Repositórios/);
  assert.match(replies[0], /\*oficial\*/);
  assert.match(replies[0], /hiudyy\/yui-plugins/);
  assert.match(replies[0], /\*meu\*/);
  assert.match(replies[0], /owner\/repo/);
});

test('repo add, sync e remove', async () => {
  const { admin, replies, reply, seen } = setup({
    syncResults: {
      oficial: {
        name: 'oficial',
        sha: 'a'.repeat(40),
        results: [{ id: 'ping', upToDate: true, current: '1.0.0' }],
      },
    },
  });

  await admin.run({
    tokens: ['repo', 'add', 'https://github.com/owner/repo', 'meu'],
    senderJid: 'owner@s.whatsapp.net',
    reply,
  });

  assert.equal(seen.repoAdded.name, 'meu');
  assert.equal(seen.repoAdded.source, 'https://github.com/owner/repo');
  assert.match(replies[0], /Repositório \*meu\* adicionado/);

  await admin.run({ tokens: ['repo', 'sync', 'oficial'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.deepEqual(seen.synced, ['oficial']);
  assert.match(replies[1], /Sincronizando/);
  assert.match(replies[2], /ping.*já atualizado/);

  await admin.run({ tokens: ['repo', 'remove', 'meu'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.equal(seen.repoRemoved, 'meu');
  assert.match(replies[3], /removido/);
});

test('repo add sem URL mostra o uso', async () => {
  const { admin, replies, reply } = setup();

  await admin.run({ tokens: ['repo', 'add'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /Uso:/);
});

test('source aceita "oficial"', async () => {
  const resolved = 'https://github.com/hiudyy/yui-plugins#path=plugins%2Fping&ref=main';
  const { admin, replies, reply, seen } = setup({
    plugins: [PING],
    repositorySource: { 'oficial:ping': resolved },
  });

  await admin.run({ tokens: ['source', 'ping', 'oficial'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.deepEqual(seen.sources, [['ping', resolved]]);
  assert.match(replies[0], /oficial/);
});

test('source oficial sem repositório sincronizado ensina o repo sync', async () => {
  const { admin, replies, reply } = setup({ plugins: [PING] });

  await admin.run({ tokens: ['source', 'ping', 'oficial'], senderJid: 'owner@s.whatsapp.net', reply });

  assert.match(replies[0], /repo sync oficial/);
});