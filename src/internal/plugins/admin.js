import { isOwner } from './permissions.js';
import { findMenuMediaSource, formatBytes, MENU_MEDIA_MAX_BYTES } from './menu-media.js';
import { DEFAULT_SETTINGS, MENU_MEDIA_FIELD, SETTING_FIELDS, SETTING_META, SettingsError, normalizeOwnerJid } from './settings.js';
import { bold, code, plural, title } from './ui.js';
import { parsePluginSource } from '../update/forge.js';

const ICONS = Object.freeze({
  started: '✅',
  loaded: '✅',
  disabled: '⏸️',
  paused: '⏸️',
  failed: '❌',
  stopped: '⚪',
});

const UNKNOWN_COMMAND_LABELS = Object.freeze({
  ignore: 'ignorar',
  reply: 'responder',
});

function icon(status) {
  return ICONS[status] ?? '⚪';
}

const STATUS_LABELS = Object.freeze({
  started: 'em execução',
  loaded: 'carregado',
  disabled: 'desligado',
  paused: 'pausado',
  failed: 'com erro',
  stopped: 'parado',
});

function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

function summarize(plugin) {
  const parts = [plural(plugin.commandCount, 'comando', 'comandos')];

  if (plugin.eventCount > 0) parts.push(plural(plugin.eventCount, 'evento', 'eventos'));

  return parts.join(' · ');
}

function formatList(plugins, prefix) {
  if (plugins.length === 0) return '🔌 Nenhum plugin carregado.';

  const lines = [title('🔌', `Plugins (${plugins.length})`), ''];

  for (const plugin of plugins) {
    lines.push(`${icon(plugin.status)} *${plugin.id}* v${plugin.version}`);
    lines.push(`   _${statusLabel(plugin.status)}_ · ${summarize(plugin)}`);
  }

  lines.push('', `Para ver detalhes: *${prefix}plugins status <id>*`);
  lines.push(`Precisa de ajuda? Envie *${prefix}plugins help <opção>*.`);

  return lines.join('\n');
}

function formatStatus(plugin) {
  const lines = [
    `🔌 *${plugin.id}*`,
    `_Versão ${plugin.version}_`,
    '',
    `• *Estado:* ${statusLabel(plugin.status)}`,
    `• *Comandos:* ${plugin.commandCount}`,
    `• *Eventos:* ${plugin.eventCount}`,
  ];

  if (plugin.enabled) {
    lines.push('• *Ligado:* sim');
  } else {
    lines.push('• *Ligado:* não');
  }

  lines.push(`• *Último erro:* ${plugin.error ?? 'nenhum 🎉'}`);

  return lines.join('\n');
}

function formatCommands(entries, prefix, pluginId) {
  if (entries.length === 0) {
    return pluginId
      ? `🔍 *${pluginId}* ainda não tem comandos.`
      : '🔍 Nenhum comando registrado ainda.';
  }

  const sorted = [...entries].sort(
    (a, b) => a.pluginId.localeCompare(b.pluginId) || a.name.localeCompare(b.name),
  );

  const heading = pluginId
    ? title('⌨️', `Comandos de ${pluginId}`)
    : title('⌨️', `Comandos (${entries.length})`);
  const lines = [heading, ''];
  let current = null;

  for (const entry of sorted) {
    if (!pluginId && entry.pluginId !== current) {
      current = entry.pluginId;
      lines.push(bold(current));
    }

    lines.push(`• ${code(prefix + entry.name)} — ${entry.description || 'Sem descrição.'}`);
  }

  lines.push('', `Ver tutorial: ${code(`${prefix}help <comando>`)}`);

  return lines.join('\n');
}

function pluginsHelp(prefix) {
  return [
    '📖 *Comandos do admin*',
    '',
    `• *${prefix}plugins list* (ls) — lista os plugins`,
    `• *${prefix}plugins status <id>* (info, st) — detalhes de um plugin`,
    `• *${prefix}plugins commands [id]* (cmds) — lista os comandos`,
    `• *${prefix}plugins config <id> [chave] [valor]* — config de um plugin`,
    `• *${prefix}plugins enable|disable <id>* — liga/desliga um plugin`,
    `• *${prefix}plugins reload <id>|all* — recarrega`,
    `• *${prefix}plugins updates* (outdated) — vê quais plugins têm versão nova`,
    `• *${prefix}plugins update <id>|all* (up) — atualiza plugins`,
    `• *${prefix}plugins source <id> [url]* — vê/define a fonte de atualização`,
    `• *${prefix}plugins repo [list]* (repos) — repositórios de plugins`,
    `• *${prefix}plugins repo add <url> [nome]* — adiciona um repositório`,
    `• *${prefix}plugins repo remove <nome>* — remove um repositório`,
    `• *${prefix}plugins repo sync <nome|all>* — puxa os plugins do repositório`,
    `• *${prefix}plugins group <id> on|off* — plugin no grupo atual`,
    `• *${prefix}plugins group list [id]* — estado por grupo`,
    `• *${prefix}plugins help [opção]* — tutorial de cada opção`,
    '',
    `Não entendeu uma opção? Envie *${prefix}plugins help <opção>* (ex.: *${prefix}plugins help config*).`,
  ].join('\n');
}

const PLUGIN_SUBCOMMAND_ALIASES = Object.freeze({
  ls: 'list',
  info: 'status',
  st: 'status',
  cmds: 'commands',
  cfg: 'config',
  outdated: 'updates',
  up: 'update',
  origem: 'source',
  repos: 'repo',
  repository: 'repo',
  repositorio: 'repo',
});

