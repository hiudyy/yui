export const PLUGIN_API_VERSION = 1;

const OPTIONAL_HOOKS = ['start', 'stop', 'validateConfig'];

/**
 * @typedef {Object} PluginLogger
 * @property {(...args: unknown[]) => void} debug
 * @property {(...args: unknown[]) => void} info
 * @property {(...args: unknown[]) => void} warn
 * @property {(...args: unknown[]) => void} error
 */

/**
 * @typedef {Object} CommandArgument
 * @property {string} name
 * @property {'string'|'number'|'boolean'} [type]
 * @property {boolean} [required]
 * @property {readonly (string|number|boolean)[]} [choices]
 * @property {unknown} [default]
 * @property {boolean} [rest]
 */

/**
 * @typedef {Object} CommandContext
 * @property {any} message
 * @property {Record<string, unknown>} args
 * @property {string} rawArgs
 * @property {{ jid: string, altJid?: string, phoneJid?: string, displayName?: string }} sender
 * @property {{ jid: string, isGroup: boolean }} chat
 * @property {any} [group]
 * @property {(text: string) => Promise<unknown>} reply
 * @property {(jid: string, text: string) => Promise<unknown>} send
 * @property {any} db
 * @property {PluginConfig} config
 * @property {PluginLogger} logger
 * @property {any} whatsapp
 * @property {any} scheduler
 */

/**
 * @typedef {Object} CommandDefinition
 * @property {string} name
 * @property {readonly string[]} [aliases]
 * @property {string} [description]
 * @property {string} [usage]
 * @property {readonly string[]} [examples]
 * @property {string} [tutorial]
 * @property {string} [menu] Submenu do `!menu` (default `'geral'`); vira um comando `!menu<atalho>`.
 * @property {string} [section] Seção exibida dentro do submenu (opcional, até 32 caracteres). Comandos sem seção aparecem primeiro.
 * @property {'dm'|'group'|'both'} [scope]
 * @property {'everyone'|'group_admin'|'owner'} [permission]
 * @property {number} [cooldownMs]
 * @property {boolean} [hidden]
 * @property {readonly CommandArgument[]} [args]
 * @property {(ctx: CommandContext) => Promise<void>|void} run
 */

/**
 * @typedef {Object} EventSubscriptionOptions
 * @property {number} [priority]
 * @property {(event: any) => boolean} [filter]
 * @property {boolean} [includeSelf]
 */

/**
 * @typedef {Object} PluginScheduler
 * @property {(delayMs: number, fn: () => unknown) => unknown} after
 * @property {(intervalMs: number, fn: () => unknown) => unknown} every
 * @property {(handle: unknown) => void} cancel
 */

/**
 * @typedef {Object} PluginDatabase
 * @property {(sql: string) => void} exec
 * @property {(sql: string) => any} prepare
 * @property {(fn: () => unknown) => unknown} transaction
 * @property {any} raw
 * @property {(name: string) => string} tableName
 * @property {any} kv
 * @property {any} groupState
 */

/**
 * @typedef {Object} WhatsAppFacade
 * @property {any} raw
 * @property {(event: string, handler: (...args: any[]) => void) => () => void} on
 * @property {(event: string, handler: (...args: any[]) => void) => () => void} once
 * @property {(event: string, handler: (...args: any[]) => void) => void} off
 * @property {(jid: string, content: any, options?: any) => Promise<unknown>} send
 * @property {(jid: string, text: string, options?: { quote?: unknown }) => Promise<unknown>} sendText
 * @property {(jid: string, media: any, options?: any) => Promise<unknown>} sendImage
 * @property {(jid: string, media: any, options?: any) => Promise<unknown>} sendVideo
 * @property {(jid: string, media: any, options?: any) => Promise<unknown>} sendPtv
 * @property {(jid: string, media: any, options?: any) => Promise<unknown>} sendAudio
 * @property {(jid: string, media: any, options?: any) => Promise<unknown>} sendDocument
 * @property {(jid: string, media: any, options?: any) => Promise<unknown>} sendSticker
 * @property {(jid: string, name: string, options: readonly (string|{name:string})[], extra?: any) => Promise<unknown>} sendPoll
 * @property {(jid: string, target: any, emoji: string) => Promise<unknown>} react
 * @property {(jid: string, target: any) => Promise<unknown>} revoke
 * @property {(jid: string, target: any, options?: any) => Promise<unknown>} pin
 * @property {(jid: string, target: any, options?: any) => Promise<unknown>} unpin
 * @property {(target: any, ids?: any, options?: any) => Promise<unknown>} markRead
 * @property {(jid: string, state?: boolean|string) => Promise<unknown|null>} typing
 * @property {(source: any, options?: any) => Promise<unknown>} downloadMedia
 * @property {(jid: string, type?: string) => Promise<any|null>} getProfilePicture
 * @property {(groupJid: string) => Promise<any>} getGroupMetadata
 * @property {(groupJid: string, participantJid: string) => Promise<boolean>} isGroupAdmin
 * @property {any} groups
 * @property {() => string|null} getSelfJid
 */

