const TERMINAL_CODES = new Set([401, 405, 406, 516]);
const TERMINAL_REASONS = new Set(['client_disconnected']);

function getErrorType(error) {
  return error instanceof Error ? error.name : 'Error';
}

function getErrorCode(error) {
  return error?.code ?? error?.cause?.code ?? null;
}

/**
 * Equal-jitter exponential backoff: half fixed, half random.
 * Keeps retries from synchronizing while never exceeding the cap.
 */
export function computeBackoffDelay(attempt, { baseMs, maxMs, random = Math.random }) {
  const capMs = Math.min(maxMs, baseMs * 2 ** attempt);
  const halfMs = capMs / 2;
  return Math.floor(halfMs + random() * halfMs);
}

export function isTerminalDisconnect(event) {
  return Boolean(event?.isLogout)
    || TERMINAL_CODES.has(event?.code)
    || TERMINAL_REASONS.has(event?.reason);
}

export function createConnectionGuard(
  client,
  logger,
  {
    baseMs = 1_000,
    maxMs = 60_000,
    healthCheckIntervalMs = 15_000,
    healthCheckFailures = 3,
    onTerminal = () => {},
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    random = Math.random,
  } = {},
) {
  let attempts = 0;
  let reconnectTimer = null;
  let watchdogTimer = null;
  let stopped = false;
  let terminal = false;
  let recycling = false;
  let unhealthyChecks = 0;

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimer(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function stopWatchdog() {
    if (watchdogTimer !== null) {
      clearTimer(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function armTimer(callback, delayMs) {
    return setTimer(callback, delayMs);
  }

  function markTerminal(event) {
    if (terminal) return;

    terminal = true;
    clearReconnectTimer();
    stopWatchdog();

    const details = {
      reason: event?.reason ?? null,
      code: event?.code ?? null,
      isLogout: Boolean(event?.isLogout),
    };
    logger.error('Conexão encerrada pelo WhatsApp; repareamento manual necessário.', details);
    onTerminal(details);
  }

  async function recycle(reason) {
    if (stopped || terminal || recycling) return;

    recycling = true;
    let failure = null;

    try {
      logger.warn('Reciclando conexão com WhatsApp.', { reason });

      try {
        await client.disconnect();
      } catch (error) {
        logger.warn('Falha ao desconectar antes de reciclar.', { errorType: getErrorType(error) });
      }

      if (stopped || terminal) return;

      await client.connect();
      attempts = 0;
      unhealthyChecks = 0;
      logger.info('Conexão restabelecida após reciclagem.', { reason });
    } catch (error) {
      failure = error;
    } finally {
      recycling = false;
    }

    if (failure) {
      logger.error('Falha ao reciclar conexão.', {
        errorType: getErrorType(failure),
        reason,
      });
      scheduleReconnect(reason);
    }
  }

  function scheduleReconnect(reason) {
    if (stopped || terminal || recycling || reconnectTimer !== null) return;

    const delayMs = computeBackoffDelay(attempts, { baseMs, maxMs, random });
    attempts += 1;
    logger.warn('Agendando reconexão com WhatsApp.', { reason, attempt: attempts, delayMs });

    reconnectTimer = armTimer(() => {
      reconnectTimer = null;
      void recycle(reason);
    }, delayMs);
  }

  function checkHealth() {
    if (stopped || terminal || recycling) return;
    if (typeof client.getState !== 'function') return;

    let state;
    try {
      state = client.getState();
    } catch (error) {
      logger.warn('Falha ao consultar estado da conexão.', { errorType: getErrorType(error) });
      return;
    }

    if (!state?.registered) return;

    if (state.connected) {
      unhealthyChecks = 0;
      attempts = 0;
      return;
    }

    unhealthyChecks += 1;
    logger.warn('Conexão ausente detectada pelo watchdog.', {
      failures: unhealthyChecks,
      threshold: healthCheckFailures,
    });

    if (unhealthyChecks >= healthCheckFailures) {
      unhealthyChecks = 0;
      scheduleReconnect('watchdog');
    }
  }

  function scheduleWatchdogTick() {
    if (stopped) return;

    watchdogTimer = armTimer(() => {
      watchdogTimer = null;
      checkHealth();
      scheduleWatchdogTick();
    }, healthCheckIntervalMs);
  }

  function handleConnection(event) {
    if (stopped) return;

    if (event?.status === 'open') {
      attempts = 0;
      unhealthyChecks = 0;
      return;
    }

    if (recycling) return;

    if (isTerminalDisconnect(event)) {
      markTerminal(event);
      return;
    }

    scheduleReconnect(event?.reason ?? 'connection_closed');
  }

  function handleConnectFailure(error) {
    if (stopped || terminal) return;

    if (TERMINAL_CODES.has(getErrorCode(error))) {
      markTerminal({ reason: 'connect_error', code: getErrorCode(error) });
      return;
    }

    scheduleReconnect('connect_failure');
  }

  function start() {
    if (stopped || watchdogTimer !== null) return;
    scheduleWatchdogTick();
  }

  function stop() {
    stopped = true;
    clearReconnectTimer();
    stopWatchdog();
  }

  return {
    handleConnection,
    handleConnectFailure,
    start,
    stop,
    isTerminal: () => terminal,
  };
}