const PLUGIN_TUTORIALS = Object.freeze({
  list: Object.freeze({
    title: 'Ver os plugins',
    body: 'Mostra todos os plugins instalados, se cada um está ligado e quantos comandos ele tem. É o raio-x do bot.',
    usage: 'plugins list',
  }),
  status: Object.freeze({
    title: 'Ver os detalhes de um plugin',
    body: 'Mostra se o plugin está funcionando, quantos comandos e eventos ele tem, e o último erro (se houver). Use quando algo não estiver respondendo.',
    usage: 'plugins status <id>',
    example: 'plugins status ping',
  }),
  commands: Object.freeze({
    title: 'Ver os comandos',
    body: 'Lista os comandos que os plugins criaram. Se você informar o nome de um plugin, mostra só os dele.',
    usage: 'plugins commands [id]',
    example: 'plugins commands ping',
  }),
  config: Object.freeze({
    title: 'Mudar a configuração de um plugin',
    body: 'Cada plugin tem suas próprias opções (como tempo de espera ou mensagens). Sem nada depois do nome, mostra os valores atuais. Para trocar, informe a opção e o valor novo.',
    usage: 'plugins config <id> [opção] [valor]',
    example: 'plugins config ping cooldownMs 2000',
  }),
  enable: Object.freeze({
    title: 'Ligar um plugin',
    body: 'Liga um plugin que estava desligado. Ele volta a responder na hora, sem reiniciar o bot.',
    usage: 'plugins enable <id>',
    example: 'plugins enable ping',
  }),
  disable: Object.freeze({
    title: 'Desligar um plugin',
    body: 'Desliga um plugin sem apagar nada dele. Ele para de responder até você ligar de novo.',
    usage: 'plugins disable <id>',
    example: 'plugins disable ping',
  }),
  reload: Object.freeze({
    title: 'Recarregar um plugin',
    body: 'Lê o código do plugin de novo. Use "all" para recarregar todos de uma vez.',
    usage: 'plugins reload <id>',
    example: 'plugins reload ping',
  }),
  updates: Object.freeze({
    title: 'Ver atualizações dos plugins',
    body: 'Consulta o GitHub ou GitLab de cada plugin que declara uma fonte e mostra quais têm versão nova. Plugins sem fonte são ignorados. Os plugins oficiais ficam em github.com/hiudyy/yui-plugins.',
    usage: 'plugins updates',
  }),
  update: Object.freeze({
    title: 'Atualizar um plugin',
    body: 'Baixa a versão nova, espera os comandos em execução, troca a pasta e recarrega sem reiniciar o bot. Se o plugin novo falhar ao carregar, a versão anterior volta sozinha. Use "all" para todos.',
    usage: 'plugins update <id>|all',
    example: 'plugins update ping',
  }),
  source: Object.freeze({
    title: 'Configurar a fonte de um plugin',
    body: 'Define de onde o plugin é atualizado. Aceita link do GitHub ou GitLab. Para monorepos com vários plugins, use #path=subpasta (e opcionalmente #ref=branch). Use "oficial" para apontar direto ao repositório mantido pelo autor.',
    usage: 'plugins source <id> <url|oficial>',
    example: 'plugins source ping oficial',
  }),
  repo: Object.freeze({
    title: 'Gerenciar repositórios de plugins',
    body: 'Um repositório inteiro pode ser cadastrado uma vez e sincronizado: o bot baixa o repo, encontra todos os plugin.json e instala/atualiza cada plugin. O repositório "oficial" já existe e não precisa de link. Depois de sincronizar, cada plugin pode ser atualizado isolado com !plugins update <id> ou tudo com !plugins update all.',
    usage: 'plugins repo <list|add|remove|sync> ...',
    example: 'plugins repo sync oficial',
  }),
  group: Object.freeze({
    title: 'Ligar ou desligar num grupo',
    body: 'Escolhe se o plugin funciona neste grupo. Atenção: esse comando só funciona enviado dentro do grupo que você quer configurar.',
    usage: 'plugins group <id> on|off',
    example: 'plugins group ping off',
  }),
  help: Object.freeze({
    title: 'Aprender as opções',
    body: 'Mostra o passo a passo de cada opção do !plugins. É esta mensagem que você está lendo.',
    usage: 'plugins help <opção>',
    example: 'plugins help config',
  }),
});

function ownerTransferHint(prefix) {
  return [
    `Para trocar de dono, use *${prefix}config transfer*.`,
    '',
    'O bot gera um código: a pessoa confirma no privado e o bot pega os dois códigos dela.',
  ].join('\n');
}

function formatInvite(prefix, invite) {
  const lines = [
    '✅ *Convite criado!*',
    '',
    `Código: ${code(invite.code)}`,
  ];

  if (invite.label) {
    lines.push(`Para: ${invite.label}`);
  }

  lines.push(
    '',
    'Passe esse código para a pessoa. Ela precisa me chamar no privado e enviar:',
    code(`${prefix}config claim ${invite.code}`),
    '',
    'Quando ela confirmar, a posse passa para ela. O código vale por 24 horas. Para cancelar, envie:',
    code(`${prefix}config transfer cancel`),
  );

  return lines.join('\n');
}

function formatPending(prefix, invite) {
  return [
    `Há um convite pendente${invite.label ? ` para ${invite.label}` : ''}. Código:`,
    code(invite.code),
    '',
    `A pessoa precisa me chamar no privado e enviar *${prefix}config claim ${invite.code}*.`,
    `Para cancelar, envie *${prefix}config transfer cancel*.`,
  ].join('\n');
}

function formatPluginTutorial(prefix, subcommand) {
  const canonical = PLUGIN_SUBCOMMAND_ALIASES[subcommand] ?? subcommand;
  const tutorial = PLUGIN_TUTORIALS[canonical];

  if (!tutorial) return null;

  const lines = [`🔌 *${tutorial.title}*`, '', tutorial.body, '', `Como usar: ${code(prefix + tutorial.usage)}`];

  if (tutorial.example && tutorial.example !== tutorial.usage) {
    lines.push(`Exemplo: ${code(prefix + tutorial.example)}`);
  }

  return lines.join('\n');
}

function formatGroupStates(targets) {
  const lines = ['👥 *Plugins por grupo*', ''];

  for (const { pluginId, states } of targets) {
    if (states.length === 0) {
      lines.push(`• *${pluginId}:* ativo em todos os grupos`);
    } else {
      for (const state of states) {
        lines.push(`• *${pluginId}* em \`${state.groupJid}\`: ${state.enabled ? 'on' : 'off'}`);
      }
    }
  }

  return lines.join('\n');
}

function formatPluginUpdates(results, prefix) {
  const lines = ['🔌 *Atualizações de plugins*', ''];
  const configured = results.filter((item) => !item.skipped);

  if (configured.length === 0) {
    lines.push('Nenhum plugin declara uma fonte de atualização.');
    lines.push('', `Configure com *${prefix}plugins source <id> <url do GitHub ou GitLab>*.`);
    return lines.join('\n');
  }

  for (const item of results) {
    if (item.skipped) continue;

    if (item.error) {
      lines.push(`• *${item.id}* — ⚠️ ${item.reason}`);
      continue;
    }

    if (item.upToDate) {
      lines.push(`• *${item.id}* — já atualizado (${item.current}) ✅`);
      continue;
    }

    lines.push(`• *${item.id}:* ${item.current} → *${item.remote}* 🆕`);

    const note = typeof item.notes === 'string' ? item.notes.split('\n')[0].slice(0, 140) : '';

    if (note) lines.push(`  _${note}_`);
  }

  const available = results.filter((item) => !item.skipped && !item.error && !item.upToDate);

  if (available.length > 0) {
    lines.push(
      '',
      `Para atualizar um plugin: *${prefix}plugins update <id>*`,
      `Para atualizar todos: *${prefix}plugins update all*`,
    );
  }

  return lines.join('\n');
}

