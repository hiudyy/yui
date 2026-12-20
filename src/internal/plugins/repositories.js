import { parsePluginSource } from '../update/forge.js';

const STORE_PLUGIN = '_repositories';
const STORE_KEY = 'sources';
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** The repository maintained by the bot author; always available as "oficial". */
export const OFFICIAL_REPOSITORY = Object.freeze({
  name: 'oficial',
  source: 'https://github.com/hiudyy/yui-plugins',
  official: true,
});

function normalizeName(value) {
  const name = String(value ?? '').trim().toLowerCase();

  if (!NAME_PATTERN.test(name)) {
    throw new TypeError('nome do repositório inválido: use letras, números e "-" (até 32).');
  }

  return name;
}

function normalizeSource(value) {
  const parsed = parsePluginSource(String(value ?? '').trim());

  if (parsed.subdir) {
    throw new TypeError('source do repositório não deve ter subpasta; os plugins são descobertos no repo inteiro.');
  }

  return parsed.source;
}

/** Derives a short name from the repository URL (`hiudyy/yui-plugins` → `yui-plugins`). */
export function suggestRepositoryName(source) {
  const parsed = parsePluginSource(String(source ?? '').trim());
  const last = parsed.projectPath.split('/').at(-1) ?? 'repo';
  const name = last
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

  return NAME_PATTERN.test(name) ? name : 'repo';
}

/**
 * Repository registry stored in the host KV. The official repository is
 * implicit: it is never saved and always answers to "oficial".
 */
export function createRepositoryStore({ db, now = Date.now } = {}) {
  function readSaved() {
    try {
      const value = db?.kvGet?.(STORE_PLUGIN, STORE_KEY, []);

      return Array.isArray(value)
        ? value.filter(
          (item) =>
            item &&
            typeof item.name === 'string' &&
            typeof item.source === 'string' &&
            item.name !== OFFICIAL_REPOSITORY.name,
        )
        : [];
    } catch {
      return [];
    }
  }

  function writeSaved(list) {
    db?.kvSet?.(STORE_PLUGIN, STORE_KEY, list);

    return list;
  }

  function toRepository(item) {
    return Object.freeze({
      name: item.name,
      source: item.source,
      official: false,
      addedAt: item.addedAt ?? null,
    });
  }

  function list() {
    return Object.freeze([OFFICIAL_REPOSITORY, ...readSaved().map(toRepository)]);
  }

  function get(name) {
    const normalized = normalizeName(name);

    if (normalized === OFFICIAL_REPOSITORY.name) return OFFICIAL_REPOSITORY;

    const found = readSaved().find((item) => item.name === normalized);

    return found ? toRepository(found) : null;
  }

  function add({ name, source }) {
    const normalizedName = name ? normalizeName(name) : suggestRepositoryName(source);

    if (normalizedName === OFFICIAL_REPOSITORY.name) {
      throw new TypeError('"oficial" já existe e não pode ser alterado.');
    }

    const normalizedSource = normalizeSource(source);
    const saved = readSaved().filter((item) => item.name !== normalizedName);

    saved.push({ name: normalizedName, source: normalizedSource, addedAt: now() });
    writeSaved(saved);

    return get(normalizedName);
  }

  function remove(name) {
    const normalized = normalizeName(name);

    if (normalized === OFFICIAL_REPOSITORY.name) {
      throw new TypeError('o repositório oficial não pode ser removido.');
    }

    const saved = readSaved();
    const next = saved.filter((item) => item.name !== normalized);

    if (next.length === saved.length) return false;

    writeSaved(next);

    return true;
  }

  return Object.freeze({ list, get, add, remove });
}
