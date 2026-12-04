import { isOwner } from './permissions.js';
import { code } from './ui.js';

const MAX_NOTES = 400;

function trimNotes(notes) {
  const text = typeof notes === 'string' ? notes.trim() : '';

  if (text === '') return '';
  return text.length > MAX_NOTES ? `${text.slice(0, MAX_NOTES)}…` : text;
}

function formatCheck(result, channel) {
  const lines = [`📦 *Update — canal ${channel}*`, '', `• *Atual:* ${result.current}`];

  if (result.latest) lines.push(`• *Última:* ${result.latest}`);
  if (result.tag) lines.push(`• *Referência:* ${code(result.tag)}`);

  lines.push(`• *Status:* ${result.upToDate ? 'já está atualizado ✅' : 'atualização disponível 🆕'}`);

  const notes = trimNotes(result.notes);

  if (!result.upToDate && notes) lines.push('', `📝 ${notes}`);

  return lines.join('\n');
}

function formatInstalled(installed) {
  if (!installed) return '_não registrada_';

  const channel = installed.channel === 'beta' ? 'beta' : 'stable';
  const when = Number.isFinite(installed.at) ? new Date(installed.at).toLocaleString('pt-BR') : null;

  return `${installed.version} (${channel})${when ? ` · ${when}` : ''}`;
}

function formatPending(pending) {
  if (!pending) return null;

  return `⏳ *Pendente:* ${pending.from} → ${pending.to} (${pending.channel}) — confirma no próximo boot.`;
}

function formatStatus({ status, channel, mode }) {
  const lines = [
    '🔄 *Atualização do bot*',
    '',
    `• *Versão em disco:* ${status.version}`,
    `• *Instalada:* ${formatInstalled(status.installed)}`,
    `• *Canal:* ${channel}`,
    `• *Modo:* ${mode}`,
  ];

  const pending = formatPending(status.pending);

  if (pending) lines.push(pending);

  if (status.lastCheck) {
    const when = Number.isFinite(status.lastCheck.at) ? new Date(status.lastCheck.at).toLocaleString('pt-BR') : '—';

    lines.push(`• *Último check:* ${when} (${status.lastCheck.channel ?? 'stable'})`);
  }

  lines.push(`• *Backups guardados:* ${status.backups.length}`);

  return lines.join('\n');
}

function helpText(prefix) {
  return [
    '🔄 *Atualizações*',
    '',
    `• *${prefix}update* — baixa e aplica a versão nova (canal atual)`,
    `• *${prefix}update check* — só verifica se há novidade`,
    `• *${prefix}update status* — versão, canal e backups`,
    `• *${prefix}update beta* — usa o código do branch main (teste)`,
    `• *${prefix}update stable* — volta para releases oficiais`,
    `• *${prefix}update rollback* — desfaz o último update`,
    '',
    'O bot baixa o código direto do GitHub (sem git), confere, faz backup e reinicia sozinho.',
  ].join('\n');
}

/**
 * Host-owned `!update` command (owner-only). `requestRestart` is supplied by
 * the worker and performs a graceful shutdown with RESTART_EXIT_CODE.
 */
export function createUpdateCommand({
  updater,
  getOwnerJids = () => [],
  getChannel = () => 'stable',
  setChannel = null,
  getMode = () => 'manual',
  requestRestart = null,
  beforeBackup = null,
  prefix = () => '!',
  logger = console,
} = {}) {
  function owners() {
    return getOwnerJids() ?? [];
  }

  function authorized(senderJids) {
    return isOwner(senderJids, owners());
  }

  async function runUpdate({ channel, reply }) {
    await reply(`🔎 Verificando atualizações no canal *${channel}*...`);

    let result;

    try {
      result = await updater.apply({ channel, beforeBackup });
    } catch (error) {
      logger?.error?.(`Falha no update: ${error.message}`);

      return reply(
        [
          '❌ *Não consegui atualizar.*',
          '',
          error.message,
          '',
          'Nada foi perdido: o bot continua na versão atual.',
        ].join('\n'),
      );
    }

    if (result.upToDate) {
      return reply(
        `✅ Já está na última versão do canal *${channel}*${result.latest ? ` (${result.latest})` : ''}.`,
      );
    }

    const lines = [
      '✅ *Atualização aplicada!*',
      '',
      `• *De:* ${result.from}`,
      `• *Para:* ${result.to}`,
      `• *Canal:* ${result.channel}`,
    ];

    if (result.ranNpmCi) lines.push('• Dependências reinstaladas (`npm ci`).');

    const notes = trimNotes(result.notes);

    if (notes) lines.push('', `📝 ${notes}`);

    if (typeof requestRestart === 'function') {
      lines.push('', '♻️ Reiniciando para aplicar...');
      await reply(lines.join('\n'));
      requestRestart();

      return null;
    }

    lines.push('', `⚠️ Sem supervisor ativo: reinicie o bot manualmente (${code('npm start')}).`);

    return reply(lines.join('\n'));
  }

  async function run({ tokens = [], senderJids = [], reply }) {
    if (owners().length === 0) {
      return reply('🚫 Nenhum dono configurado. Use o claim do !config primeiro.');
    }

    if (!authorized(senderJids)) {
      return reply('🚫 Apenas o dono pode atualizar o bot.');
    }

    if (!updater) {
      return reply('🚫 Atualização indisponível neste ambiente.');
    }

    const subcommand = (tokens[0] ?? '').toLowerCase();
    const activeChannel = getChannel() === 'beta' ? 'beta' : 'stable';

    if (subcommand === 'help' || subcommand === 'ajuda') {
      return reply(helpText(prefix()));
    }

    if (subcommand === 'status') {
      return reply(formatStatus({ status: updater.status(), channel: activeChannel, mode: getMode() }));
    }

    if (subcommand === 'check') {
      try {
        const result = await updater.check({ channel: activeChannel });

        return reply(formatCheck(result, activeChannel));
      } catch (error) {
        return reply(`❌ Não consegui verificar: ${error.message}`);
      }
    }

    if (subcommand === 'rollback' || subcommand === 'reverter') {
      try {
        updater.rollback();
      } catch (error) {
        return reply(`❌ ${error.message}`);
      }

      if (typeof requestRestart === 'function') {
        await reply('↩️ Rollback aplicado. Reiniciando com a versão anterior...');
        requestRestart();

        return null;
      }

      return reply(`↩️ Rollback aplicado. Reinicie o bot manualmente (${code('npm start')}).`);
    }

    if (subcommand === 'beta' || subcommand === 'stable') {
      if (typeof setChannel === 'function') setChannel(subcommand);

      return runUpdate({ channel: subcommand, reply });
    }

    if (subcommand === '' || subcommand === 'apply' || subcommand === 'update') {
      return runUpdate({ channel: activeChannel, reply });
    }

    return reply(`🤔 Opção desconhecida: *${subcommand}*.\n\n${helpText(prefix())}`);
  }

  return Object.freeze({ run });
}