function formatPluginUpdateInfo(info) {
  if (!info) return null;

  const lines = [
    `🔗 *Fonte de ${info.id}*`,
    '',
    `• *URL:* ${code(info.source)}`,
    `• *Forja:* ${info.forge ?? '?'}`,
    `• *Repositório:* ${code(info.projectPath ?? '?')}`,
    `• *Ref:* ${code(info.ref ?? 'main')}`,
  ];

  if (info.subdir) lines.push(`• *Subpasta:* ${code(info.subdir)}`);

  lines.push(`• *Versão local:* ${info.version}`);

  if (info.minHostVersion) lines.push(`• *Bot mínimo:* ${info.minHostVersion}`);
  if (info.installed?.sha) lines.push(`• *Último SHA:* ${code(String(info.installed.sha).slice(0, 7))}`);

  return lines.join('\n');
}

function formatPluginUpdateResult(result) {
  if (result.updated) {
    return `✅ Plugin *${result.id}* atualizado: ${result.from} → ${result.to}.`;
  }

  return `✅ Plugin *${result.id}* já está atualizado (${result.from}).`;
}

function formatRepositories(repositories, prefix) {
  const lines = ['📚 *Repositórios de plugins*', ''];

  if (repositories.length === 0) lines.push('_Nenhum repositório configurado._');

  for (const repository of repositories) {
    lines.push(`• *${repository.name}*${repository.official ? ' _(oficial)_' : ''}`);
    lines.push(`  ${code(repository.source)}`);
  }

  lines.push('', `Adicionar: *${prefix}plugins repo add <url> [nome]*`);
  lines.push(`Sincronizar: *${prefix}plugins repo sync <nome|all>*`);

  return lines.join('\n');
}

function formatRepositorySync(result) {
  const lines = [`📦 *${result.name}* · ${code(String(result.sha ?? '').slice(0, 7))}`];

  if (!Array.isArray(result.results) || result.results.length === 0) {
    lines.push('_Nenhum plugin encontrado nesse repositório._');
    return lines.join('\n');
  }

  for (const item of result.results) {
    if (item.error) {
      lines.push(`❌ *${item.id}*: ${item.reason}`);
      continue;
    }

    if (item.skipped) {
      lines.push(`⏸️ *${item.id}*: ${item.reason}`);
      continue;
    }

    if (item.upToDate) {
      lines.push(`✅ *${item.id}* já atualizado (${item.current})`);
      continue;
    }

    lines.push(
      item.isNew
        ? `🆕 *${item.id}* instalado (${item.to})`
        : `⬆️ *${item.id}*: ${item.from} → ${item.to}`,
    );
  }

  return lines.join('\n');
}

function maskValue(value, secret) {
  if (secret) return '••••••';
  if (value === undefined) return '_não definido_';
  if (typeof value === 'string') return code(value);
  return code(JSON.stringify(value));
}

function formatPluginConfig(pluginId, store) {
  const all = store.all();
  const schema = store.schema ?? {};
  const keys = Object.keys(all).sort();

  if (keys.length === 0) return `⚙️ *Config de ${pluginId}*\n\n_Nenhuma chave configurável._`;

  const lines = [`⚙️ *Config de ${pluginId}*`, ''];

  for (const key of keys) {
    const entry = schema[key];
    const shown = maskValue(all[key], entry?.secret === true);
    const def = entry ? ` (padrão: ${maskValue(entry.default, entry.secret === true)})` : '';

    lines.push(`• *${key}:* ${shown}${def}`);
  }

  return lines.join('\n');
}

function formatPluginConfigKey(pluginId, store, key) {
  const schema = store.schema ?? {};
  const entry = schema[key];
  const lines = [`⚙️ *Config ${pluginId}.${key}*`, '', `• *Atual:* ${maskValue(store.get(key), entry?.secret === true)}`];

  if (entry) {
    lines.push(`• *Tipo:* ${entry.type}`);
    lines.push(`• *Padrão:* ${maskValue(entry.default, entry.secret === true)}`);
    if (entry.choices) lines.push(`• *Opções:* ${entry.choices.map((c) => code(String(c))).join(', ')}`);
    if (entry.description) lines.push(`• *Descrição:* ${entry.description}`);
  }

  return lines.join('\n');
}

/**
 * Host-owned `!plugins` command. Owner-only and disabled when no owner is set.
 * `getOwnerJids` is read on every call so `!config` changes apply immediately.
 */