/**
 * @typedef {Object} PluginConfig
 * @property {(key: string) => unknown} get
 * @property {() => Readonly<Record<string, unknown>>} all
 * @property {(key: string, value: unknown) => unknown} set
 * @property {(key?: string) => Readonly<Record<string, unknown>>} reset
 * @property {() => void} reload
 * @property {Readonly<Record<string, any>>} schema
 * @property {Readonly<Record<string, unknown>>} defaults
 */

/**
 * @typedef {Object} PluginBinaries
 * @property {(name: 'ffmpeg'|'ffprobe'|'magick', options?: { configured?: string, download?: boolean }) => Promise<string>} resolve
 *   Resolve um binário: caminho configurado → global no PATH → cache local → download verificado.
 */

/**
 * @typedef {Object} PluginContext
 * @property {string} id
 * @property {string} version
 * @property {string} dir
 * @property {PluginLogger} logger
 * @property {PluginConfig} config
 * @property {PluginDatabase} db
 * @property {{ register: (definition: CommandDefinition) => void }} commands
 * @property {{ on: (type: string, handler: (event: any) => unknown, options?: EventSubscriptionOptions) => () => void, emit: (type: string, payload?: any) => Promise<void> }} events
 * @property {WhatsAppFacade} whatsapp
 * @property {PluginScheduler} scheduler
 * @property {PluginBinaries} binaries
 * @property {{ name: () => string, ownerName: () => string|null }} bot
 * @property {UiHelpers} ui
 * @property {{ list: () => readonly any[], get: (id: string) => any|null, self: () => any|null, reload: (id: string) => Promise<void>, enable: (id: string) => void, disable: (id: string) => void }} host
 * @property {any} client
 */

/**
 * @typedef {Object} UiHelpers
 * @property {(text: string) => string} bold
 * @property {(text: string) => string} italic
 * @property {(text: string) => string} code
 * @property {(items: readonly string[]) => string} bullets
 * @property {(icon: string, text: string) => string} title
 * @property {(count: number, singular: string, pluralForm: string) => string} plural
 * @property {(text: string) => string} error
 * @property {(text: string) => string} success
 * @property {(text: string) => string} warn
 * @property {(text: string) => string} hint
 */

/**
 * @typedef {Object} PluginDefinition
 * @property {(ctx: PluginContext) => Promise<void>|void} setup
 * @property {((ctx: PluginContext) => Promise<void>|void)} [start]
 * @property {((ctx: PluginContext) => Promise<void>|void)} [stop]
 * @property {((config: Readonly<Record<string, unknown>>) => string[]|void)} [validateConfig]
 */

/**
 * Defines and validates a plugin module.
 * The returned object is frozen; the input is not mutated.
 *
 * @param {PluginDefinition} definition
 * @returns {Readonly<PluginDefinition>}
 */
export function definePlugin(definition) {
  if (definition === null || typeof definition !== 'object' || Array.isArray(definition)) {
    throw new TypeError('definePlugin: a definição deve ser um objeto.');
  }

  if (typeof definition.setup !== 'function') {
    throw new TypeError('definePlugin: "setup" deve ser uma função.');
  }

  for (const hook of OPTIONAL_HOOKS) {
    if (definition[hook] !== undefined && typeof definition[hook] !== 'function') {
      throw new TypeError(`definePlugin: "${hook}" deve ser uma função quando definido.`);
    }
  }

  return Object.freeze({ ...definition });
}