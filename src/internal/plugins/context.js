import { createLogger } from '../shared/logger.js';
import { createUiHelpers } from './ui.js';

/**
 * Builds the frozen context handed to a plugin during setup/start/stop.
 * `bot` exposes live getters over the database-backed settings.
 * `config` is a persistent store (`get/all/set/reset/defaults/schema`).
 */
export function createPluginContext({
  pluginId,
  manifest,
  dir,
  config = null,
  logger,
  db,
  commands,
  events,
  whatsapp,
  scheduler,
  bot = {},
  binaries = null,
  host = null,
  client = null,
  eventTimeout = null,
} = {}) {
  if (typeof pluginId !== 'string' || pluginId === '') {
    throw new TypeError('createPluginContext: pluginId é obrigatório.');
  }

  const pluginLogger = logger ?? createLogger({ level: 'debug', prefix: `[plugin:${pluginId}]` });
  const configStore = config ?? Object.freeze({
    get: () => undefined,
    all: () => Object.freeze({}),
    set: () => {
      throw new Error('config indisponível neste contexto.');
    },
    reset: () => Object.freeze({}),
    reload: () => {},
    schema: Object.freeze({}),
    defaults: Object.freeze({}),
  });

  async function emitEvent(type, payload) {
    if (typeof type !== 'string' || type === '') {
      throw new TypeError('events.emit: type deve ser uma string não vazia.');
    }

    const context = eventTimeout ? { timeoutMs: eventTimeout } : {};
    return events.emit(type, payload, context);
  }

  const binariesFacade = binaries ?? Object.freeze({
    resolve: async () => {
      throw new Error('binaries indisponível neste contexto.');
    },
  });

  return Object.freeze({
    id: pluginId,
    version: manifest?.version ?? '0.0.0',
    dir: dir ?? '',
    logger: pluginLogger,
    config: configStore,
    db,
    commands: Object.freeze({
      register: (definition) => commands.register(pluginId, definition),
    }),
    events: Object.freeze({
      on: (type, handler, options) => events.on(pluginId, type, handler, options),
      emit: emitEvent,
    }),
    bot: Object.freeze({
      name: () => bot?.name?.() ?? 'Yui',
      ownerName: () => bot?.ownerName?.() ?? null,
      settings: () => bot?.settings?.() ?? null,
    }),
    ui: createUiHelpers(),
    whatsapp,
    scheduler,
    binaries: binariesFacade,
    host,
    client,
  });
}