export function createAdminHandler({
  listPlugins,
  getPlugin,
  getOwnerJids = () => [],
  listCommands = () => [],
  getPluginConfig = () => null,
  reloadPlugin = null,
  enablePlugin = null,
  disablePlugin = null,
  setGroupState = null,
  listGroupStates = null,
  getPluginSource = null,
  setPluginSource = null,
  clearPluginSource = null,
  getPluginUpdateInfo = null,
  checkPluginUpdates = null,
  updatePlugin = null,
  listRepositories = null,
  getRepository = null,
  addRepository = null,
  removeRepository = null,
  resolveRepositorySource = null,
  syncRepository = null,
}) {
  function owners() {
    return getOwnerJids() ?? [];
  }

  function ownersConfigured() {
    return owners().length > 0;
  }

  function authorized(senderJids) {
    return isOwner(senderJids, owners());
  }

  async function run({ tokens = [], senderJid, senderJids, prefix = '!', chat = null, reply }) {
    const candidates = senderJids ?? senderJid;

    if (!ownersConfigured()) {
      return reply(
        [
          `🚫 O comando *${prefix}plugins* está desabilitado.`,
          '',
          `Envie *${prefix}config claim* no privado para definir o dono.`,
        ].join('\n'),
      );
    }

    if (!authorized(candidates)) {
      return reply('🚫 Apenas o dono pode usar este comando.');
    }

    const [rawSubcommand, id] = tokens;
    const subcommand = rawSubcommand ?? 'list';

    if (subcommand === 'list' || subcommand === 'ls') {
      return reply(formatList(listPlugins(), prefix));
    }

    if (subcommand === 'help') {
      if (!id) return reply(pluginsHelp(prefix));

      const tutorial = formatPluginTutorial(prefix, id.toLowerCase());

      if (tutorial) return reply(tutorial);

      return reply(`🤔 Não conheço a opção *${id}*.\n\n${pluginsHelp(prefix)}`);
    }

    if (subcommand === 'status' || subcommand === 'info' || subcommand === 'st') {
      if (!id) return reply(`⚠️ Uso: *${prefix}plugins status <id>*`);

      const plugin = getPlugin(id);

      if (!plugin) return reply(`🔍 Plugin não encontrado: *${id}*`);

      return reply(formatStatus(plugin));
    }

    if (subcommand === 'commands' || subcommand === 'cmds') {
      const entries = listCommands();

      if (id) {
        const plugin = getPlugin(id);

        if (!plugin) return reply(`🔍 Plugin não encontrado: *${id}*`);

        return reply(formatCommands(entries.filter((entry) => entry.pluginId === id), prefix, id));
      }

      return reply(formatCommands(entries, prefix, null));
    }

    if (subcommand === 'enable' || subcommand === 'disable') {
      if (!id) return reply(`⚠️ Uso: *${prefix}plugins ${subcommand} <id>*`);

      const plugin = getPlugin(id);

      if (!plugin && subcommand === 'disable') return reply(`🔍 Plugin não encontrado: *${id}*`);

      try {
        if (subcommand === 'enable') await enablePlugin?.(id);
        else await disablePlugin?.(id);
      } catch (error) {
        return reply(`❌ Falha ao ${subcommand === 'enable' ? 'habilitar' : 'desabilitar'} *${id}*: ${error.message}`);
      }

      return reply(
        subcommand === 'enable'
          ? `✅ Plugin *${id}* habilitado.`
          : `⏸️ Plugin *${id}* desabilitado.`,
      );
    }

    if (subcommand === 'reload') {
      if (!id) return reply(`⚠️ Uso: *${prefix}plugins reload <id>|all*`);

      try {
        if (id === 'all') {
          const ids = listPlugins().map((plugin) => plugin.id);

          for (const pluginId of ids) {
            await reloadPlugin?.(pluginId);
          }

          return reply(`✅ ${ids.length} plugin(s) recarregado(s).`);
        }

        await reloadPlugin?.(id);

        return reply(`✅ Plugin *${id}* recarregado.`);
      } catch (error) {
        return reply(`❌ Falha ao recarregar *${id}*: ${error.message}`);
      }
    }

    if (subcommand === 'updates' || subcommand === 'outdated') {
      if (typeof checkPluginUpdates !== 'function') {
        return reply('❌ Atualização de plugins indisponível neste bot.');
      }

      return reply(formatPluginUpdates(await checkPluginUpdates(), prefix));
    }

    if (subcommand === 'update' || subcommand === 'up') {
      if (!id) return reply(`⚠️ Uso: *${prefix}plugins update <id>|all*`);

      if (typeof updatePlugin !== 'function') {
        return reply('❌ Atualização de plugins indisponível neste bot.');
      }

      if (id !== 'all' && !getPlugin(id)) return reply(`🔍 Plugin não encontrado: *${id}*`);

      const ids = id === 'all'
        ? listPlugins().filter((plugin) => getPluginSource?.(plugin.id)).map((plugin) => plugin.id)
        : [id];

      if (ids.length === 0) {
        return reply(`ℹ️ Nenhum plugin tem fonte configurada. Use *${prefix}plugins source <id> <url>* primeiro.`);
      }

      const lines = [];

      for (const pluginId of ids) {
        try {
          lines.push(formatPluginUpdateResult(await updatePlugin(pluginId)));
        } catch (error) {
          lines.push(`❌ *${pluginId}*: ${error.message}`);
        }
      }

      return reply(lines.join('\n'));
    }

    if (subcommand === 'repo' || subcommand === 'repos' || subcommand === 'repository' || subcommand === 'repositorio') {
      const action = (id ?? 'list').toLowerCase();
      const rest = tokens.slice(2);

      if (action === 'list' || action === 'ls') {
        return reply(formatRepositories(listRepositories?.() ?? [], prefix));
      }

      if (action === 'add') {
        const source = rest[0];
        const name = rest[1];

        if (!source) return reply(`⚠️ Uso: *${prefix}plugins repo add <url> [nome]*`);

        try {
          const repository = addRepository?.({ source, name });

          return reply(
            [
              `✅ Repositório *${repository.name}* adicionado.`,
              code(repository.source),
              '',
              `Sincronize com *${prefix}plugins repo sync ${repository.name}*.`,
            ].join('\n'),
          );
        } catch (error) {
          return reply(`⚠️ ${error.message}`);
        }
      }

      if (action === 'remove' || action === 'rm' || action === 'delete') {
        const name = rest[0];

        if (!name) return reply(`⚠️ Uso: *${prefix}plugins repo remove <nome>*`);

        try {
          const removed = removeRepository?.(name);

          return reply(
            removed ? `🗑️ Repositório *${name}* removido.` : `🔍 Repositório não encontrado: *${name}*`,
          );
        } catch (error) {
          return reply(`⚠️ ${error.message}`);
        }
      }

      if (action === 'sync' || action === 'pull' || action === 'update') {
        if (typeof syncRepository !== 'function') {
          return reply('❌ Sincronização de repositórios indisponível neste bot.');
        }

        const target = rest[0] ?? 'all';
        const targets = target === 'all'
          ? (listRepositories?.() ?? [])
          : [getRepository?.(target)].filter(Boolean);

        if (targets.length === 0) return reply(`🔍 Repositório não encontrado: *${target}*`);

        await reply(`⏳ Sincronizando ${targets.map((repository) => `*${repository.name}*`).join(', ')}...`);

        const lines = [];

        for (const repository of targets) {
          try {
            lines.push(formatRepositorySync(await syncRepository(repository.name)));
          } catch (error) {
            lines.push(`❌ *${repository.name}*: ${error.message}`);
          }
        }

        return reply(lines.join('\n\n'));
      }

      return reply(`🤔 Opção desconhecida: *${action}*\n\n${pluginsHelp(prefix)}`);
    }

    if (subcommand === 'source' || subcommand === 'origem') {
      if (!id) return reply(`⚠️ Uso: *${prefix}plugins source <id> [url|clear]*`);

      const plugin = getPlugin(id);

      if (!plugin) return reply(`🔍 Plugin não encontrado: *${id}*`);

      const value = tokens.slice(2).join(' ').trim();

      if (value === '') {
        const current = getPluginSource?.(id) ?? null;

        if (!current) {
          return reply(
            `🔗 *${id}* não tem fonte de atualização.\n\nConfigure com *${prefix}plugins source ${id} <url do GitHub ou GitLab>*.`,
          );
        }

        return reply(formatPluginUpdateInfo(getPluginUpdateInfo?.(id)) ?? `🔗 *${id}*: ${code(current)}`);
      }

      if (value === 'clear' || value === '--clear') {
        clearPluginSource?.(id);
        return reply(`🗑️ Fonte de *${id}* removida.`);
      }

      if (value.toLowerCase() === 'oficial' || value.toLowerCase() === 'official') {
        const resolved = resolveRepositorySource?.('oficial', id);

        if (!resolved) {
          return reply(
            `⚠️ Não achei *${id}* no repositório oficial. Rode *${prefix}plugins repo sync oficial* primeiro.`,
          );
        }

        setPluginSource?.(id, resolved);

        return reply(
          [
            `✅ Fonte de *${id}* definida para o oficial:`,
            code(resolved),
            '',
            `Envie *${prefix}plugins updates* para verificar.`,
          ].join('\n'),
        );
      }

      try {
        parsePluginSource(value);
      } catch (error) {
        return reply(`⚠️ ${error.message}`);
      }

      setPluginSource?.(id, value);

      return reply(
        [
          `✅ Fonte de *${id}* definida:`,
          code(value),
          '',
          `Envie *${prefix}plugins updates* para verificar.`,
        ].join('\n'),
      );
    }

    if (subcommand === 'group') {
      if (id === 'list' || !id) {
        const targets = (id === 'list' && tokens[2]
          ? [tokens[2]]
          : listPlugins().map((plugin) => plugin.id)
        ).map((pluginId) => ({
          pluginId,
          states: listGroupStates?.(pluginId) ?? [],
        }));

        return reply(formatGroupStates(targets));
      }

      const action = tokens[2];

      if (action !== 'on' && action !== 'off') {
        return reply(`⚠️ Uso: *${prefix}plugins group <id> on|off*`);
      }

      if (!chat?.isGroup) {
        return reply('ℹ️ Use esse comando dentro do grupo que você quer configurar.');
      }

      const plugin = getPlugin(id);

      if (!plugin) return reply(`🔍 Plugin não encontrado: *${id}*`);

      setGroupState?.(id, chat.jid, action === 'on');

      return reply(`✅ Plugin *${id}* ${action === 'on' ? 'ativado' : 'desativado'} neste grupo.`);
    }

    if (subcommand === 'config' || subcommand === 'cfg') {
      const [configId, key, ...valueTokens] = tokens.slice(1);

      if (!configId) return reply(`⚠️ Uso: *${prefix}plugins config <id> [chave] [valor|--reset]*`);

      const plugin = getPlugin(configId);

      if (!plugin) return reply(`🔍 Plugin não encontrado: *${configId}*`);

      const store = getPluginConfig(configId);

      if (!store) return reply(`🔍 Plugin *${configId}* não tem configuração carregada.`);

      if (!key) return reply(`${formatPluginConfig(configId, store)}\n\nAltere com *${prefix}plugins config ${configId} <chave> <valor>*.`);

      if (valueTokens.length === 0) return reply(formatPluginConfigKey(configId, store, key));

      if (valueTokens.length === 1 && valueTokens[0] === '--reset') {
        store.reset(key);
        return reply(`${formatPluginConfig(configId, store)}\n\nChave *${key}* resetada.`);
      }

      try {
        store.set(key, valueTokens.join(' '));
      } catch (error) {
        return reply(`⚠️ ${error.message}`);
      }

      return reply(formatPluginConfig(configId, store));
    }

    return reply(`🤔 Subcomando desconhecido: *${subcommand}*\n\n${pluginsHelp(prefix)}`);
  }

  return Object.freeze({ run, ownersConfigured, authorized });
}

