import { isOwner } from './permissions.js';

const TOP_BORDER = '╭┈';
const BOTTOM_BORDER = '╰─┈┈┈┈┈◜❁◞┈┈┈┈┈─╯';
const EDGE = '┊';
const ITEM_ICON = '•.̇𖥨֗💖⭟';
const SEPARATOR_ICON = '❁';
const MENU_PREFIX = 'menu';
const HELP_COMMAND = 'help';
const CAPTION_LIMIT = 1024;

/**
 * Catálogo fixo de submenus. Eles existem desde já, mas o `!menu` só mostra
 * os que tiverem pelo menos um comando visível para quem chamou.
 */
export const SUBMENUS = Object.freeze([
  Object.freeze({ key: 'geral', title: 'Geral', short: 'geral' }),
  Object.freeze({ key: 'down', title: 'Downloads', short: 'down' }),
  Object.freeze({ key: 'adm', title: 'Administração', short: 'adm' }),
  Object.freeze({ key: 'bn', title: 'Banimentos', short: 'bn' }),
  Object.freeze({ key: 'dono', title: 'Dono', short: 'dono' }),
  Object.freeze({ key: 'memb', title: 'Membros', short: 'memb' }),
  Object.freeze({ key: 'ferramentas', title: 'Ferramentas', short: 'ferramentas' }),
  Object.freeze({ key: 'fig', title: 'Figurinhas', short: 'fig' }),
  Object.freeze({ key: 'alteradores', title: 'Alteradores', short: 'alteradores' }),
  Object.freeze({ key: 'rpg', title: 'RPG', short: 'rpg' }),
  Object.freeze({ key: 'vip', title: 'VIP', short: 'vip' }),
  Object.freeze({ key: 'utilidades', title: 'Utilidades', short: 'utils' }),
]);

export const SUBMENU_KEYS = Object.freeze(SUBMENUS.map((entry) => entry.key));

const SUBMENU_BY_KEY = new Map(SUBMENUS.map((entry) => [entry.key, entry]));

/**
 * Atalhos conhecidos para submenus criados por plugins. O catálogo fixo tem
 * prioridade; isto cobre nomes comuns como `configuracoes` e `diversao`.
 */
const SHORT_NAMES = Object.freeze({
  administracao: 'adm',
  admin: 'adm',
  configuracoes: 'config',
  configuracao: 'config',
  diversao: 'fun',
  downloads: 'down',
  figurinhas: 'fig',
  membros: 'memb',
  moderacao: 'mod',
  rpg: 'rpg',
  utilidades: 'utils',
  vip: 'vip',
});

