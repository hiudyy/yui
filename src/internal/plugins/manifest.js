import { isAbsolute, win32 } from 'node:path';

export const SUPPORTED_API_VERSIONS = Object.freeze([1]);

export const CAPABILITIES = Object.freeze([
  'messages.read',
  'messages.send',
  'groups.read',
  'groups.manage',
  'db',
  'scheduler',
  'config',
  'events.emit',
  'whatsapp.raw',
]);

export const DEFAULT_TIMEOUT_MS = 10_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 60_000;

export const CONFIG_TYPES = Object.freeze(['string', 'number', 'boolean']);
export const RESERVED_CONFIG_KEYS = Object.freeze(['get', 'all', 'set', 'reset', 'defaults', 'schema']);

const CONFIG_KEY_PATTERN = /^[A-Za-z0-9_]{1,64}$/;
const BLOCKED_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,31}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ENTRY_EXTENSION_PATTERN = /\.(?:js|mjs)$/;

export class ManifestError extends Error {
  constructor(message, field) {
    super(`plugin.json: ${message}`);
    this.name = 'ManifestError';
    this.field = field;
  }
}

function fail(field, message) {
  throw new ManifestError(`${field} ${message}`, field);
}

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(field, 'deve ser uma string não vazia.');
  }

  return value.trim();
}

function validateId(value) {
  const id = requireNonEmptyString(value, 'id');

  if (!ID_PATTERN.test(id)) {
    fail('id', 'deve casar com ^[a-z0-9][a-z0-9-]{1,31}$.');
  }

  return id;
}

function validateVersion(value) {
  const version = requireNonEmptyString(value, 'version');

  if (!VERSION_PATTERN.test(version)) {
    fail('version', 'deve ser semver (ex.: 1.0.0).');
  }

  return version;
}

function validateApiVersion(value) {
  if (!Number.isInteger(value)) {
    fail('apiVersion', 'deve ser um inteiro.');
  }

  if (!SUPPORTED_API_VERSIONS.includes(value)) {
    fail('apiVersion', `deve ser uma de: ${SUPPORTED_API_VERSIONS.join(', ')}.`);
  }

  return value;
}

function validateEntry(value) {
  const entry = requireNonEmptyString(value, 'entry');

  if (entry.includes('\0')) {
    fail('entry', 'não pode conter NUL.');
  }

  if (isAbsolute(entry) || win32.isAbsolute(entry)) {
    fail('entry', 'não pode ser um caminho absoluto.');
  }

  const segments = entry.split(/[\\/]+/);

  if (segments.includes('..')) {
    fail('entry', 'não pode conter "..".');
  }

  if (!ENTRY_EXTENSION_PATTERN.test(entry)) {
    fail('entry', 'deve terminar em .js ou .mjs.');
  }

  return entry;
}

function validateTimeout(value) {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;

  if (!Number.isInteger(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
    fail('timeoutMs', `deve ser um inteiro entre ${MIN_TIMEOUT_MS} e ${MAX_TIMEOUT_MS}.`);
  }

  return value;
}

/**
 * Validates the optional `source` field: an HTTPS URL pointing to a GitHub
 * or GitLab repository (self-hosted GitLab included), optionally with a
 * `#path=...&ref=...` fragment for monorepo subfolders. Full parsing lives
 * in `update/forge.js`; here we only guarantee a sane repository URL.
 */
function validateSource(value) {
  if (value === undefined || value === null) return null;

  if (typeof value !== 'string' || value.trim() === '') {
    fail('source', 'deve ser uma URL https de repositório (GitHub ou GitLab).');
  }

  const source = value.trim();
  let parsed;

  try {
    parsed = new URL(source);
  } catch {
    fail('source', 'deve ser uma URL válida.');
  }

  if (parsed.protocol !== 'https:') {
    fail('source', 'deve usar https.');
  }

  if (parsed.search !== '') {
    fail('source', 'não pode conter query string.');
  }

  if (parsed.hash !== '' && !/^#[\w/=&.%~-]+$/.test(parsed.hash)) {
    fail('source', 'fragmento inválido (use #path=subpasta&ref=branch).');
  }

  const segments = parsed.pathname.split('/').filter(Boolean);

  if (segments.length < 2) {
    fail('source', 'deve apontar para um repositório (dono/repo).');
  }

  return source;
}

function validateMinHostVersion(value) {
  if (value === undefined || value === null) return null;

  const version = requireNonEmptyString(value, 'minHostVersion');

  if (!VERSION_PATTERN.test(version)) {
    fail('minHostVersion', 'deve ser semver (ex.: 1.0.0).');
  }

  return version;
}

function validateCapabilities(value) {
  if (value === undefined) return Object.freeze([]);

  if (!Array.isArray(value)) {
    fail('capabilities', 'deve ser um array.');
  }

  const seen = new Set();

  for (const capability of value) {
    if (typeof capability !== 'string') {
      fail('capabilities', 'deve conter apenas strings.');
    }

    if (!CAPABILITIES.includes(capability)) {
      fail('capabilities', `contém capacidade desconhecida: "${capability}".`);
    }

    seen.add(capability);
  }

  return Object.freeze([...seen]);
}

function validateDefaultConfig(value) {
  if (value === undefined) return Object.freeze({});

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('defaultConfig', 'deve ser um objeto.');
  }

  try {
    JSON.stringify(value);
  } catch {
    fail('defaultConfig', 'deve ser serializável em JSON.');
  }

  return Object.freeze({ ...value });
}