function formatValue(value) {
  if (value === null || value === undefined || value === '') return '_não definido_';
  return String(value);
}

function formatOwner(value) {
  if (!Array.isArray(value) || value.length === 0) return '_não definido_';
  return value.map((jid) => code(jid)).join(', ');
}

function formatMenuMedia(media) {
  if (!media) return '_não definido_';

  const label = media.type === 'image' ? 'foto' : 'vídeo';

  return `${label} (${formatBytes(media.size)})`;
}

function isDefaultValue(field, settings, media = null) {
  if (field === 'prefix') return settings.commandPrefix === DEFAULT_SETTINGS.commandPrefix;
  if (field === 'unknown_command') return settings.unknownCommand === DEFAULT_SETTINGS.unknownCommand;
  if (field === 'cooldown_notice') return settings.cooldownNotice === DEFAULT_SETTINGS.cooldownNotice;
  if (field === 'update_channel') return settings.updateChannel === DEFAULT_SETTINGS.updateChannel;
  if (field === 'update_mode') return settings.updateMode === DEFAULT_SETTINGS.updateMode;
  if (field === 'plugin_update_mode') {
    return settings.pluginUpdateMode === DEFAULT_SETTINGS.pluginUpdateMode;
  }
  if (field === 'owner') return (settings.ownerJids ?? []).length === 0;
  if (field === 'owner_name') return (settings.ownerName ?? null) === DEFAULT_SETTINGS.ownerName;
  if (field === 'bot_name') return settings.botName === DEFAULT_SETTINGS.botName;
  if (field === MENU_MEDIA_FIELD) return !media;
  return false;
}

function settingLine(field, settings, media = null) {
  const marker = isDefaultValue(field, settings, media) ? ' (padrão)' : '';

  if (field === 'prefix') return `• *Prefixo:* ${code(settings.commandPrefix)}${marker}`;
  if (field === 'unknown_command') {
    const label = UNKNOWN_COMMAND_LABELS[settings.unknownCommand] ?? settings.unknownCommand;
    return `• *Comando desconhecido:* ${label}${marker}`;
  }
  if (field === 'cooldown_notice') {
    const label = UNKNOWN_COMMAND_LABELS[settings.cooldownNotice] ?? settings.cooldownNotice;
    return `• *Aviso de cooldown:* ${label}${marker}`;
  }
  if (field === 'update_channel') return `• *Canal de update:* ${code(settings.updateChannel)}${marker}`;
  if (field === 'update_mode') return `• *Modo de update:* ${code(settings.updateMode)}${marker}`;
  if (field === 'plugin_update_mode') {
    return `• *Modo de update dos plugins:* ${code(settings.pluginUpdateMode ?? 'manual')}${marker}`;
  }
  if (field === 'owner') return `• *Dono:* ${formatOwner(settings.ownerJids)}`;
  if (field === 'owner_name') return `• *Nome do dono:* ${formatValue(settings.ownerName)}${marker}`;
  if (field === MENU_MEDIA_FIELD) return `• *Mídia do menu:* ${formatMenuMedia(media)}${marker}`;
  return `• *Nome do bot:* ${formatValue(settings.botName)}${marker}`;
}