/** Título humano do submenu (`utilidades` → `Utilidades`). */
export function menuTitle(key) {
  return SUBMENU_BY_KEY.get(menuSlug(key))?.title ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/** Nome seguro para comando: sem acentos, minúsculo e só letras/números. */
export function menuSlug(key) {
  return String(key)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function overlaps(candidate, others) {
  return others.some((other) => other.startsWith(candidate) || candidate.startsWith(other));
}

function shortestUniquePrefix(slug, others) {
  for (let length = 3; length <= slug.length; length += 1) {
    const candidate = slug.slice(0, length);
    if (!overlaps(candidate, others)) return candidate;
  }

  return slug;
}

/**
 * Metadados do comando de um submenu: nome curto exibido no `!menu`,
 * comando (`!menuutils`) e todas as formas aceitas (`utils`, `util`, ...).
 */
export function menuMeta(key, allKeys = [key]) {
  const slug = menuSlug(key);
  const catalog = SUBMENU_BY_KEY.get(slug);
  const others = allKeys.map(menuSlug).filter((other) => other !== slug);
  const preferred = catalog?.short ?? SHORT_NAMES[slug] ?? shortestUniquePrefix(slug, others);
  const short = overlaps(preferred, others) ? shortestUniquePrefix(slug, others) : preferred;
  const aliases = new Set([short, slug]);

  for (let length = 3; length < slug.length; length += 1) {
    const candidate = slug.slice(0, length);
    if (!overlaps(candidate, others)) aliases.add(candidate);
  }

  return Object.freeze({
    key,
    slug,
    short,
    command: `${MENU_PREFIX}${short}`,
    aliases: Object.freeze([...aliases].sort()),
  });
}

/** Reduces a JID to the `@user` token WhatsApp uses for mentions. */
function mentionLabel(jid) {
  const user = String(jid ?? '')
    .split('@')[0]
    .split(':')[0]
    .trim();

  return user === '' ? null : `@${user}`;
}

function header(botName, userLabel) {
  return [
    `╭┈⊰ 🌸 『 *${botName}* 』`,
    `${EDGE}Olá, ${userLabel}!`,
    BOTTOM_BORDER,
  ].join('\n');
}

function formatMain(prefix, botName, userLabel, groups, keys) {
  const lines = [header(botName, userLabel), '', `${TOP_BORDER}${SEPARATOR_ICON} *MENU PRINCIPAL*`, EDGE];

  if (groups.length === 0) {
    lines.push(`${EDGE}🔍 Nenhum comando por aqui ainda.`);
  }

  for (const group of groups) {
    lines.push(`${EDGE}${ITEM_ICON}${prefix}${menuMeta(group.menu, keys).command}`);
  }

  lines.push(BOTTOM_BORDER);

  return lines.join('\n');
}

function formatSubmenu(prefix, botName, userLabel, group) {
  const lines = [header(botName, userLabel), '', `${TOP_BORDER}${SEPARATOR_ICON} *${menuTitle(group.menu).toUpperCase()}*`, EDGE];

  if (group.items.length === 0) {
    lines.push(
      `${EDGE}🔍 Nenhum comando por aqui ainda.`,
      EDGE,
      `${EDGE}🔙 *Volte ao menu*`,
      `${EDGE}${ITEM_ICON}${prefix}${MENU_PREFIX}`,
      BOTTOM_BORDER,
    );

    return lines.join('\n');
  }

  const sections = groupBySection(group.items, group.sections ?? []);

  for (const [index, section] of sections.entries()) {
    if (section.title) {
      if (index > 0) lines.push(EDGE);
      lines.push(`${EDGE}${SEPARATOR_ICON} *${section.title.toUpperCase()}*`);
    }

    for (const entry of section.items) {
      if (entry.name === MENU_PREFIX) continue;

      lines.push(`${EDGE}${ITEM_ICON}${prefix}${entry.name}`);
    }
  }

  lines.push(
    EDGE,
    `${EDGE}📖 *Tutorial*`,
    `${EDGE}${ITEM_ICON}${prefix}${HELP_COMMAND} <comando>`,
    BOTTOM_BORDER,
  );

  return lines.join('\n');
}

/**
 * Divide os itens do submenu em seções. Com menos de duas seções o submenu
 * continua plano (sem cabeçalho), para não repetir o título. Comandos sem
 * seção aparecem primeiro, também sem cabeçalho.
 */
export function groupBySection(items, sections = []) {
  if (sections.length < 2) return [{ title: null, items: [...items] }];

  const buckets = new Map(sections.map((title) => [title, []]));
  const loose = [];

  for (const entry of items) {
    const bucket = entry.section ? buckets.get(entry.section) : null;

    if (bucket) bucket.push(entry);
    else loose.push(entry);
  }

  const groups = [];

  if (loose.length > 0) groups.push({ title: null, items: loose });

  for (const [title, list] of buckets) {
    if (list.length > 0) groups.push({ title, items: list });
  }

  return groups;
}

function visibleEntries(entries, owner) {
  return entries.filter((entry) => owner || !entry.hidden);
}

export function groupByMenu(entries) {
  const groups = new Map();

  for (const entry of entries) {
    const group = groups.get(entry.menu) ?? { items: [], sections: [] };
    group.items.push(entry);

    if (entry.section && !group.sections.includes(entry.section)) {
      group.sections.push(entry.section);
    }

    groups.set(entry.menu, group);
  }

  return [...groups.entries()]
    .map(([menu, group]) => ({
      menu,
      items: [...group.items].sort((a, b) => a.name.localeCompare(b.name)),
      sections: [...group.sections],
    }))
    .sort((a, b) => a.menu.localeCompare(b.menu));
}

/**
 * Host-owned `!menu`: vitrine dos comandos em submenus.
 * Cada comando declara `menu: 'nome'`; o `!menu` lista um comando por
 * submenu (`!menu<atalho>`), só os que têm pelo menos um comando visível
 * para quem chamou. Submenus vazios existem, mas não aparecem no menu.
 */
export function createMenuHandler({
  getCommands,
  getOwnerJids = () => [],
  getPrefix = () => '!',
  getBotName = () => 'Yui',
  getUserName = () => 'Usuário',
  getMenuMedia = () => null,
} = {}) {
  function catalogFor(senderJid, senderJids) {
    const all = getCommands() ?? [];
    const owner = isOwner(senderJids ?? senderJid, getOwnerJids());
    const groups = groupByMenu(visibleEntries(all, owner));
    const keys = [...new Set([...SUBMENU_KEYS, ...all.map((entry) => entry.menu)])].sort();

    return { all, groups, keys };
  }

  function resolveKey(keys, key) {
    const wanted = menuSlug(key);

    return keys.find((candidate) => menuMeta(candidate, keys).aliases.includes(wanted)) ?? null;
  }

  function commandKey(name) {
    const all = getCommands() ?? [];
    const keys = [...new Set([...SUBMENU_KEYS, ...all.map((entry) => entry.menu)])];

    if (name.startsWith(MENU_PREFIX) && name.length > MENU_PREFIX.length) {
      return name.slice(MENU_PREFIX.length);
    }

    return keys.find((key) => menuMeta(key, keys).command === name) ?? null;
  }

  /** Envia o texto com a mídia configurada quando possível; cai no texto se falhar. */
  async function deliver(text, reply, sendMedia, mentions = []) {
    const options = mentions.length > 0 ? { mentions } : undefined;
    const media = getMenuMedia?.();

    if (!media || typeof sendMedia !== 'function') return reply(text, options);

    const content = {
      type: media.type,
      media: media.data,
      mimetype: media.mimetype,
    };

    if (media.type === 'video') content.gifPlayback = true;

    if (text.length <= CAPTION_LIMIT) {
      try {
        await sendMedia({ ...content, caption: text }, options);
        return null;
      } catch {
        return reply(text, options);
      }
    }

    try {
      await sendMedia(content, options);
    } catch {
      return reply(text, options);
    }

    return reply(text, options);
  }

  function greeting(senderJid, senderName) {
    return {
      label: mentionLabel(senderJid) ?? senderName ?? getUserName(),
      mentions: senderJid ? [senderJid] : [],
    };
  }

  async function run({ senderJid, senderJids, senderName, reply, sendMedia }) {
    const prefix = getPrefix();
    const { groups, keys } = catalogFor(senderJid, senderJids);
    const { label, mentions } = greeting(senderJid, senderName);
    const text = formatMain(prefix, getBotName(), label, groups, keys);

    return deliver(text, reply, sendMedia, mentions);
  }

  async function showSubmenu({ key, senderJid, senderJids, senderName, reply, sendMedia }) {
    const prefix = getPrefix();
    const { all, groups, keys } = catalogFor(senderJid, senderJids);
    const { label, mentions } = greeting(senderJid, senderName);
    const options = mentions.length > 0 ? { mentions } : undefined;
    const canonical = resolveKey(keys, key);
    const notFound = () => reply(
      `🤔 Não tem nada em *${key}*.\n\n${formatMain(prefix, getBotName(), label, groups, keys)}`,
      options,
    );

    if (!canonical) return notFound();

    const group = groups.find((item) => item.menu === canonical);

    if (group) {
      return deliver(
        formatSubmenu(prefix, getBotName(), label, group),
        reply,
        sendMedia,
        mentions,
      );
    }

    // Submenu só com comandos `hidden` continua invisível para não-donos.
    if (all.some((entry) => entry.menu === canonical)) return notFound();

    return deliver(
      formatSubmenu(prefix, getBotName(), label, { menu: canonical, items: [] }),
      reply,
      sendMedia,
      mentions,
    );
  }

  return Object.freeze({ run, showSubmenu, commandKey });
}
