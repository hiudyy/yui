import { ConsoleLogger, createStore, WaClient } from 'zapo-js';
import { createSqliteStore } from '@zapo-js/store-sqlite';
import qrcode from 'qrcode-terminal';
import { createConnectionGuard } from './connection-guard.js';
import { isIncomingMessage } from './message-text.js';
import { requestAndDisplayPairingCode } from './pairing-code.js';
import { createPendingTaskTracker } from '../shared/pending-tasks.js';
import { prepareStorePath } from '../shared/store-path.js';
import { createStyler } from '../shared/terminal-style.js';

const STORE_PROVIDERS = Object.freeze({
  auth: 'sqlite',
  signal: 'sqlite',
  preKey: 'sqlite',
  session: 'sqlite',
  identity: 'sqlite',
  senderKey: 'sqlite',
  appState: 'sqlite',
  privacyToken: 'sqlite',
  messages: 'none',
  threads: 'none',
  contacts: 'none',
});

const TRANSPORT_RECONNECT_INTERVAL_MS = 2_000;
const DEFAULT_DISCONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_STORE_TIMEOUT_MS = 5_000;

function getErrorType(error) {
  return error instanceof Error ? error.name : 'Error';
}

export function withTimeout(action, timeoutMs, label = 'operação') {
  let timer = null;

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} excedeu ${timeoutMs}ms`)),
      timeoutMs,
    );
  });

  const operation = Promise.resolve().then(action);

  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function createSessionStore(storePath, logger) {
  prepareStorePath(storePath);

  return createStore({
    backends: {
      sqlite: createSqliteStore({ path: storePath, driver: 'node', logger }),
    },
    providers: STORE_PROVIDERS,
  });
}

function safeHandler(name, handler, logger) {
  return (...args) => {
    try {
      const result = handler(...args);

      if (result && typeof result.then === 'function') {
        result.catch((error) => {
          logger.error(`Falha no handler de ${name}.`, { errorType: getErrorType(error) });
        });
      }
    } catch (error) {
      logger.error(`Falha no handler de ${name}.`, { errorType: getErrorType(error) });
    }
  };
}

async function attempt(label, action, logger) {
  try {
    await action();
  } catch (error) {
    logger.warn(`Falha ao ${label}.`, { errorType: getErrorType(error) });
  }
}

export function createWhatsAppClient(
  {
    sessionId,
    storePath,
    logLevel,
    usePairingCode = false,
    reconnectBaseMs = 1_000,
    reconnectMaxMs = 60_000,
    healthCheckIntervalMs = 15_000,
    healthCheckFailures = 3,
    connectTimeoutMs = 20_000,
    disconnectTimeoutMs = DEFAULT_DISCONNECT_TIMEOUT_MS,
    storeTimeoutMs = DEFAULT_STORE_TIMEOUT_MS,
  },
  {
    clientFactory = (options, logger) => new WaClient(options, logger),
    storeFactory = createSessionStore,
    loggerFactory = (level) => new ConsoleLogger(level),
    qrRenderer = (qr, options) => qrcode.generate(qr, options),
    pairingCodeHandler = requestAndDisplayPairingCode,
    guardFactory = createConnectionGuard,
    onTerminal = () => {},
  } = {},
) {
  const logger = loggerFactory(logLevel);
  const terminal = createStyler(process.stdout);
  const store = storeFactory(storePath, logger);
  const client = clientFactory(
    {
      store,
      sessionId,
      reconnectIntervalMs: TRANSPORT_RECONNECT_INTERVAL_MS,
      maxReconnectAttempts: null,
      connectTimeoutMs,
    },
    logger,
  );
  const guard = guardFactory(client, logger, {
    baseMs: reconnectBaseMs,
    maxMs: reconnectMaxMs,
    healthCheckIntervalMs,
    healthCheckFailures,
    onTerminal,
  });
  const pendingTasks = createPendingTaskTracker();
  let messageDispatcher = null;
  let stopPromise = null;

  function setMessageDispatcher(dispatcher) {
    messageDispatcher = dispatcher;
  }

  let pairingPhone = null;
  let pairingInFlight = false;
  let pairingRequested = false;

  async function requestPairingCode() {
    if (pairingInFlight || pairingRequested) return;

    pairingInFlight = true;
    try {
      const code = await pairingCodeHandler(client, logger, {
        onPhone: (phone) => {
          pairingPhone = phone;
        },
        promptFn: pairingPhone ? async () => pairingPhone : undefined,
      });
      pairingRequested = code !== null;
    } catch (error) {
      logger.error('Falha ao solicitar código de pareamento.', { errorType: getErrorType(error) });
    } finally {
      pairingInFlight = false;
    }
  }

  client.on('auth_qr', safeHandler('auth_qr', ({ qr, ttlMs }) => {
    if (usePairingCode) {
      void requestPairingCode();
      return;
    }

    qrRenderer(qr, { small: true });
    const seconds = Math.ceil(ttlMs / 1_000);
    console.log(`${terminal.green('✓')} ${terminal.bold('QR Code')} gerado — ${terminal.dim(`válido por ${seconds}s`)}`);
    console.log(`  ${terminal.dim('WhatsApp → Aparelhos conectados → Conectar um aparelho')}`);
  }, logger));

  client.on('auth_paired', safeHandler('auth_paired', () => {
    logger.info('WhatsApp pareado com sucesso.');
  }, logger));

  client.on('auth_pairing_required', safeHandler('auth_pairing_required', ({ forceManual }) => {
    logger.warn('É necessário iniciar um novo pareamento.', { forceManual });

    if (usePairingCode && forceManual) {
      pairingRequested = false;
      void requestPairingCode();
    }
  }, logger));

  client.on('auth_passkey_required', safeHandler('auth_passkey_required', ({ hasSigner }) => {
    logger.error('O WhatsApp exigiu passkey; não há bypass headless.', { hasSigner });
  }, logger));

  client.on('connection', safeHandler('connection', (event) => {
    if (event.status === 'open') {
      logger.info('WhatsApp conectado.', { isNewLogin: event.isNewLogin });
    } else {
      logger.warn('WhatsApp desconectado.', {
        reason: event.reason,
        code: event.code,
        isLogout: event.isLogout,
      });
    }

    guard.handleConnection(event);
  }, logger));

  client.on('debug_client_error', safeHandler('debug_client_error', ({ error }) => {
    logger.error('Erro interno do cliente WhatsApp.', {
      errorType: getErrorType(error),
      message: error?.message,
    });
  }, logger));

  client.on('message', safeHandler('message', (event) => {
    if (!pendingTasks.isAccepting() || !messageDispatcher) return;
    if (!isIncomingMessage(event)) return;

    const task = Promise.resolve()
      .then(() => messageDispatcher(event))
      .catch((error) => {
        logger.error('Falha ao processar a mensagem.', { errorType: getErrorType(error) });
      });
    pendingTasks.track(task);
  }, logger));

  async function start() {
    guard.start();

    try {
      await client.connect();
    } catch (error) {
      logger.error('Falha ao conectar com WhatsApp.', { errorType: getErrorType(error) });
      guard.handleConnectFailure(error);
    }
  }

  function stop() {
    if (stopPromise) return stopPromise;

    stopPromise = (async () => {
      guard.stop();
      await attempt('drenar respostas pendentes', () => pendingTasks.drain(), logger);
      await attempt(
        'desconectar do WhatsApp',
        () => withTimeout(() => client.disconnect(), disconnectTimeoutMs, 'desconexão'),
        logger,
      );
      await attempt(
        'fechar o store',
        () => withTimeout(() => store.destroy(), storeTimeoutMs, 'fechamento do store'),
        logger,
      );
      logger.info('Bot encerrado.');
    })();

    return stopPromise;
  }

  return { start, stop, raw: client, setMessageDispatcher };
}