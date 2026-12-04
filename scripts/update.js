import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../src/config.js';
import { createUpdater } from '../src/internal/update/updater.js';

const projectDir = process.cwd();
const args = process.argv.slice(2);
const subcommand = (args[0] ?? 'apply').toLowerCase();
const channelArg = subcommand === 'beta' || subcommand === 'stable' ? subcommand : args[1]?.toLowerCase();

function log(message = '') {
  console.log(message);
}

function checkpointDatabase() {
  for (const name of ['data/yui.sqlite']) {
    const file = join(projectDir, name);

    if (!existsSync(file)) continue;

    try {
      const db = new DatabaseSync(file);

      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      db.close();
    } catch {
      // The bot may hold the database; the copy still includes the WAL.
    }
  }
}

function formatDate(at) {
  return Number.isFinite(at) ? new Date(at).toLocaleString('pt-BR') : '—';
}

async function runCheck(updater, channel) {
  const result = await updater.check({ channel });

  log(`📦 Canal: ${channel}`);

  if (result.unavailable) {
    log(`⚠️  ${result.reason}`);
    return 0;
  }

  log(`• Atual: ${result.current}`);
  if (result.latest) log(`• Última: ${result.latest}`);
  if (result.tag) log(`• Referência: ${result.tag}`);
  log(`• Status: ${result.upToDate ? 'já está atualizado' : 'atualização disponível'}`);

  return 0;
}

async function runApply(updater, channel) {
  log(`🔎 Verificando o canal ${channel}...`);

  const result = await updater.apply({
    channel,
    allowNoSupervisor: true,
    beforeBackup: checkpointDatabase,
  });

  if (result.upToDate) {
    log(`✅ Já está na última versão do canal ${channel}${result.latest ? ` (${result.latest})` : ''}.`);
    return 0;
  }

  log('');
  log('✅ Atualização aplicada!');
  log(`• De: ${result.from}`);
  log(`• Para: ${result.to}`);

  if (result.ranNpmCi) log('• Dependências reinstaladas (npm ci).');

  log('');
  log('⚠️  O bot não está sob o supervisor (este comando é o fallback).');
  log('   Inicie/reinicie manualmente com: npm start');

  return 0;
}

async function runRollback(updater) {
  const result = await updater.rollback();

  log(`↩️ Rollback aplicado (${result.backupDir}).`);
  log('   Inicie/reinicie manualmente com: npm start');

  return 0;
}

function runStatus(updater) {
  const status = updater.status();

  log('🔄 Atualização do bot');
  log(`• Versão em disco: ${status.version}`);
  log(`• Instalada: ${status.installed ? `${status.installed.version} (${status.installed.channel})` : 'não registrada'}`);
  if (status.pending) log(`• Pendente: ${status.pending.from} → ${status.pending.to}`);
  if (status.lastCheck) log(`• Último check: ${formatDate(status.lastCheck.at)} (${status.lastCheck.channel})`);
  log(`• Backups: ${status.backups.length}`);

  return 0;
}

async function main() {
  const updater = createUpdater({
    projectDir,
    repo: config.updateRepo,
    branch: config.updateBranch,
    updateDir: config.updateDir,
    hasIpc: false,
  });

  if (subcommand === 'help' || subcommand === 'ajuda') {
    log('Uso: npm run update [check|status|beta|stable|rollback]');
    return 0;
  }

  if (subcommand === 'check') return runCheck(updater, channelArg === 'beta' ? 'beta' : 'stable');
  if (subcommand === 'status') return runStatus(updater);
  if (subcommand === 'rollback' || subcommand === 'reverter') return runRollback(updater);

  const channel = channelArg === 'beta' ? 'beta' : 'stable';

  return runApply(updater, channel);
}

main().then(
  (code) => process.exit(code ?? 0),
  (error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  },
);