function formatSettings(settings, media = null) {
  return [
    '⚙️ *Configuração do bot*',
    '',
    ...SETTING_FIELDS.map((field) => settingLine(field, settings, media)),
  ].join('\n');
}

function configHelp(prefix) {
  return [
    '⚙️ *Configuração do bot*',
    '',
    `• *${prefix}config* — mostra os valores atuais`,
    `• *${prefix}config get <chave>* — mostra um valor`,
    `• *${prefix}config set <chave> <valor>* — altera um valor`,
    `• *${prefix}config set menu_media* — define a foto/vídeo do menu (envie ou responda a mídia)`,
    `• *${prefix}config unset <chave>* — volta ao padrão`,
    `• *${prefix}config reset [chave]* — volta ao padrão (tudo sem chave)`,
    `• *${prefix}config whoami* — mostra sua identificação no WhatsApp`,
    `• *${prefix}config transfer <número>* — passa a posse para outro número`,
    `• *${prefix}config claim* — torna você o dono (só no privado, uma vez)`,
    '',
    `*Chaves:* ${SETTING_FIELDS.join(', ')}`,
    '',
    `Não entendeu algo? Envie *${prefix}config help <chave ou comando>* (ex.: *${prefix}config help prefix*).`,
  ].join('\n');
}

const CONFIG_TUTORIALS = Object.freeze({
  list: Object.freeze({
    title: 'Ver a configuração',
    body: 'Mostra os valores atuais do bot: prefixo, dono, nomes, avisos e mídia do menu. Valores com (padrão) são os originais.',
    usage: 'config',
  }),
  get: Object.freeze({
    title: 'Ver um valor',
    body: 'Mostra o valor de uma configuração sem mudar nada. Bom para conferir antes de alterar.',
    usage: 'config get <chave>',
    example: 'config get prefix',
  }),
  set: Object.freeze({
    title: 'Mudar um valor',
    body: 'Troca o valor de uma configuração na hora, sem reiniciar o bot. Se faltar o valor, o bot mostra a ajuda da chave.',
    usage: 'config set <chave> <valor>',
    example: 'config set prefix ?',
  }),
  unset: Object.freeze({
    title: 'Voltar ao padrão',
    body: 'Apaga a sua mudança e volta ao valor original daquela chave.',
    usage: 'config unset <chave>',
    example: 'config unset prefix',
  }),
  reset: Object.freeze({
    title: 'Voltar tudo ao padrão',
    body: 'Sem chave, volta todas as configurações ao original de uma vez (menos o dono, que nunca é apagado assim).',
    usage: 'config reset [chave]',
    example: 'config reset',
  }),
  whoami: Object.freeze({
    title: 'Ver sua identificação',
    body: 'Mostra seu número e códigos do WhatsApp. Útil para conferir qual conta o bot está vendo.',
    usage: 'config whoami',
  }),
  transfer: Object.freeze({
    title: 'Passar a posse',
    body: 'Cria um código de convite (vale 24 horas). Passe o código para a pessoa: ela me chama no privado e envia !config claim com o código para confirmar. Pode colocar um nome ou número junto para identificar.',
    usage: 'config transfer [nome ou número]',
    example: 'config transfer 5511999999999',
  }),
  claim: Object.freeze({
    title: 'Virar o dono',
    body: 'Serve para assumir o bot na primeira vez (só no privado) ou para confirmar um convite com o código que você recebeu.',
    usage: 'config claim [código]',
    example: 'config claim 482916',
  }),
  help: Object.freeze({
    title: 'Aprender as opções',
    body: 'Mostra o passo a passo de cada chave e comando do !config. É esta mensagem que você está lendo.',
    usage: 'config help <chave ou comando>',
    example: 'config help prefix',
  }),
});

function formatConfigTutorial(prefix, target) {
  const tutorial = CONFIG_TUTORIALS[target];

  if (!tutorial) return null;

  const lines = [`⚙️ *${tutorial.title}*`, '', tutorial.body, '', `Como usar: ${code(prefix + tutorial.usage)}`];

  if (tutorial.example && tutorial.example !== tutorial.usage) {
    lines.push(`Exemplo: ${code(prefix + tutorial.example)}`);
  }

  return lines.join('\n');
}

function menuMediaHelp(prefix) {
  return [
    '🖼️ *Mídia do menu*',
    '',
    'Envie uma *foto* ou um *vídeo* com a legenda abaixo, ou responda uma mídia com o comando:',
    code(`${prefix}config set menu_media`),
    '',
    '• A foto vira a imagem do menu.',
    '• O vídeo é enviado como GIF.',
    `• Limite: ${formatBytes(MENU_MEDIA_MAX_BYTES)}.`,
    '',
    `Para remover: ${code(`${prefix}config unset menu_media`)}`,
    `Para ver o que está salvo: ${code(`${prefix}config get menu_media`)}`,
  ].join('\n');
}

function displaySettingValue(field, settings, media = null) {
  if (field === 'owner') return formatOwner(settings.ownerJids);
  if (field === 'prefix') return code(settings.commandPrefix);
  if (field === 'unknown_command') {
    return UNKNOWN_COMMAND_LABELS[settings.unknownCommand] ?? settings.unknownCommand;
  }
  if (field === 'cooldown_notice') {
    return UNKNOWN_COMMAND_LABELS[settings.cooldownNotice] ?? settings.cooldownNotice;
  }
  if (field === 'update_channel') return code(settings.updateChannel);
  if (field === 'update_mode') return code(settings.updateMode);
  if (field === 'owner_name') return formatValue(settings.ownerName);
  if (field === MENU_MEDIA_FIELD) return formatMenuMedia(media);
  return formatValue(settings.botName);
}

