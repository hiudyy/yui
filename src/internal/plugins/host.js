import { createAdminHandler, createSettingsAdmin } from './admin.js';
import { dirname, join } from 'node:path';
import { bindArguments, parseCommandText } from './command-parser.js';
import { createCommandRegistry } from './commands.js';
import { createBinaryResolver } from './binaries.js';
import { createCircuitBreaker } from './errors.js';
import { createHelpHandler } from './help.js';
import { createMenuHandler, menuMeta, menuTitle, SUBMENU_KEYS } from './menu.js';
import { loadPlugin, loadPlugins } from './loader.js';
import { MAX_TIMEOUT_MS } from './manifest.js';
import { createPluginConfig } from './plugin-config.js';
import { createPluginContext } from './context.js';
import { createPluginDatabase, openPluginDatabase } from './database.js';
import { createEventBus } from './events.js';
import { runPluginMigrations } from './migrations.js';
import { watchPlugins } from './watcher.js';
import { DEBUG_EVENT_NAMES, RAW_EVENT_NAMES, extractGroupJid, normalizeEvent } from './normalizer.js';
import { canRunCommand } from './permissions.js';
import { createScheduler } from './scheduler.js';
import { DEFAULT_SETTINGS, createSettingsStore } from './settings.js';
import { createUpdateCommand } from './update-command.js';
import { createPluginUpdateService } from './update-service.js';
import { createRepositoryStore } from './repositories.js';
import { formatPluginSource, parsePluginSource } from '../update/forge.js';
import { runWithTimeout } from './timeout.js';
import { applyPrefix, code } from './ui.js';
import { createWhatsAppFacade } from './whatsapp.js';
import { extractText, isIncomingMessage } from '../whatsapp/message-text.js';

const ADMIN_COMMAND = 'plugins';
const CONFIG_COMMAND = 'config';
const HELP_COMMAND = 'help';
const HELP_ALIAS = 'ajuda';
const MENU_COMMAND = 'menu';
const UPDATE_COMMAND = 'update';
const GROUP_SUFFIX = '@g.us';
const DEFAULT_UPDATE_CHECK_MS = 30 * 60_000;
const DEFAULT_UPDATE_INITIAL_MS = 2 * 60_000;

export const PLUGIN_STATUS = Object.freeze({
  disabled: 'disabled',
  loaded: 'loaded',
  started: 'started',
  failed: 'failed',
  paused: 'paused',
  stopped: 'stopped',
});

function toChat(jid) {
  return Object.freeze({ jid, isGroup: typeof jid === 'string' && jid.endsWith(GROUP_SUFFIX) });
}

function toSender(event, chat) {
  const jid = chat.isGroup ? event.key.participant ?? event.participant ?? '' : event.key.remoteJid;
  const altJid = chat.isGroup ? event.key.participantAlt : event.key.remoteJidAlt;

  return Object.freeze({
    jid,
    altJid: typeof altJid === 'string' ? altJid : undefined,
    phoneJid: typeof jid === 'string' ? jid.split('@')[0] : undefined,
    displayName: event.pushName ?? undefined,
  });
}

function scopeAllows(scope, isGroup) {
  if (scope === 'both') return true;
  return isGroup ? scope === 'group' : scope === 'dm';
}

function toPublic(record) {
  return Object.freeze({
    id: record.id,
    version: record.manifest?.version ?? '0.0.0',
    description: record.manifest?.description ?? '',
    capabilities: record.manifest?.capabilities ?? Object.freeze([]),
    source: record.manifest?.source ?? null,
    status: record.status,
    enabled: record.enabled,
    commandCount: record.commandCount,
    eventCount: record.eventCount,
    dir: record.dir,
    error: record.error ? record.error.message : null,
  });
}

/**
 * Owns plugin lifecycle and command dispatch.
 * Depends on an injected raw WhatsApp client and resolved config.
 */
