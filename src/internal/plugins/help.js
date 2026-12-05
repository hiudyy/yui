import { isOwner } from './permissions.js';
import { applyPrefix } from './ui.js';

const TYPE_LABELS = Object.freeze({
  string: 'texto',
  number: 'número',
  boolean: 'sim ou não',
});

const PERMISSION_BADGES = Object.freeze({ owner: '🔒', group_admin: '🛡️' });

const TOP_BORDER = '╭┈❁';
const BOTTOM_BORDER = '╰─┈┈┈┈┈◜❁◞┈┈┈┈┈─╯';
const EDGE = '┊';
const BULLET = '•.̇𖥨֗💖⭟';

function line(text = '') {
  return `${EDGE}${text}`;
}

function bullet(text) {
  return line(`${BULLET} ${text}`);
}

function badgeFor(entry) {
  const badge = PERMISSION_BADGES[entry.permission] ?? '';
  return badge ? ` ${badge}` : '';
}

function typeLabel(type) {
  return TYPE_LABELS[type] ?? String(type);
}

function formatArg(arg) {
  const hints = [];

  if (arg.required) hints.push('obrigatório');
  hints.push(typeLabel(arg.type));
  if (arg.rest) hints.push('aceita várias palavras');
  if (arg.choices) hints.push(`opções: ${arg.choices.join(', ')}`);
  if (arg.default !== undefined) hints.push(`padrão: ${arg.default}`);

  return `${arg.name} (${hints.join(', ')})`;
}

function restrictionLines(entry) {
  const lines = [];

  if (entry.permission === 'owner') lines.push('🔒 Só o dono pode usar');
  else if (entry.permission === 'group_admin') lines.push('🛡️ Só administradores do grupo podem usar');

  if (entry.scope === 'dm') lines.push('💬 Funciona só no privado');
  else if (entry.scope === 'group') lines.push('👥 Funciona só em grupos');

  return lines;
}

function formatDetail(prefix, entry) {
  const lines = [`${TOP_BORDER} *${prefix}${entry.name}*${badgeFor(entry)}`, EDGE];

  if (entry.description) {
    lines.push(line(applyPrefix(entry.description, prefix)));
  } else if (!entry.tutorial) {
    lines.push(line('Sem descrição cadastrada.'));
  }

  if (entry.tutorial) {
    if (entry.description) lines.push(EDGE);
    lines.push(line(applyPrefix(entry.tutorial, prefix)));
  }

  if (entry.usage) {
    lines.push(EDGE, line('⚙️ *Como usar*'), bullet(applyPrefix(entry.usage, prefix)));
  }

  if (Array.isArray(entry.args) && entry.args.length > 0) {
    lines.push(EDGE, line('📌 *O que informar*'));

    for (const arg of entry.args) lines.push(bullet(formatArg(arg)));
  }

  if (entry.examples.length > 0) {
    lines.push(EDGE, line(entry.examples.length === 1 ? '✨ *Exemplo*' : '✨ *Exemplos*'));

    for (const example of entry.examples) lines.push(bullet(applyPrefix(example, prefix)));
  }

  if (entry.aliases.length > 0) {
    lines.push(
      EDGE,
      line('🔁 *Também atende por*'),
      bullet(entry.aliases.map((alias) => prefix + alias).join(', ')),
    );
  }

  const restrictions = restrictionLines(entry);

  if (restrictions.length > 0) {
    lines.push(EDGE, ...restrictions.map(line));
  }

  if (entry.hidden) {
    lines.push(EDGE, line('🙈 Comando oculto: só o dono vê este aviso.'));
  }

  lines.push(BOTTOM_BORDER);

  return lines.join('\n');
}

function howToUse(prefix) {
  return `Use ${prefix}help <comando> para ver o tutorial.`;
}

function usageText(prefix) {
  return [
    `${TOP_BORDER} *Ajuda*`,
    EDGE,
    line('📖 Quer aprender a usar um comando?'),
    bullet(`${prefix}help <comando>`),
    EDGE,
    line('✨ *Exemplo*'),
    bullet(`${prefix}help ping`),
    BOTTOM_BORDER,
  ].join('\n');
}

/**
 * Host-owned `!help` / `!ajuda`: tutorial pontual de um comando.
 * Sem menu: sem alvo, mostra apenas o modo de uso. Comandos `hidden`
 * são indistinguíveis de inexistentes para não-donos.
 */
export function createHelpHandler({ getCommands, getOwnerJids = () => [], getPrefix = () => '!' }) {
  async function run({ tokens = [], senderJid, senderJids, reply }) {
    const prefix = getPrefix();
    const owner = isOwner(senderJids ?? senderJid, getOwnerJids());
    const [target] = tokens;

    if (!target) return reply(usageText(prefix));

    const name = target.toLowerCase();
    const entries = getCommands() ?? [];
    const command = entries.find((entry) => entry.name === name || entry.aliases.includes(name));

    if (!command || (command.hidden && !owner)) {
      return reply(`🤔 Não conheço o comando *${name}*.\n\n${howToUse(prefix)}`);
    }

    return reply(formatDetail(prefix, command));
  }

  return Object.freeze({ run });
}

export function helpUsage(prefix) {
  return usageText(prefix);
}
