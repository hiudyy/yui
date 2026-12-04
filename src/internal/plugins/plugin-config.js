import { CONFIG_TYPES } from './manifest.js';

export class PluginConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PluginConfigError';
  }
}

function inferType(value) {
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number' && Number.isFinite(value)) return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return null;
}

/**
 * Builds the effective schema: inferred primitives from defaultConfig,
 * overlaid by the explicit manifest configSchema.
 */
export function buildPluginSchema(defaultConfig = {}, configSchema = {}) {
  const schema = {};

  for (const [key, value] of Object.entries(defaultConfig ?? {})) {
    const type = inferType(value);

    if (type) schema[key] = Object.freeze({ type, default: value });
  }

  for (const [key, entry] of Object.entries(configSchema ?? {})) {
    schema[key] = entry;
  }

  return Object.freeze(schema);
}

/**
 * Builds the effective defaults: defaultConfig overlaid by schema defaults.
 */
export function buildPluginDefaults(defaultConfig = {}, schema = {}) {
  const defaults = { ...(defaultConfig ?? {}) };

  for (const [key, entry] of Object.entries(schema ?? {})) {
    defaults[key] = entry.default;
  }

  return Object.freeze(defaults);
}

function checkType(type, value) {
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}

/**
 * Coerces a raw value (string from chat or typed from code) to the schema type.
 */
export function coerceConfigValue(entry, raw, key) {
  if (!entry || !CONFIG_TYPES.includes(entry.type)) {
    try {
      JSON.stringify(raw);
    } catch {
      throw new PluginConfigError(`config "${key}": valor deve ser serializável em JSON.`);
    }

    return raw;
  }

  const { type, choices } = entry;
  let value = raw;

  if (typeof raw === 'string' && type !== 'string') {
    const normalized = raw.trim().toLowerCase();

    if (type === 'boolean') {
      if (['true', 'on', '1', 'sim'].includes(normalized)) value = true;
      else if (['false', 'off', '0', 'não', 'nao'].includes(normalized)) value = false;
      else throw new PluginConfigError(`config "${key}": use true ou false.`);
    } else if (type === 'number') {
      const parsed = Number(raw.trim());

      if (!Number.isFinite(parsed)) {
        throw new PluginConfigError(`config "${key}": deve ser um número.`);
      }

      value = parsed;
    }
  }

  if (!checkType(type, value)) {
    throw new PluginConfigError(`config "${key}": deve ser do tipo ${type}.`);
  }

  if (choices && !choices.includes(value)) {
    throw new PluginConfigError(`config "${key}": deve ser um de: ${choices.join(', ')}.`);
  }

  return value;
}

/**
 * Persistent per-plugin config store backed by `_plugin_config`.
 * Reads overrides from the DB; schema/defaults come from the manifest.
 */
export function createPluginConfig({ pluginId, manifest = {}, db } = {}) {
  if (typeof pluginId !== 'string' || pluginId === '') {
    throw new TypeError('createPluginConfig: pluginId é obrigatório.');
  }

  if (!db || typeof db.pluginConfigList !== 'function') {
    throw new TypeError('createPluginConfig: banco inválido.');
  }

  const schema = buildPluginSchema(manifest.defaultConfig, manifest.configSchema);
  const defaults = buildPluginDefaults(manifest.defaultConfig, schema);
  const overrides = new Map();

  function load() {
    overrides.clear();

    for (const { key, value } of db.pluginConfigList(pluginId)) {
      overrides.set(key, value);
    }
  }

  load();

  function get(key) {
    if (overrides.has(key)) return overrides.get(key);
    return defaults[key];
  }

  function all() {
    return Object.freeze({ ...defaults, ...Object.fromEntries(overrides) });
  }

  function set(key, raw) {
    if (typeof key !== 'string' || key === '') {
      throw new PluginConfigError('config: chave inválida.');
    }

    const entry = schema[key];
    const value = coerceConfigValue(entry, raw, key);

    db.pluginConfigSet(pluginId, key, value);
    overrides.set(key, value);

    return value;
  }

  function reset(key) {
    if (key === undefined) {
      db.pluginConfigClear(pluginId);
      overrides.clear();
      return all();
    }

    db.pluginConfigDelete(pluginId, key);
    overrides.delete(key);

    return all();
  }

  return Object.freeze({
    get,
    all,
    set,
    reset,
    reload: load,
    schema,
    defaults,
  });
}
