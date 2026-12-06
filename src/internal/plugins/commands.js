export const RESERVED_COMMAND_NAMES = Object.freeze(['plugins', 'config', 'help', 'ajuda', 'menu', 'update']);

const MENU_PATTERN = /^[\p{L}0-9]{1,24}$/u;
const SECTION_MAX_LENGTH = 32;

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SCOPES = new Set(['dm', 'group', 'both']);
const PERMISSIONS = new Set(['everyone', 'group_admin', 'owner']);
const ARG_TYPES = new Set(['string', 'number', 'boolean']);

export class CommandRegistrationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CommandRegistrationError';
  }
}

function fail(message) {
  throw new CommandRegistrationError(message);
}

function validateName(value, field = 'name') {
  if (typeof value !== 'string' || !NAME_PATTERN.test(value)) {
    fail(`${field} deve casar com ${NAME_PATTERN}.`);
  }

  return value;
}

function normalizeAliases(aliases, name) {
  if (aliases === undefined) return Object.freeze([]);

  if (!Array.isArray(aliases)) fail('aliases deve ser um array.');

  const seen = new Set();

  for (const alias of aliases) {
    validateName(alias, 'alias');

    if (alias === name) fail(`alias "${alias}" não pode repetir o nome.`);
    if (RESERVED_COMMAND_NAMES.includes(alias)) fail(`"${alias}" é um nome reservado.`);
    if (alias.startsWith('menu')) fail(`"${alias}" é um nome reservado (prefixo "menu").`);

    seen.add(alias);
  }

  return Object.freeze([...seen]);
}

function normalizeSection(section, name) {
  if (section === undefined) return null;

  if (typeof section !== 'string') {
    fail(`comando "${name}": section deve ser uma string.`);
  }

  const value = section.trim();

  if (value === '' || value.length > SECTION_MAX_LENGTH || /[\r\n]/.test(value)) {
    fail(
      `comando "${name}": section deve ter de 1 a ${SECTION_MAX_LENGTH} caracteres, sem quebra de linha.`,
    );
  }

  return value;
}

function normalizeArgs(args) {
  if (args === undefined) return null;
  if (!Array.isArray(args)) fail('args deve ser um array.');

  const normalized = args.map((spec) => {
    if (!spec || typeof spec !== 'object') fail('cada argumento deve ser um objeto.');

    validateName(spec.name, 'argumento.name');

    const type = spec.type ?? 'string';

    if (!ARG_TYPES.has(type)) fail(`argumento "${spec.name}" tem tipo inválido.`);

    if (spec.choices !== undefined && !Array.isArray(spec.choices)) {
      fail(`argumento "${spec.name}": choices deve ser um array.`);
    }

    return Object.freeze({
      name: spec.name,
      type,
      required: spec.required === true,
      rest: spec.rest === true,
      default: spec.default,
      choices: spec.choices ? Object.freeze([...spec.choices]) : undefined,
    });
  });

  return Object.freeze(normalized);
}

function normalizeDefinition(pluginId, definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    fail('a definição do comando deve ser um objeto.');
  }

  const name = validateName(definition.name);

  if (RESERVED_COMMAND_NAMES.includes(name)) fail(`"${name}" é um nome reservado.`);
  if (name.startsWith('menu')) fail(`"${name}" é um nome reservado (prefixo "menu").`);

  if (typeof definition.run !== 'function') fail(`comando "${name}": run deve ser uma função.`);

  const scope = definition.scope ?? 'both';
  if (!SCOPES.has(scope)) fail(`comando "${name}": scope inválido.`);

  const permission = definition.permission ?? 'everyone';
  if (!PERMISSIONS.has(permission)) fail(`comando "${name}": permission inválido.`);

  const cooldownMs = definition.cooldownMs ?? 0;
  if (!Number.isInteger(cooldownMs) || cooldownMs < 0) {
    fail(`comando "${name}": cooldownMs deve ser inteiro >= 0.`);
  }

  const menu = typeof definition.menu === 'string' ? definition.menu.trim().toLowerCase() : 'geral';

  if (menu === '' || !MENU_PATTERN.test(menu)) {
    fail(`comando "${name}": menu deve ter até 24 caracteres (letras e números, sem espaços).`);
  }

  if (definition.tutorial !== undefined && typeof definition.tutorial !== 'string') {
    fail(`comando "${name}": tutorial deve ser uma string.`);
  }

  const section = normalizeSection(definition.section, name);

  return Object.freeze({
    pluginId,
    name,
    aliases: normalizeAliases(definition.aliases, name),
    description: typeof definition.description === 'string' ? definition.description : '',
    usage: typeof definition.usage === 'string' ? definition.usage : '',
    examples: Object.freeze(Array.isArray(definition.examples) ? [...definition.examples] : []),
    tutorial: typeof definition.tutorial === 'string' ? definition.tutorial : '',
    menu,
    section,
    scope,
    permission,
    cooldownMs,
    hidden: definition.hidden === true,
    args: normalizeArgs(definition.args),
    run: definition.run,
  });
}

/**
 * In-memory command registry. Conflicting names/aliases fail registration.
 */
export function createCommandRegistry() {
  const byName = new Map();
  const byAlias = new Map();

  function register(pluginId, definition) {
    const entry = normalizeDefinition(pluginId, definition);
    const claimed = [entry.name, ...entry.aliases];

    for (const name of claimed) {
      if (byName.has(name) || byAlias.has(name)) {
        fail(`comando "${name}" já está registrado.`);
      }
    }

    byName.set(entry.name, entry);
    for (const alias of entry.aliases) byAlias.set(alias, entry);

    return entry;
  }

  function resolve(name) {
    return byName.get(name) ?? byAlias.get(name) ?? null;
  }

  function has(name) {
    return byName.has(name) || byAlias.has(name);
  }

  function list() {
    return [...byName.values()];
  }

  function countFor(pluginId) {
    return list().filter((entry) => entry.pluginId === pluginId).length;
  }

  function removePlugin(pluginId) {
    let removed = 0;

    for (const [name, entry] of [...byName.entries()]) {
      if (entry.pluginId === pluginId) {
        byName.delete(name);
        removed += 1;
      }
    }

    for (const [alias, entry] of [...byAlias.entries()]) {
      if (entry.pluginId === pluginId) byAlias.delete(alias);
    }

    return removed;
  }

  function clear() {
    byName.clear();
    byAlias.clear();
  }

  return Object.freeze({ register, resolve, has, list, countFor, removePlugin, clear });
}