function validateConfigType(type, key) {
  if (!CONFIG_TYPES.includes(type)) {
    fail(`configSchema.${key}.type`, `deve ser um de: ${CONFIG_TYPES.join(', ')}.`);
  }

  return type;
}

function validateConfigDefault(value, type, key) {
  if (value === undefined) {
    fail(`configSchema.${key}.default`, 'é obrigatório.');
  }

  if (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
    fail(`configSchema.${key}.default`, 'deve ser um número finito.');
  } else if (type !== 'number' && typeof value !== type) {
    fail(`configSchema.${key}.default`, `deve ser do tipo ${type}.`);
  }

  return value;
}

function validateConfigChoices(choices, type, defaultValue, key) {
  if (choices === undefined) return undefined;

  if (!Array.isArray(choices) || choices.length === 0) {
    fail(`configSchema.${key}.choices`, 'deve ser um array não vazio.');
  }

  for (const choice of choices) {
    if (type === 'number' && (typeof choice !== 'number' || !Number.isFinite(choice))) {
      fail(`configSchema.${key}.choices`, 'deve conter apenas números finitos.');
    } else if (type !== 'number' && typeof choice !== type) {
      fail(`configSchema.${key}.choices`, `deve conter apenas valores do tipo ${type}.`);
    }
  }

  if (!choices.includes(defaultValue)) {
    fail(`configSchema.${key}.default`, 'deve estar em choices.');
  }

  return Object.freeze([...choices]);
}

function validateConfigSchemaEntry(raw, key) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(`configSchema.${key}`, 'deve ser um objeto.');
  }

  const type = validateConfigType(raw.type, key);
  const defaultValue = validateConfigDefault(raw.default, type, key);
  const choices = validateConfigChoices(raw.choices, type, defaultValue, key);

  if (raw.description !== undefined && typeof raw.description !== 'string') {
    fail(`configSchema.${key}.description`, 'deve ser uma string.');
  }

  if (raw.secret !== undefined && typeof raw.secret !== 'boolean') {
    fail(`configSchema.${key}.secret`, 'deve ser booleano.');
  }

  return Object.freeze({
    type,
    default: defaultValue,
    ...(choices === undefined ? {} : { choices }),
    ...(raw.description === undefined ? {} : { description: raw.description }),
    ...(raw.secret === undefined ? {} : { secret: raw.secret === true }),
  });
}

function validateConfigSchema(value, defaultConfig) {
  if (value === undefined) return Object.freeze({});

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('configSchema', 'deve ser um objeto.');
  }

  const entries = {};

  for (const [key, raw] of Object.entries(value)) {
    if (!CONFIG_KEY_PATTERN.test(key) || BLOCKED_CONFIG_KEYS.has(key)) {
      fail('configSchema', `contém chave inválida: "${key}".`);
    }

    if (RESERVED_CONFIG_KEYS.includes(key)) {
      fail('configSchema', `contém chave reservada: "${key}".`);
    }

    entries[key] = validateConfigSchemaEntry(raw, key);
  }

  for (const [key, configured] of Object.entries(defaultConfig ?? {})) {
    const schema = entries[key];

    if (!schema) continue;

    if (schema.type === 'number') {
      if (typeof configured !== 'number' || !Number.isFinite(configured)) {
        fail('defaultConfig', `a chave "${key}" deve ser um número finito (conflito com configSchema).`);
      }
    } else if (typeof configured !== schema.type) {
      fail('defaultConfig', `a chave "${key}" deve ser do tipo ${schema.type} (conflito com configSchema).`);
    }

    if (schema.choices && !schema.choices.includes(configured)) {
      fail('defaultConfig', `a chave "${key}" deve estar em choices (conflito com configSchema).`);
    }
  }

  return Object.freeze(entries);
}

/**
 * Validates and normalizes a parsed plugin.json.
 * Unknown fields are ignored for forward compatibility.
 */
export function validateManifest(raw, { dirName } = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('raiz', 'deve ser um objeto.');
  }

  const id = validateId(raw.id);
  const name = requireNonEmptyString(raw.name, 'name');
  const version = validateVersion(raw.version);
  const apiVersion = validateApiVersion(raw.apiVersion);
  const description = requireNonEmptyString(raw.description, 'description');
  const entry = validateEntry(raw.entry);
  const timeoutMs = validateTimeout(raw.timeoutMs);
  const capabilities = validateCapabilities(raw.capabilities);
  const defaultConfig = validateDefaultConfig(raw.defaultConfig);
  const configSchema = validateConfigSchema(raw.configSchema, defaultConfig);
  const source = validateSource(raw.source);
  const minHostVersion = validateMinHostVersion(raw.minHostVersion);

  if (dirName !== undefined && id !== dirName) {
    fail('id', `deve ser igual ao nome da pasta ("${dirName}").`);
  }

  return Object.freeze({
    id,
    name,
    version,
    apiVersion,
    description,
    entry,
    timeoutMs,
    capabilities,
    defaultConfig,
    configSchema,
    source,
    minHostVersion,
  });
}

/**
 * Parses plugin.json text and validates it.
 */
export function parseManifest(text, options) {
  let raw;

  try {
    raw = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'erro desconhecido';
    throw new ManifestError(`JSON inválido (${detail}).`, 'json');
  }

  return validateManifest(raw, options);
}