function formatKeyTutorial(prefix, field, settings, media = null) {
  const meta = SETTING_META[field];

  if (!meta) return null;

  const marker = isDefaultValue(field, settings, media) ? ' (padrão)' : '';
  const changeLine = field === 'owner'
    ? `• *Para mudar:* ${code(`${prefix}config transfer <número>`)}`
    : field === MENU_MEDIA_FIELD
      ? `• *Para definir:* ${code(`${prefix}config set menu_media`)}`
      : `• *Para mudar:* ${code(`${prefix}config set ${field} <valor>`)}`;
  const exampleLine = field === 'owner'
    ? `Exemplo: ${code(`${prefix}config transfer 5511999999999`)}`
    : field === MENU_MEDIA_FIELD
      ? `Exemplo: envie ou responda uma foto/vídeo com ${code(`${prefix}config set menu_media`)}`
      : `Exemplo: ${code(meta.example.replace(/^!/, prefix))}`;
  const lines = [
    `⚙️ *${meta.label}*`,
    '',
    meta.description,
    meta.tip,
    '',
    `• *Valor atual:* ${displaySettingValue(field, settings, media)}${marker}`,
    `• *Regra:* ${meta.rule}`,
    changeLine,
    exampleLine,
  ];

  if (field === 'owner') {
    lines.push('', '⚠️ Atenção: depois de trocar, só o novo dono consegue usar os comandos.');
  }

  if (field === MENU_MEDIA_FIELD) {
    lines.push(`• *Para remover:* ${code(`${prefix}config unset menu_media`)}`);
  }

  return lines.join('\n');
}

function keyHelp(prefix, field) {
  const meta = SETTING_META[field];

  if (!meta) return configHelp(prefix);

  if (field === MENU_MEDIA_FIELD) return menuMediaHelp(prefix);

  return [
    `⚠️ Uso: *${prefix}config set ${field} <valor>*`,
    '',
    `*${meta.label}:* ${meta.description}`,
    `Exemplo: *${meta.example}*`,
    '',
    `Para saber mais: *${prefix}config help ${field}*`,
  ].join('\n');
}

function listHint(prefix) {
  return `\n\nAltere com *${prefix}config set <chave> <valor>*.`;
}

function formatSingle(field, settings, media = null) {
  return ['⚙️ *Configuração do bot*', '', settingLine(field, settings, media)].join('\n');
}

/**
 * `!config` command. Before an owner exists, only `claim` is allowed, and only
 * in a DM. Afterwards every action is owner-only.
 */
