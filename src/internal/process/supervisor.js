import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  HEARTBEAT_CHECK_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
} from './heartbeat.js';
import {
  computeRestartDelay,
  isStableRun,
  isUpdateRestart,
  shouldRestart,
} from './supervisor-policy.js';

const WORKER_PATH = fileURLToPath(new URL('../../start.js', import.meta.url));
const SIGNAL_TIMEOUT_MS = 15_000;

export function createSupervisor({
  spawnFn = spawn,
  execPath = process.execPath,
  workerPath = WORKER_PATH,
  args = process.argv.slice(2),
  exit = (code) => process.exit(code),
  logger = console,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = Date.now,
  heartbeatCheckIntervalMs = HEARTBEAT_CHECK_INTERVAL_MS,
  heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
} = {}) {
  let worker = null;
  let stopping = false;
  let restartCount = 0;
  let restartTimer = null;
  let killTimer = null;
  let heartbeatTimer = null;
  let workerStartedAt = 0;
  let lastHeartbeatAt = 0;

  function clearTimers() {
    if (restartTimer !== null) {
      clearTimer(restartTimer);
      restartTimer = null;
    }

    if (killTimer !== null) {
      clearTimer(killTimer);
      killTimer = null;
    }

    if (heartbeatTimer !== null) {
      clearTimer(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function checkHeartbeat() {
    if (!worker || stopping) return;

    const silenceMs = now() - lastHeartbeatAt;

    if (silenceMs <= heartbeatTimeoutMs) return;

    logger.error(`[supervisor] worker sem heartbeat há ${silenceMs}ms; enviando SIGKILL.`);
    worker.kill('SIGKILL');
  }

  function scheduleHeartbeatCheck() {
    heartbeatTimer = setTimer(() => {
      heartbeatTimer = null;
      checkHeartbeat();
      scheduleHeartbeatCheck();
    }, heartbeatCheckIntervalMs);
  }

  function startWorker() {
    workerStartedAt = now();
    lastHeartbeatAt = now();
    const child = spawnFn(execPath, [workerPath, ...args], {
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    });
    worker = child;

    child.on('message', (message) => {
      if (message?.type === 'heartbeat') {
        lastHeartbeatAt = now();
      }
    });

    child.on('error', (error) => {
      logger.error(`[supervisor] falha ao iniciar o worker: ${error.message}`);
    });

    child.on('exit', (code, signal) => {
      if (worker === child) {
        worker = null;
      }

      if (stopping) {
        clearTimers();
        exit(code ?? 0);
        return;
      }

      const uptimeMs = now() - workerStartedAt;

      if (isStableRun(uptimeMs)) {
        restartCount = 0;
      }

      if (isUpdateRestart({ code }) && !stopping) {
        // Intentional restart after an update: respawn at once and do not
        // count it as instability (a broken update handles its own rollback
        // through the boot failure counter).
        logger.info('[supervisor] worker reiniciando para aplicar atualização...');
        restartTimer = setTimer(startWorker, 0);
        return;
      }

      if (!shouldRestart({ code })) {
        clearTimers();
        logger.error(`[supervisor] worker encerrou (código ${code ?? signal}); sem restart.`);
        exit(code ?? 1);
        return;
      }

      const delayMs = computeRestartDelay(restartCount);
      restartCount += 1;
      logger.error(
        `[supervisor] worker caiu (código ${code ?? signal}); reiniciando em ${delayMs}ms (tentativa ${restartCount}).`,
      );
      restartTimer = setTimer(startWorker, delayMs);
    });
  }

  function forwardSignal(signal) {
    if (stopping) return;

    stopping = true;
    clearTimers();

    if (!worker) {
      exit(0);
      return;
    }

    worker.kill(signal);

    killTimer = setTimer(() => {
      if (!worker) return;
      logger.error('[supervisor] worker não encerrou a tempo; enviando SIGKILL.');
      worker.kill('SIGKILL');
    }, SIGNAL_TIMEOUT_MS);
  }

  scheduleHeartbeatCheck();

  return {
    start: startWorker,
    forwardSignal,
    getWorker: () => worker,
  };
}

const isMainModule = Boolean(process.argv[1])
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const supervisor = createSupervisor();

  process.on('SIGINT', () => supervisor.forwardSignal('SIGINT'));
  process.on('SIGTERM', () => supervisor.forwardSignal('SIGTERM'));

  supervisor.start();
}