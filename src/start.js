import { parseCliArgs } from './internal/shared/cli-args.js';
import { createLogger } from './internal/shared/logger.js';
import { config } from './config.js';
import { startHeartbeat } from './internal/process/heartbeat.js';
import { UPDATE_RESTART_EXIT_CODE } from './internal/process/supervisor-policy.js';
import { createUpdater } from './internal/update/updater.js';
import { createPluginHost } from './internal/plugins/host.js';
import { createWhatsAppClient } from './internal/whatsapp/client.js';

const TERMINAL_EXIT_CODE = 78;
const FORCED_EXIT_TIMEOUT_MS = 10_000;

let bot = null;
let host = null;
let heartbeat = null;
let updater = null;
let shutdownPromise = null;
let isShuttingDown = false;
let pendingRestart = false;

function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;

  isShuttingDown = true;
  console.info(`Encerrando bot (${signal})...`);
  heartbeat?.stop();

  shutdownPromise = (async () => {
    if (host) {
      try {
        await host.stopPlugins();
      } catch {
        // Plugin teardown must never block shutdown.
      }
    }

    if (bot) await bot.stop();

    if (host) host.close();
  })();

  return shutdownPromise;
}

function exitAfterShutdown(code, signal) {
  const timer = setTimeout(() => process.exit(code), FORCED_EXIT_TIMEOUT_MS);

  void shutdown(signal)
    .catch(() => {})
    .finally(() => {
      clearTimeout(timer);
      process.exit(code);
    });
}

/**
 * Graceful restart requested by the update command. The supervisor treats
 * `UPDATE_RESTART_EXIT_CODE` as an intentional respawn.
 */
function requestRestart() {
  if (pendingRestart || isShuttingDown) return;

  pendingRestart = true;
  console.info('Reiniciando para aplicar a atualização...');

  const timer = setTimeout(() => process.exit(UPDATE_RESTART_EXIT_CODE), FORCED_EXIT_TIMEOUT_MS);

  void shutdown('update')
    .catch(() => {})
    .finally(() => {
      clearTimeout(timer);
      process.exit(UPDATE_RESTART_EXIT_CODE);
    });
}

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error(`Erro não tratado: ${message}`);
  exitAfterShutdown(1, 'unhandledRejection');
});

process.on('uncaughtException', (error) => {
  console.error(`Exceção não capturada: ${error.message}`);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void shutdown(signal).catch(() => {
      process.exitCode = 1;
    });
  });
}

async function main() {
  const cliArgs = parseCliArgs(process.argv);
  const logger = createLogger({ level: 'debug' });

  updater = createUpdater({
    projectDir: process.cwd(),
    repo: config.updateRepo,
    branch: config.updateBranch,
    updateDir: config.updateDir,
  });

  // Runs before the database or WhatsApp sockets open. If the previous update
  // already failed to boot enough times, this restores the old tree and exits
  // for the supervisor to respawn into the restored code.
  const boot = updater.beginBoot();

  if (boot.rolledBack) {
    logger.error(`Atualização revertida para ${boot.to}; reiniciando com a versão anterior.`);
    process.exit(UPDATE_RESTART_EXIT_CODE);
  }

  bot = createWhatsAppClient(
    { ...config, usePairingCode: cliArgs.usePairingCode },
    { onTerminal: () => exitAfterShutdown(TERMINAL_EXIT_CODE, 'terminal') },
  );

  host = createPluginHost({ client: bot.raw, config, logger, updater, requestRestart });
  bot.setMessageDispatcher((event) => host.handleMessage(event));
  bot.raw.on('connection', (event) => {
    if (event?.status !== 'open') return;

    host.notifyConnectionOpen().catch((error) => {
      logger.error(`Falha ao iniciar plugins: ${error.message}`);
    });
  });

  heartbeat = startHeartbeat({
    onError: (error) => console.error(`Falha ao enviar heartbeat: ${error.message}`),
  });

  await host.start();
  await bot.start();

  // The connection is up: the update applied on the previous run is healthy.
  updater.confirmBoot();
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : 'erro desconhecido';
  console.error(`Falha ao iniciar o bot: ${message}`);

  if (isShuttingDown) {
    process.exitCode = 1;
    return;
  }

  exitAfterShutdown(1, 'startup_failure');
});