export function createSettingsAdmin({ settings, downloadMedia = null }) {
  function ownerOf(sender) {
    const { ownerJids } = settings.get();
    return isOwner([sender.jid, sender.altJid].filter(Boolean), ownerJids);
  }

  function senderLabel(sender) {
    const lines = ['👤 *Você*', '', `• *JID:* ${code(sender.jid)}`];

    lines.push(`• *JID alternativo:* ${sender.altJid ? code(sender.altJid) : '_não disponível_'}`);
    if (sender.displayName) lines.push(`• *Nome:* ${sender.displayName}`);

    return lines.join('\n');
  }

  function menuMediaMeta() {
    return typeof settings.getMenuMediaMeta === 'function' ? settings.getMenuMediaMeta() : null;
  }

  async function saveMenuMedia({ message, reply, prefix }) {
    const candidate = findMenuMediaSource(message);

    if (!candidate) return reply(menuMediaHelp(prefix));

    if (typeof downloadMedia !== 'function') {
      return reply('❌ Não consigo baixar mídia agora. Tente de novo mais tarde.');
    }

    let bytes;

    try {
      bytes = await downloadMedia(candidate.source, { maxBytes: MENU_MEDIA_MAX_BYTES + 1 });
    } catch {
      return reply(
        [
          '❌ Não consegui baixar essa mídia.',
          '',
          'Tente enviar a foto/vídeo diretamente com a legenda do comando:',
          code(`${prefix}config set menu_media`),
        ].join('\n'),
      );
    }

    if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
      return reply('❌ Não recebi os bytes dessa mídia. Tente enviar de novo.');
    }

    if (bytes.length > MENU_MEDIA_MAX_BYTES) {
      return reply(
        `⚠️ A mídia tem ${formatBytes(bytes.length)}. O limite é ${formatBytes(MENU_MEDIA_MAX_BYTES)}.`,
      );
    }

    try {
      settings.setMenuMedia({ type: candidate.type, data: bytes, mimetype: candidate.mimetype });
    } catch (error) {
      const text = error instanceof SettingsError ? error.message : 'Não consegui salvar essa mídia.';
      return reply(`⚠️ ${text}`);
    }

    const saved = menuMediaMeta();
    const kind = saved.type === 'image' ? 'foto' : 'vídeo';
    const mode = saved.type === 'video' ? ' (enviado como GIF)' : '';

    return reply(
      [
        '✅ *Mídia do menu salva!*',
        '',
        `• *Tipo:* ${kind}${mode}`,
        `• *Tamanho:* ${formatBytes(saved.size)}`,
        '',
        `Envie *${prefix}menu* para ver. Para remover: *${prefix}config unset menu_media*.`,
      ].join('\n'),
    );
  }

  async function run({ tokens = [], sender, chat, reply, message = null }) {
    const [subcommand, field, ...rest] = tokens;
    const { commandPrefix, ownerJids } = settings.get();

    function showConfig(current, prefix) {
      const pending = settings.getTransferPending();
      let text = formatSettings(current, menuMediaMeta());

      if (pending) {
        text += `\n• *Convite pendente:* código ${code(pending.code)}`;
      }

      text += listHint(prefix);

      if (pending) {
        text += `\nCancele com *${prefix}config transfer cancel*.`;
      }

      return text;
    }

    if (subcommand === 'claim') {
      if (chat.isGroup) {
        return reply(`ℹ️ O *claim* só funciona no privado.\nMande *${commandPrefix}config claim* na conversa comigo.`);
      }

      const pending = settings.getTransferPending();
      const submittedCode = (field ?? '').trim();

      if (ownerJids.length === 0 && !pending) {
        try {
          settings.claimOwner({
            jids: [sender.jid, sender.altJid].filter(Boolean),
            name: sender.displayName,
          });
        } catch (error) {
          const message = error instanceof SettingsError ? error.message : 'Falha ao definir o dono.';
          return reply(`🚫 ${message}`);
        }

        const claimed = settings.get();

        return reply(
          [
            '✅ *Dono definido!*',
            '',
            `• *Dono:* ${formatOwner(claimed.ownerJids)}`,
            `• *Nome:* ${formatValue(claimed.ownerName)}`,
          ].join('\n'),
        );
      }

      if (ownerJids.length === 0 && pending) {
        settings.clearTransferPending();

        try {
          settings.claimOwner({
            jids: [sender.jid, sender.altJid].filter(Boolean),
            name: sender.displayName,
          });
        } catch (error) {
          const message = error instanceof SettingsError ? error.message : 'Falha ao definir o dono.';
          return reply(`🚫 ${message}`);
        }

        const claimed = settings.get();

        return reply(
          [
            '✅ *Dono definido!*',
            '',
            `• *Dono:* ${formatOwner(claimed.ownerJids)}`,
            `• *Nome:* ${formatValue(claimed.ownerName)}`,
          ].join('\n'),
        );
      }

      if (!pending) {
        return reply(
          ownerOf(sender)
            ? 'ℹ️ Você já é o dono.'
            : [
              '🚫 O dono já foi definido.',
              '',
              'Se você foi convidado, peça o código para o dono e envie:',
              code(`${commandPrefix}config claim <código>`),
            ].join('\n'),
        );
      }

      if (ownerOf(sender)) {
        return reply(
          [
            'ℹ️ Você já é o dono.',
            '',
            `Há um convite pendente (código ${code(pending.code)}). Cancele com *${commandPrefix}config transfer cancel* se desistiu.`,
          ].join('\n'),
        );
      }

      if (submittedCode === '') {
        return reply(
          [
            'Existe um convite pendente. Peça o código para quem te convidou e envie:',
            code(`${commandPrefix}config claim <código>`),
          ].join('\n'),
        );
      }

      if (submittedCode !== pending.code) {
        return reply('🚫 Código inválido. Confira com quem te convidou e tente de novo.');
      }

      settings.transferOwner({ jids: [sender.jid, sender.altJid].filter(Boolean), name: sender.displayName });

      const claimed = settings.get();

      return reply(
        [
          '✅ *Posse transferida! Você agora é o dono.*',
          '',
          `• *Dono:* ${formatOwner(claimed.ownerJids)}`,
          `• *Nome:* ${formatValue(claimed.ownerName)}`,
        ].join('\n'),
      );
    }

    if (ownerJids.length === 0) {
      return reply(
        [
          '🚫 Nenhum dono configurado.',
          '',
          `Envie *${commandPrefix}config claim* no privado para assumir o bot.`,
        ].join('\n'),
      );
    }

    if (!ownerOf(sender)) {
      return reply('🚫 Apenas o dono pode usar este comando.');
    }

    if (!subcommand || subcommand === 'list') {
      return reply(showConfig(settings.get(), commandPrefix));
    }

    if (subcommand === 'help') {
      if (!field) return reply(configHelp(commandPrefix));

      const target = field.toLowerCase();
      const keyTutorial = formatKeyTutorial(commandPrefix, target, settings.get(), menuMediaMeta());

      if (keyTutorial) return reply(keyTutorial);

      const subTutorial = formatConfigTutorial(commandPrefix, target);

      if (subTutorial) return reply(subTutorial);

      return reply(`🤔 Não conheço *${field}*.\n\n${configHelp(commandPrefix)}`);
    }

    if (subcommand === 'whoami') {
      return reply(senderLabel(sender));
    }

    if (subcommand === 'transfer') {
      const sub = (field ?? '').toLowerCase();

      if (sub === 'cancel' || sub === 'cancelar') {
        if (!settings.getTransferPending()) return reply('ℹ️ Não há nenhum convite pendente.');

        settings.clearTransferPending();

        return reply('✅ Convite cancelado. O dono continua sendo você.');
      }

      if (!field) {
        const pending = settings.getTransferPending();

        if (pending) return reply(formatPending(commandPrefix, pending));

        const invite = settings.createTransferInvite(null);

        return reply(formatInvite(commandPrefix, invite));
      }

      let label = field.trim();

      try {
        label = normalizeOwnerJid(field);
      } catch {
        if (label.length > 64) {
          return reply('⚠️ Use um apelido curto ou um número (DDI+DDD+número).');
        }
      }

      const invite = settings.createTransferInvite(label);

      return reply(formatInvite(commandPrefix, invite));
    }

    if (subcommand === 'get') {
      if (!SETTING_FIELDS.includes(field)) {
        return reply(`⚠️ Uso: *${commandPrefix}config get <chave>*\n\n${configHelp(commandPrefix)}`);
      }

      return reply(`${formatSingle(field, settings.get(), menuMediaMeta())}${listHint(commandPrefix)}`);
    }

    if (subcommand === 'set') {
      if (field === 'owner') {
        return reply(ownerTransferHint(commandPrefix));
      }

      if (field === MENU_MEDIA_FIELD) {
        const action = rest.join(' ').trim().toLowerCase();

        if (['remove', 'remover', 'off', 'none', 'limpar', 'apagar'].includes(action)) {
          settings.unset(MENU_MEDIA_FIELD);

          const updated = settings.get();
          return reply(`✅ Mídia do menu removida. O menu voltou a ser texto.\n\n${showConfig(updated, updated.commandPrefix)}`);
        }

        return saveMenuMedia({ message, reply, prefix: commandPrefix });
      }

      const raw = rest.join(' ').trim();

      if (!SETTING_FIELDS.includes(field)) {
        return reply(`⚠️ Uso: *${commandPrefix}config set <chave> <valor>*\n\n${configHelp(commandPrefix)}`);
      }

      if (raw === '') return reply(keyHelp(commandPrefix, field));

      try {
        settings.set(field, raw);
      } catch (error) {
        const message = error instanceof SettingsError ? error.message : 'Valor inválido.';
        return reply(`⚠️ ${message}`);
      }

      const updated = settings.get();
      return reply(showConfig(updated, updated.commandPrefix));
    }

    if (subcommand === 'unset' || subcommand === 'reset') {
      if (!field) {
        if (subcommand === 'reset') {
          for (const name of SETTING_FIELDS) {
            if (name === 'owner') continue;
            settings.unset(name);
          }

          settings.clearTransferPending();

          const updated = settings.get();
          return reply(showConfig(updated, updated.commandPrefix));
        }

        return reply(`⚠️ Uso: *${commandPrefix}config unset <chave>*\n\n${configHelp(commandPrefix)}`);
      }

      if (!SETTING_FIELDS.includes(field)) {
        return reply(`⚠️ Uso: *${commandPrefix}config ${subcommand} <chave>*\n\n${configHelp(commandPrefix)}`);
      }

      const wasMedia = field === MENU_MEDIA_FIELD;

      settings.unset(field);

      const updated = settings.get();
      const prefix = updated.commandPrefix;
      const summary = showConfig(updated, prefix);

      if (wasMedia) return reply(`✅ Mídia do menu removida. O menu voltou a ser texto.\n\n${summary}`);

      return reply(summary);
    }

    return reply(`🤔 Subcomando desconhecido: *${subcommand}*\n\n${configHelp(commandPrefix)}`);
  }

  return Object.freeze({ run });
}