export function createPluginHost({
  client,
  config = {},
  logger,
  now = Date.now,
  loadPluginsFn = loadPlugins,
  updater = null,
  requestRestart = null,
} = {}) {
  if (!client || typeof client !== 'object') {
    throw new TypeError('createPluginHost: client é obrigatório.');
  }

  const pluginsDir = config.pluginsDir;
  const dbPath = config.pluginDbPath;
  const binariesDir =
    config.pluginBinariesDir ?? (dbPath ? join(dirname(dbPath), 'binaries') : join(process.cwd(), 'data', 'binaries'));
  const binaries = createBinaryResolver({ cacheDir: binariesDir, logger });
  const strict = config.pluginsStrict === true;
  const seedEnabled = Object.freeze([...(config.pluginsEnabled ?? ['*'])]);
  const seedDisabled = Object.freeze([...(config.pluginsDisabled ?? [])]);
  const pluginDebugEvents = config.pluginDebugEvents === true;
  const pluginWatch = config.pluginWatch === true;
  const defaultTimeoutMs = Number.isFinite(config.pluginTimeoutMs) ? config.pluginTimeoutMs : 10_000;
  const settingsDefaults = Object.freeze({
    commandPrefix: config.commandPrefix ?? DEFAULT_SETTINGS.commandPrefix,
    unknownCommand: config.commandUnknown ?? DEFAULT_SETTINGS.unknownCommand,
    cooldownNotice: config.cooldownNotice ?? DEFAULT_SETTINGS.cooldownNotice,
    ownerJids: Object.freeze([...(config.ownerJids ?? [])]),
    ownerName: config.ownerName ?? DEFAULT_SETTINGS.ownerName,
    botName: config.botName ?? DEFAULT_SETTINGS.botName,
    updateChannel: config.updateChannel ?? DEFAULT_SETTINGS.updateChannel,
    updateMode: config.updateMode ?? DEFAULT_SETTINGS.updateMode,
    pluginUpdateMode: config.pluginUpdateMode ?? DEFAULT_SETTINGS.pluginUpdateMode,
  });
  const rawSubscriptions = [];

  const commands = createCommandRegistry();
  const cooldowns = new Map();
  const plugins = new Map();
  const activeCommands = new Map();
  const breaker = createCircuitBreaker({ threshold: 5, cooldownMs: 5 * 60 * 1000, now });

  function pausePlugin(record, error) {
    record.status = PLUGIN_STATUS.paused;
    record.error = error;
    logger?.error?.(`Plugin "${record.id}" pausado após falhas consecutivas: ${error.message}`);
  }

  function noteFailure(pluginId, error) {
    if (!pluginId) return;

    const result = breaker.recordFailure(pluginId);

    if (result.tripped) {
      const record = plugins.get(pluginId);

      if (record && (record.status === PLUGIN_STATUS.loaded || record.status === PLUGIN_STATUS.started)) {
        pausePlugin(record, error);
      }
    }
  }

  const events = createEventBus({
    logger,
    onError: (pluginId, error) => noteFailure(pluginId, error),
  });

  let db = null;
  let repositories = null;
  let settings = null;
  let settingsAdmin = null;
  let updateCommand = null;
  let updateTimer = null;
  let notifiedUpdate = null;
  let notifiedPluginUpdate = null;
  let pluginUpdates = null;
  let pluginUpdateBusy = false;
  let watcher = null;
  let connectionOpened = false;
  let started = false;
  let stopped = false;

  function currentSettings() {
    return settings?.get() ?? settingsDefaults;
  }

  function currentPrefix() {
    return currentSettings().commandPrefix;
  }

  function senderJids(sender) {
    return [sender.jid, sender.altJid].filter(Boolean);
  }

  function timeoutFor(record) {
    const manifestTimeout = record?.manifest?.timeoutMs;
    return Number.isFinite(manifestTimeout) ? Math.min(manifestTimeout, MAX_TIMEOUT_MS) : defaultTimeoutMs;
  }

  function initialEnabled(id) {
    if (seedDisabled.includes(id)) return false;
    if (seedEnabled.includes('*')) return true;
    return seedEnabled.includes(id);
  }

  function toRecord(plugin, { enabled, status }) {
    return {
      id: plugin.id,
      dir: plugin.dir,
      manifest: plugin.manifest ?? null,
      definition: plugin.definition ?? null,
      enabled,
      status,
      error: null,
      commandCount: 0,
      eventCount: 0,
      ctx: null,
      config: null,
      whatsapp: null,
      scheduler: null,
    };
  }

  function failPlugin(record, error) {
    record.status = PLUGIN_STATUS.failed;
    record.error = error;
    commands.removePlugin(record.id);
    events.removePlugin(record.id);
    record.whatsapp?.disposeAll();
    record.scheduler?.clearAll();

    if (record.manifest) {
      db?.upsertRegistry({
        pluginId: record.id,
        version: record.manifest.version,
        enabled: record.enabled,
        lastLoadedAt: now(),
        lastError: error.message,
      });
    }

    logger?.error?.(`Falha ao carregar o plugin "${record.id}": ${error.message}`);
  }

  async function setupPlugin(plugin) {
    const existing = db.getRegistry(plugin.id);
    const enabled = existing ? existing.enabled : initialEnabled(plugin.id);

    if (!enabled) {
      db.upsertRegistry({
        pluginId: plugin.id,
        version: plugin.manifest.version,
        enabled: false,
        lastLoadedAt: now(),
      });
      plugins.set(plugin.id, toRecord(plugin, { enabled: false, status: PLUGIN_STATUS.disabled }));
      return;
    }

    const record = toRecord(plugin, { enabled: true, status: PLUGIN_STATUS.loaded });
    plugins.set(plugin.id, record);
    record.scheduler = createScheduler();
    record.whatsapp = createWhatsAppFacade({ client });
    record.config = createPluginConfig({ pluginId: plugin.id, manifest: plugin.manifest, db });
    record.db = createPluginDatabase(db, plugin.id);

    const hostForPlugin = Object.freeze({
      list: listPlugins,
      get: getPlugin,
      self: () => getPlugin(plugin.id),
      reload: () => reloadPlugin(plugin.id),
      enable: () => enablePlugin(plugin.id),
      disable: () => disablePlugin(plugin.id),
    });

    try {
      await runPluginMigrations({
        db,
        pluginDb: record.db,
        pluginId: plugin.id,
        dir: plugin.dir,
        logger,
      });

      record.ctx = createPluginContext({
        pluginId: plugin.id,
        manifest: plugin.manifest,
        dir: plugin.dir,
        config: record.config,
        db: record.db,
        commands,
        events,
        whatsapp: record.whatsapp,
        scheduler: record.scheduler,
        binaries,
        bot: {
          name: () => currentSettings().botName,
          ownerName: () => currentSettings().ownerName,
          settings: () => ({ ...currentSettings() }),
        },
        host: hostForPlugin,
        client,
        eventTimeout: (listenerId) => timeoutFor(plugins.get(listenerId)),
      });

      if (typeof plugin.definition.validateConfig === 'function') {
        const validation = await runWithTimeout(
          () => plugin.definition.validateConfig(record.ctx.config.all()),
          timeoutFor(record),
          `validateConfig do plugin ${plugin.id}`,
        );

        if (Array.isArray(validation) && validation.length > 0) {
          throw new Error(`config inválida: ${validation.join('; ')}`);
        }
      }

      await runWithTimeout(
        () => plugin.definition.setup(record.ctx),
        timeoutFor(record),
        `setup do plugin ${plugin.id}`,
      );

      record.commandCount = commands.countFor(plugin.id);
      record.eventCount = events.countFor(plugin.id);
      db.upsertRegistry({
        pluginId: plugin.id,
        version: plugin.manifest.version,
        enabled: true,
        lastLoadedAt: now(),
        lastError: null,
      });
      logger?.info?.(`Plugin "${plugin.id}" carregado (${record.commandCount} comando(s), ${record.eventCount} evento(s)).`);

      if (connectionOpened && record.status === PLUGIN_STATUS.loaded) {
        const startResult = await runHook(record, 'start');

        if (startResult.ok) record.status = PLUGIN_STATUS.started;
        else {
          record.status = PLUGIN_STATUS.failed;
          record.error = startResult.error;
        }
      }
    } catch (error) {
      failPlugin(record, error);
    }
  }

  function registerFailure({ id, dir, error }) {
    plugins.set(id, {
      ...toRecord({ id, dir }, { enabled: false, status: PLUGIN_STATUS.failed }),
      error,
    });
    logger?.error?.(`Falha ao descobrir o plugin "${id}": ${error.message}`);
  }

  function computeFromSelf(name, payload) {
    if (name === 'message_send' || name === 'mutation_send') return true;
    if (name === 'message') return payload?.key?.fromMe === true;
    if (name === 'receipt') return payload?.fromSelfDevice === true;
    return false;
  }

  function groupFilterFor(data) {
    const groupJid = extractGroupJid(data);

    if (!groupJid) return null;

    return (pluginId) => {
      try {
        return db.getGroupState(pluginId, groupJid);
      } catch {
        return true;
      }
    };
  }

  async function dispatchRawEvent(name, payload) {
    const fromSelf = computeFromSelf(name, payload);
    const timeoutMs = (pluginId) => timeoutFor(plugins.get(pluginId));

    await events.emitRaw(name, payload, { fromSelf, timeoutMs });

    const normalized = normalizeEvent(name, payload);

    if (!normalized) return;

    const groupFilter = groupFilterFor(normalized.data);

    await events.emit(normalized.type, normalized.data, {
      fromSelf,
      timeoutMs,
      pluginFilter: (pluginId) => {
        const record = plugins.get(pluginId);

        if (!record) return false;
        if (record.status !== PLUGIN_STATUS.loaded && record.status !== PLUGIN_STATUS.started) return false;
        if (breaker.isPaused(pluginId)) return false;
        if (groupFilter && !groupFilter(pluginId)) return false;

        return true;
      },
    });
  }

  function subscribeToClientEvents() {
    const names = pluginDebugEvents ? [...RAW_EVENT_NAMES, ...DEBUG_EVENT_NAMES] : RAW_EVENT_NAMES;

    for (const name of names) {
      const handler = (payload) => {
        dispatchRawEvent(name, payload).catch((error) => {
          logger?.error?.(`Falha ao processar o evento "${name}".`, error);
        });
      };

      client.on(name, handler);
      rawSubscriptions.push(() => {
        if (typeof client.off === 'function') client.off(name, handler);
        else if (typeof client.removeListener === 'function') client.removeListener(name, handler);
      });
    }
  }

  function unsubscribeFromClientEvents() {
    while (rawSubscriptions.length > 0) {
      const dispose = rawSubscriptions.pop();

      try {
        dispose();
      } catch {
        // Disposal must never throw during shutdown.
      }
    }
  }

  function emitSettingsChanged() {
    const snapshot = { ...currentSettings() };

    events
      .emit('bot.settings.changed', Object.freeze({ settings: snapshot }), {
        timeoutMs: (pluginId) => timeoutFor(plugins.get(pluginId)),
      })
      .catch((error) => {
        logger?.error?.('Falha ao emitir "bot.settings.changed".', error);
      });
  }

  function updateNotification(result, channel) {
    const label = result.tag ?? result.latest ?? result.version ?? '?';

    return [
      '🔄 *Atualização disponível*',
      '',
      `• *Canal:* ${channel}`,
      `• *Atual:* ${result.current}`,
      `• *Nova:* ${label}`,
      '',
      `Envie ${code(`${currentPrefix()}update`)} para instalar.`,
    ].join('\n');
  }

  async function notifyOwners(text) {
    const owners = currentSettings().ownerJids;

    for (const jid of owners) {
      try {
        await client.message.send(jid, text);
      } catch (error) {
        logger?.warn?.(`[update] falha ao avisar ${jid}: ${error.message}`);
      }
    }
  }

  async function runPluginUpdateTick() {
    if (!pluginUpdates || !settings || pluginUpdateBusy) return;
    if (currentSettings().pluginUpdateMode !== 'notify') return;

    pluginUpdateBusy = true;

    try {
      const results = await pluginUpdates.checkAll();
      const available = results.filter(
        (item) => !item.error && !item.skipped && !item.upToDate && item.remote,
      );

      if (available.length === 0) return;

      const key = available
        .map((item) => `${item.id}:${item.sha ?? item.remote}`)
        .sort()
        .join('|');

      if (notifiedPluginUpdate === key) return;

      notifiedPluginUpdate = key;

      const lines = ['🔌 *Atualizações de plugins*', ''];

      for (const item of available) {
        lines.push(`• *${item.id}:* ${item.current} → ${item.remote}`);
      }

      lines.push('', `Para revisar e instalar: ${code(`${currentPrefix()}plugins updates`)}`);
      await notifyOwners(lines.join('\n'));
    } catch (error) {
      logger?.warn?.(`[plugins] verificação de updates falhou: ${error.message}`);
    } finally {
      pluginUpdateBusy = false;
    }
  }

  async function runUpdateTick() {
    if (!settings) return;

    await runPluginUpdateTick();

    if (!updater) return;

    const mode = currentSettings().updateMode;

    if (mode === 'manual') return;

    const channel = currentSettings().updateChannel === 'beta' ? 'beta' : 'stable';

    let result;

    try {
      result = await updater.check({ channel });
    } catch (error) {
      logger?.warn?.(`[update] verificação falhou: ${error.message}`);
      return;
    }

    if (!result || result.upToDate || result.unavailable) return;

    const key = `${channel}:${result.tag ?? result.latest ?? result.version}`;
    const canAuto = mode === 'auto' && typeof requestRestart === 'function';

    if (!canAuto) {
      if (notifiedUpdate === key) return;

      notifiedUpdate = key;
      await notifyOwners(updateNotification(result, channel));

      return;
    }

    try {
      const applied = await updater.apply({
        channel,
        beforeBackup: () => db?.checkpoint?.(),
      });

      if (!applied.updated) return;

      await notifyOwners(
        `✅ Atualização ${applied.from} → ${applied.to} instalada. Reiniciando para aplicar...`,
      );

      requestRestart();
    } catch (error) {
      logger?.error?.(`[update] atualização automática falhou: ${error.message}`);
    }
  }

  function stopUpdateWatcher() {
    if (updateTimer === null) return;

    clearInterval(updateTimer);
    updateTimer = null;
  }

  function startUpdateWatcher() {
    if (!updater || updateTimer !== null) return;

    const interval = Number.isFinite(config.updateCheckIntervalMs)
      ? config.updateCheckIntervalMs
      : DEFAULT_UPDATE_CHECK_MS;
    const initial = Number.isFinite(config.updateInitialCheckMs)
      ? config.updateInitialCheckMs
      : DEFAULT_UPDATE_INITIAL_MS;

    updateTimer = setTimeout(() => {
      updateTimer = setInterval(() => {
        void runUpdateTick();
      }, interval);
      updateTimer.unref?.();
      void runUpdateTick();
    }, initial);
    updateTimer.unref?.();
  }

  async function start() {
    if (started) return;

    started = true;
    db = openPluginDatabase({ path: dbPath, now });
    repositories = createRepositoryStore({ db, now });
    settings = createSettingsStore({ db, defaults: settingsDefaults, onChange: emitSettingsChanged, now });
    settingsAdmin = createSettingsAdmin({ settings, downloadMedia });
    updateCommand = createUpdateCommand({
      updater,
      getOwnerJids: () => currentSettings().ownerJids,
      getChannel: () => currentSettings().updateChannel,
      setChannel: (channel) => settings.set('update_channel', channel),
      getMode: () => currentSettings().updateMode,
      requestRestart,
      beforeBackup: () => db?.checkpoint?.(),
      prefix: currentPrefix,
      logger,
    });
    pluginUpdates = createPluginUpdateService({
      projectDir: config.projectDir ?? process.cwd(),
      pluginsDir,
      updateDir: config.updateDir ?? join(pluginsDir, '..', 'data', 'update'),
      db,
      logger,
      now,
      hostVersion: () => updater?.currentVersion?.() ?? null,
      reloadPlugin,
      drainPlugin,
      getSourceOverride: (id) => db?.pluginConfigGet(id, 'update_source', null) ?? null,
    });
    subscribeToClientEvents();

    const { plugins: loaded, errors } = await loadPluginsFn(pluginsDir, { logger });

    for (const failure of errors) registerFailure(failure);
    for (const plugin of loaded) await setupPlugin(plugin);

    if (pluginWatch && !watcher) {
      watcher = watchPlugins({
        pluginsDir,
        logger,
        onChange: ({ pluginId }) => {
          reloadPlugin(pluginId).catch((error) => {
            logger?.error?.(`Falha no reload automático de "${pluginId}".`, error);
          });
        },
      });
    }

    const failed = [...plugins.values()].filter((record) => record.status === PLUGIN_STATUS.failed);

    if (strict && (errors.length > 0 || failed.length > 0)) {
      throw new Error(`Falha ao carregar ${errors.length + failed.length} plugin(s) em modo estrito.`);
    }
  }

  async function runHook(record, name) {
    const hook = record.definition?.[name];

    if (typeof hook !== 'function') return { ok: true };
    if (!record.ctx) return { ok: false, error: new Error('ctx ausente') };

    try {
      await runWithTimeout(() => hook(record.ctx), timeoutFor(record), `hook "${name}" do plugin ${record.id}`);
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }

  async function notifyConnectionOpen() {
    connectionOpened = true;
    startUpdateWatcher();

    for (const record of plugins.values()) {
      if (record.status !== PLUGIN_STATUS.loaded) continue;

      const result = await runHook(record, 'start');

      if (result.ok) {
        record.status = PLUGIN_STATUS.started;
      } else {
        record.status = PLUGIN_STATUS.failed;
        record.error = result.error;
        logger?.error?.(`Falha ao iniciar o plugin "${record.id}": ${result.error.message}`);
      }
    }
  }

  function cooldownRemainingMs(entry, senderJid) {
    if (!entry.cooldownMs) return 0;
    const readyAt = cooldowns.get(`${entry.pluginId}:${entry.name}:${senderJid}`) ?? 0;
    return Math.max(0, readyAt - now());
  }

  function markCooldown(entry, senderJid) {
    if (!entry.cooldownMs) return;
    cooldowns.set(`${entry.pluginId}:${entry.name}:${senderJid}`, now() + entry.cooldownMs);
  }

  function sendReply(jid, text, quote, options) {
    return client.message.send(jid, text, { ...(options ?? {}), ...(quote ? { quote } : {}) });
  }

  function downloadMedia(source, options) {
    if (typeof client.message?.downloadBytes !== 'function') {
      throw new Error('client.message.downloadBytes indisponível.');
    }

    return client.message.downloadBytes(source, options);
  }

  function usageFor(entry, error) {
    const prefix = currentPrefix();
    const usage = applyPrefix(entry.usage || `${prefix}${entry.name}`, prefix);
    const lines = [];

    if (error) lines.push(`⚠️ ${error}`);

    lines.push(`📖 Uso: \`${usage}\``);

    return lines.join('\n');
  }

  function trackCommand(pluginId) {
    activeCommands.set(pluginId, (activeCommands.get(pluginId) ?? 0) + 1);

    return () => {
      const next = (activeCommands.get(pluginId) ?? 1) - 1;

      if (next <= 0) activeCommands.delete(pluginId);
      else activeCommands.set(pluginId, next);
    };
  }

  /**
   * Waits until the plugin has no command executions in flight. Used before
   * swapping a plugin folder so an update never replaces running code.
   */
  async function drainPlugin(id, { timeoutMs = 15_000, pollMs = 50 } = {}) {
    const deadline = Date.now() + timeoutMs;

    while ((activeCommands.get(id) ?? 0) > 0) {
      if (Date.now() >= deadline) {
        throw new Error(`execuções de "${id}" ainda em andamento após ${timeoutMs}ms.`);
      }

      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  async function executeCommand(entry, { event, parsed, sender, chat, reply }) {
    const record = plugins.get(entry.pluginId);
    const active = record?.status === PLUGIN_STATUS.loaded || record?.status === PLUGIN_STATUS.started;

    if (!active) return null;
    if (breaker.isPaused(entry.pluginId)) return null;
    if (chat.isGroup && !db.getGroupState(entry.pluginId, chat.jid)) return null;
    if (!scopeAllows(entry.scope, chat.isGroup)) return null;

    const allowed = await canRunCommand({
      permission: entry.permission,
      senderJid: sender.jid,
      senderJids: senderJids(sender),
      group: chat.isGroup ? { jid: chat.jid } : null,
      whatsapp: record.whatsapp,
      ownerJids: currentSettings().ownerJids,
    });

    if (!allowed) return reply('🚫 Você não tem permissão para usar este comando.');

    const remainingMs = cooldownRemainingMs(entry, sender.jid);

    if (remainingMs > 0) {
      if (currentSettings().cooldownNotice !== 'reply') return null;
      return reply(`⏳ Espere ${Math.ceil(remainingMs / 1000)}s para usar *${currentPrefix()}${entry.name}*.`);
    }

    const bound = bindArguments(parsed.tokens, entry.args);

    if (bound.error) return reply(usageFor(entry, bound.error));

    markCooldown(entry, sender.jid);

    const release = trackCommand(record.id);

    const commandCtx = Object.freeze({
      message: event,
      args: bound.args,
      rawArgs: parsed.rawArgs,
      sender,
      chat,
      group: chat.isGroup ? Object.freeze({ jid: chat.jid }) : null,
      reply,
      send: (jid, text) => record.whatsapp.sendText(jid, text),
      db: record.ctx.db,
      config: record.ctx.config,
      logger: record.ctx.logger,
      whatsapp: record.whatsapp,
      scheduler: record.scheduler,
    });

    try {
      const result = await runWithTimeout(
        () => entry.run(commandCtx),
        timeoutFor(record),
        `comando "${entry.name}" do plugin ${record.id}`,
      );

      breaker.recordSuccess(record.id);

      return result;
    } catch (error) {
      record.error = error;
      record.ctx.logger.error(`Comando "${entry.name}" falhou: ${error.message}`);
      noteFailure(record.id, error);
      return null;
    } finally {
      release();
    }
  }

  function handleUnknown(parsed, chat) {
    if (currentSettings().unknownCommand !== 'reply') return null;

    const prefix = currentSettings().commandPrefix;

    return sendReply(
      chat.jid,
      `🤔 Não conheço o comando *${parsed.name}*.\n\nPara aprender um comando, envie ${code(`${prefix}help <comando>`)}.`,
    );
  }

  async function handleMessage(event) {
    if (!isIncomingMessage(event)) return null;

    const parsed = parseCommandText(extractText(event.message), { prefix: currentPrefix() });

    if (!parsed) return null;

    const chat = toChat(event.key.remoteJid);
    const sender = toSender(event, chat);
    const reply = (text, options) => sendReply(chat.jid, text, event, options);

    if (parsed.name === ADMIN_COMMAND) {
      return admin.run({
        tokens: parsed.tokens,
        senderJids: senderJids(sender),
        prefix: currentPrefix(),
        chat,
        reply,
      });
    }

    if (parsed.name === CONFIG_COMMAND) {
      return settingsAdmin?.run({ tokens: parsed.tokens, sender, chat, reply, message: event.message }) ?? null;
    }

    if (parsed.name === HELP_COMMAND || parsed.name === HELP_ALIAS) {
      return help.run({
        tokens: parsed.tokens,
        senderJid: sender.jid,
        senderJids: senderJids(sender),
        reply,
      });
    }

    if (parsed.name === MENU_COMMAND) {
      return menu.run({
        tokens: parsed.tokens,
        senderJid: sender.jid,
        senderJids: senderJids(sender),
        senderName: sender.displayName,
        reply,
        sendMedia: (content, options) => client.message.send(
          chat.jid,
          content,
          { quote: event, ...(options ?? {}) },
        ),
      });
    }

    if (parsed.name === UPDATE_COMMAND) {
      return updateCommand?.run({
        tokens: parsed.tokens,
        senderJids: senderJids(sender),
        reply,
      }) ?? null;
    }

    const entry = commands.resolve(parsed.name);

    if (!entry) {
      const submenuKey = menu.commandKey(parsed.name);

      if (submenuKey) {
        return menu.showSubmenu({
          key: submenuKey,
          senderJid: sender.jid,
          senderJids: senderJids(sender),
          senderName: sender.displayName,
          reply,
          sendMedia: (content, options) => client.message.send(
            chat.jid,
            content,
            { quote: event, ...(options ?? {}) },
          ),
        });
      }

      return handleUnknown(parsed, chat);
    }

    return executeCommand(entry, { event, parsed, sender, chat, reply });
  }

  function listPlugins() {
    return [...plugins.values()]
      .map(toPublic)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  function getPlugin(id) {
    const record = plugins.get(id);
    return record ? toPublic(record) : null;
  }

  function getPluginConfig(id) {
    return plugins.get(id)?.config ?? null;
  }

  const admin = createAdminHandler({
    listPlugins,
    getPlugin,
    getOwnerJids: () => currentSettings().ownerJids,
    listCommands: () => commands.list(),
    getPluginConfig,
    reloadPlugin,
    enablePlugin,
    disablePlugin,
    setGroupState: (pluginId, groupJid, enabled) => db?.setGroupState(pluginId, groupJid, enabled),
    listGroupStates: (pluginId) => db?.listGroupState(pluginId) ?? [],
    getPluginSource: (id) => db?.pluginConfigGet(id, 'update_source', null) ?? plugins.get(id)?.manifest?.source ?? null,
    setPluginSource: (id, source) => db?.pluginConfigSet(id, 'update_source', source),
    clearPluginSource: (id) => db?.pluginConfigDelete(id, 'update_source'),
    getPluginUpdateInfo: (id) => pluginUpdates?.sourceInfo(id) ?? null,
    checkPluginUpdates: () => pluginUpdates?.checkAll() ?? [],
    updatePlugin: (id) => {
      if (!pluginUpdates) throw new Error('Atualização de plugins indisponível.');
      return pluginUpdates.apply({ id });
    },
    listRepositories: () => repositories?.list() ?? [],
    getRepository: (name) => repositories?.get(name) ?? null,
    addRepository: ({ name, source }) => {
      if (!repositories) throw new Error('Repositórios indisponíveis.');
      return repositories.add({ name, source });
    },
    removeRepository: (name) => {
      if (!repositories) throw new Error('Repositórios indisponíveis.');
      return repositories.remove(name);
    },
    resolveRepositorySource: (name, pluginId) => {
      const repository = repositories?.get(name);

      if (!repository) return null;

      const parsed = parsePluginSource(repository.source);
      const installed = pluginUpdates?.sourceInfo(pluginId)?.installed;

      if (installed?.source && installed.projectPath === parsed.projectPath) {
        return installed.source;
      }

      if (name !== 'oficial') return null;

      const prefix = parsed.subdir ? `${parsed.subdir}/` : '';

      return formatPluginSource({ parsed, subdir: `${prefix}plugins/${pluginId}` });
    },
    syncRepository: (name, options = {}) => {
      const repository = repositories?.get(name);

      if (!repository) throw new Error(`repositório não encontrado: ${name}`);
      if (!pluginUpdates) throw new Error('Atualização de plugins indisponível.');

      return pluginUpdates.syncRepository({ repository, ...options });
    },
  });

  /**
   * One pseudo-command per submenu (`!menu<atalho>`), so each submenu can be
   * discovered and explained via `!help`. The main menu only shows the short
   * form; the full name and prefixes also work.
   */
  function submenuPseudoEntries() {
    const entries = hostCommandEntries();
    const keys = [...new Set([...SUBMENU_KEYS, ...entries.map((entry) => entry.menu)])].sort();

    return keys.map((key) => {
      const items = entries.filter((entry) => entry.menu === key);
      const meta = menuMeta(key, keys);
      const aliases = new Set();

      for (const alias of meta.aliases) aliases.add(`menu${alias}`);
      aliases.delete(meta.command);

      const empty = items.length === 0;
      const fullCommand = `menu${meta.slug}`;
      const alternate = fullCommand === meta.command ? '' : ` (ou ${currentPrefix()}${fullCommand})`;

      return Object.freeze({
        name: meta.command,
        aliases: Object.freeze([...aliases]),
        description: empty
          ? `Submenu ${menuTitle(key)} (ainda vazio).`
          : `Ver os comandos de ${menuTitle(key)}.`,
        tutorial: empty
          ? `Ainda não há comandos em ${menuTitle(key)}. Envie ${currentPrefix()}menu para ver os submenus disponíveis.`
          : `Envie ${currentPrefix()}${meta.command}${alternate} para ver os comandos de ${menuTitle(key)}.`,
        menu: 'utilidades',
        usage: `${currentPrefix()}${meta.command}`,
        examples: Object.freeze([]),
        args: null,
        scope: 'both',
        permission: 'everyone',
        hidden: !empty && items.every((entry) => entry.hidden),
      });
    });
  }

  function hostCommandEntries() {
    return [
      ...commands.list(),
      Object.freeze({
        name: ADMIN_COMMAND,
        aliases: Object.freeze([]),
        description: 'Gerencia os plugins (dono).',
        tutorial: `Veja a lista de plugins, os detalhes de cada um, e ative, desative ou recarregue sem reiniciar o bot. Para aprender cada opção, envie ${currentPrefix()}plugins help <opção>.`,
        menu: 'dono',
        usage: `${currentPrefix()}plugins <list|status|...>`,
        examples: Object.freeze([]),
        args: null,
        scope: 'both',
        permission: 'owner',
        hidden: false,
      }),
      Object.freeze({
        name: CONFIG_COMMAND,
        aliases: Object.freeze([]),
        description: 'Preferências do bot (dono).',
        tutorial: `Veja e ajuste prefixo, dono, nomes, avisos e a mídia do menu. Para aprender cada opção, envie ${currentPrefix()}config help <opção>.`,
        menu: 'dono',
        usage: `${currentPrefix()}config <list|set|unset|claim>`,
        examples: Object.freeze([]),
        args: null,
        scope: 'both',
        permission: 'owner',
        hidden: false,
      }),
      Object.freeze({
        name: HELP_COMMAND,
        aliases: Object.freeze([HELP_ALIAS]),
        description: 'Mostra o tutorial de um comando.',
        tutorial: 'Descubra como usar qualquer comando do bot.',
        menu: 'utilidades',
        usage: `${currentPrefix()}help <comando>`,
        examples: Object.freeze([]),
        args: null,
        scope: 'both',
        permission: 'everyone',
        hidden: false,
      }),
      Object.freeze({
        name: MENU_COMMAND,
        aliases: Object.freeze([]),
        description: 'Mostra o menu e os comandos por submenu.',
        tutorial: 'Envie !menu para ver os atalhos dos submenus. Cada atalho abre os comandos daquele submenu.',
        menu: 'utilidades',
        usage: `${currentPrefix()}menu`,
        examples: Object.freeze([]),
        args: null,
        scope: 'both',
        permission: 'everyone',
        hidden: false,
      }),
      Object.freeze({
        name: UPDATE_COMMAND,
        aliases: Object.freeze([]),
        description: 'Atualiza o bot pelo GitHub (dono).',
        tutorial: `Baixa a versão nova direto do GitHub, faz backup e reinicia. Envie ${currentPrefix()}update help para ver todas as opções (check, status, beta, rollback).`,
        menu: 'dono',
        usage: `${currentPrefix()}update <check|status|beta|stable|rollback>`,
        examples: Object.freeze([]),
        args: null,
        scope: 'both',
        permission: 'owner',
        hidden: false,
      }),
    ];
  }

  function helpCommandEntries() {
    return [...hostCommandEntries(), ...submenuPseudoEntries()];
  }

  const help = createHelpHandler({
    getCommands: helpCommandEntries,
    getOwnerJids: () => currentSettings().ownerJids,
    getPrefix: currentPrefix,
  });

  const menu = createMenuHandler({
    getCommands: hostCommandEntries,
    getOwnerJids: () => currentSettings().ownerJids,
    getPrefix: currentPrefix,
    getBotName: () => currentSettings().botName,
    getMenuMedia: () => settings?.getMenuMedia() ?? null,
  });

  async function unloadPlugin(record) {
    await runHook(record, 'stop');
    commands.removePlugin(record.id);
    events.removePlugin(record.id);
    record.whatsapp?.disposeAll();
    record.scheduler?.clearAll();
    breaker.reset(record.id);
  }

  async function reloadPlugin(id) {
    const existing = plugins.get(id);

    if (!existing) {
      const fresh = await loadPlugin({ dir: `${pluginsDir}/${id}`, id, cacheBust: `${Date.now()}` });

      await setupPlugin(fresh);

      const record = plugins.get(id);

      if (!record || record.status === PLUGIN_STATUS.failed) {
        throw new Error(`Plugin "${id}" falhou ao recarregar.`);
      }

      return record;
    }

    const wasStarted = existing.status === PLUGIN_STATUS.started;

    await unloadPlugin(existing);
    plugins.delete(id);

    const fresh = await loadPlugin({ dir: existing.dir, id, cacheBust: `${Date.now()}` });

    await setupPlugin(fresh);

    const record = plugins.get(id);

    if (!record || record.status === PLUGIN_STATUS.failed) {
      throw new Error(`Plugin "${id}" falhou ao recarregar: ${record?.error?.message ?? 'erro desconhecido'}`);
    }

    if (wasStarted && record.status === PLUGIN_STATUS.loaded) {
      const result = await runHook(record, 'start');

      if (result.ok) record.status = PLUGIN_STATUS.started;
      else {
        record.status = PLUGIN_STATUS.failed;
        record.error = result.error;
      }
    }

    return record;
  }

  async function enablePlugin(id) {
    const record = plugins.get(id);

    try {
      db.setPluginEnabled(id, true);
    } catch {
      db.upsertRegistry({
        pluginId: id,
        version: record?.manifest?.version ?? '0.0.0',
        enabled: true,
        lastLoadedAt: now(),
      });
    }

    if (!record || record.status === PLUGIN_STATUS.disabled || record.status === PLUGIN_STATUS.failed) {
      if (record) {
        await unloadPlugin(record).catch(() => {});
        plugins.delete(id);
      }

      const dir = record?.dir ?? `${pluginsDir}/${id}`;
      const fresh = await loadPlugin({ dir, id, cacheBust: `${Date.now()}` });

      await setupPlugin(fresh);

      const enabled = plugins.get(id);

      if (!enabled || enabled.status === PLUGIN_STATUS.failed) {
        throw new Error(`Plugin "${id}" falhou ao habilitar.`);
      }

      return enabled;
    }

    if (record.enabled) return record;

    return reloadPlugin(id);
  }

  async function disablePlugin(id) {
    const record = plugins.get(id);

    if (!record) throw new Error(`Plugin não encontrado: ${id}`);

    if (record.status === PLUGIN_STATUS.disabled) return record;

    await unloadPlugin(record);
    record.status = PLUGIN_STATUS.disabled;
    record.enabled = false;
    record.ctx = null;
    record.error = null;

    try {
      db.setPluginEnabled(id, false);
    } catch {
      db.upsertRegistry({
        pluginId: id,
        version: record.manifest?.version ?? '0.0.0',
        enabled: false,
        lastLoadedAt: now(),
      });
    }

    return record;
  }

  async function stopPlugins() {
    unsubscribeFromClientEvents();

    for (const record of plugins.values()) {
      await unloadPlugin(record);
    }

    cooldowns.clear();
    plugins.clear();
  }

  function close() {
    stopUpdateWatcher();
    settingsAdmin = null;
    updateCommand = null;
    pluginUpdates = null;
    settings = null;

    try {
      watcher?.close();
    } catch {
      // Ignore close errors.
    }

    watcher = null;
    db?.close();
    db = null;
  }

  async function stop() {
    if (stopped) return;

    stopped = true;
    await stopPlugins();
    close();
  }

  return Object.freeze({
    start,
    stop,
    stopPlugins,
    close,
    handleMessage,
    notifyConnectionOpen,
    listPlugins,
    getPlugin,
    reloadPlugin,
    enablePlugin,
    disablePlugin,
    commands,
    events,
    admin,
  });
}