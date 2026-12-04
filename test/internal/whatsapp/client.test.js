import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createWhatsAppClient, withTimeout } from '../../../src/internal/whatsapp/client.js';

const CONFIG = {
  sessionId: 'test-session',
  storePath: join(tmpdir(), 'yui-unused.sqlite'),
  logLevel: 'error',
};

class FakeClient extends EventEmitter {
  constructor(send) {
    super();
    this.message = { send };
    this.connectCalls = 0;
    this.disconnectCalls = 0;
  }

  async connect() {
    this.connectCalls += 1;
  }

  async disconnect() {
    this.disconnectCalls += 1;
  }
}

function createGuardSpy() {
  const calls = { start: 0, stop: 0, connections: [], failures: [] };
  return {
    calls,
    options: null,
    start() {
      calls.start += 1;
    },
    stop() {
      calls.stop += 1;
    },
    handleConnection(event) {
      calls.connections.push(event);
    },
    handleConnectFailure(error) {
      calls.failures.push(error);
    },
  };
}

function createHarness(
  sendImpl = async () => ({ id: 'sent-message-id' }),
  { config = {}, pairingCodeHandler = async () => 'ABCD1234', onTerminal } = {},
) {
  const sends = [];
  const qrCodes = [];
  const destroyed = [];
  const guard = createGuardSpy();
  const client = new FakeClient(async (...args) => {
    sends.push(args);
    return sendImpl(...args);
  });
  const store = { destroy: async () => { destroyed.push(true); } };
  const logger = { info() {}, warn() {}, error() {} };
  const bot = createWhatsAppClient({ ...CONFIG, ...config }, {
    clientFactory: () => client,
    storeFactory: () => store,
    loggerFactory: () => logger,
    qrRenderer: (qr, options) => qrCodes.push({ qr, options }),
    pairingCodeHandler,
    guardFactory: (_client, _logger, options) => {
      guard.options = options;
      return guard;
    },
    onTerminal,
  });

  return { bot, client, store, guard, sends, qrCodes, destroyed };
}

function createMessageEvent() {
  return {
    key: {
      id: 'message-id',
      remoteJid: '5511999999999@s.whatsapp.net',
      fromMe: false,
    },
    message: { conversation: '!ping' },
  };
}

test('modo --code usa auth_qr como gatilho e não renderiza QR', async () => {
  let handlerCalls = 0;
  const harness = createHarness(undefined, {
    config: { usePairingCode: true },
    pairingCodeHandler: async () => {
      handlerCalls += 1;
      return 'ABCD1234';
    },
  });

  harness.client.emit('auth_qr', { qr: 'qr-value', ttlMs: 20_000 });
  await setImmediate();

  assert.equal(handlerCalls, 1);
  assert.deepEqual(harness.qrCodes, []);
});

test('modo --code solicita o código apenas uma vez por ciclo de pareamento', async () => {
  let handlerCalls = 0;
  const harness = createHarness(undefined, {
    config: { usePairingCode: true },
    pairingCodeHandler: async () => {
      handlerCalls += 1;
      return 'ABCD1234';
    },
  });

  harness.client.emit('auth_qr', { qr: 'qr-1', ttlMs: 20_000 });
  harness.client.emit('auth_qr', { qr: 'qr-2', ttlMs: 20_000 });
  await setImmediate();

  assert.equal(handlerCalls, 1);
});

test('modo --code re-solicita o código quando forceManual dispara', async () => {
  let handlerCalls = 0;
  const harness = createHarness(undefined, {
    config: { usePairingCode: true },
    pairingCodeHandler: async () => {
      handlerCalls += 1;
      return 'ABCD1234';
    },
  });

  harness.client.emit('auth_qr', { qr: 'qr-value', ttlMs: 20_000 });
  await setImmediate();
  harness.client.emit('auth_pairing_required', { forceManual: true });
  await setImmediate();

  assert.equal(handlerCalls, 2);
});

test('start no modo --code conecta sem esperar connection open', async () => {
  const harness = createHarness(undefined, { config: { usePairingCode: true } });

  await harness.bot.start();

  assert.equal(harness.client.connectCalls, 1);
});

test('evento connection é encaminhado ao guard', () => {
  const harness = createHarness();
  const event = { status: 'close', reason: 'network', code: 1006 };

  harness.client.emit('connection', event);

  assert.deepEqual(harness.guard.calls.connections, [event]);
});

test('onTerminal é repassado ao guard', () => {
  const events = [];
  const harness = createHarness(undefined, {
    onTerminal: (event) => events.push(event),
  });

  harness.guard.options.onTerminal({ reason: 'logout', code: null, isLogout: true });

  assert.deepEqual(events, [{ reason: 'logout', code: null, isLogout: true }]);
});

test('stop não rejeita quando disconnect e store falham', async () => {
  const harness = createHarness();
  harness.client.disconnect = async () => {
    throw new Error('disconnect failed');
  };
  harness.store.destroy = async () => {
    throw new Error('store failed');
  };

  await assert.doesNotReject(harness.bot.stop());
});

test('stop não trava quando o disconnect nunca resolve', async () => {
  const harness = createHarness(undefined, {
    config: { disconnectTimeoutMs: 10 },
  });
  harness.client.disconnect = () => new Promise(() => {});

  await harness.bot.stop();

  assert.equal(harness.destroyed.length, 1);
});

test('withTimeout resolve o resultado da ação', async () => {
  assert.equal(await withTimeout(async () => 'ok', 1_000), 'ok');
});

test('withTimeout rejeita quando a ação excede o limite', async () => {
  await assert.rejects(
    withTimeout(() => new Promise(() => {}), 10, 'teste'),
    /teste excedeu 10ms/,
  );
});

test('registra QR Code e encaminha mensagens ao dispatcher', async () => {
  const harness = createHarness();
  const seen = [];
  const event = createMessageEvent();

  harness.bot.setMessageDispatcher((incoming) => {
    seen.push(incoming);
    return null;
  });

  harness.client.emit('auth_qr', { qr: 'qr-value', ttlMs: 20_000 });
  harness.client.emit('message', event);
  await setImmediate();

  assert.deepEqual(harness.qrCodes, [{ qr: 'qr-value', options: { small: true } }]);
  assert.deepEqual(seen, [event]);
});

test('não encaminha mensagens próprias, status ou sem dispatcher', async () => {
  const harness = createHarness();
  const seen = [];

  harness.client.emit('message', createMessageEvent());
  await setImmediate();
  assert.deepEqual(seen, []);

  harness.bot.setMessageDispatcher((event) => {
    seen.push(event);
    return null;
  });

  const base = createMessageEvent();

  harness.client.emit('message', { ...base, key: { ...base.key, fromMe: true } });
  harness.client.emit('message', { ...base, key: { ...base.key, remoteJid: 'status@broadcast' } });
  await setImmediate();

  assert.deepEqual(seen, []);
});

test('shutdown aguarda a tarefa pendente e é idempotente', async () => {
  let resolveSend;
  const sendPromise = new Promise((resolve) => { resolveSend = resolve; });
  const harness = createHarness();
  let calls = 0;

  harness.bot.setMessageDispatcher(() => {
    calls += 1;
    return sendPromise;
  });

  harness.client.emit('message', createMessageEvent());
  await setImmediate();

  let stopped = false;
  const stopPromise = harness.bot.stop().then(() => { stopped = true; });
  await setImmediate();

  assert.equal(stopped, false);

  harness.client.emit('message', createMessageEvent());
  await setImmediate();

  assert.equal(calls, 1);

  resolveSend({ id: 'sent-message-id' });
  await stopPromise;
  await harness.bot.stop();

  assert.equal(stopped, true);
  assert.equal(harness.client.disconnectCalls, 1);
  assert.equal(harness.destroyed.length, 1);
});

test('falha inicial é tratada e shutdown cancela a reconexão agendada', async () => {
  const harness = createHarness();
  harness.client.connect = async () => { throw new Error('offline'); };

  await harness.bot.start();
  await harness.bot.stop();

  assert.equal(harness.client.connectCalls, 0);
  assert.equal(harness.client.disconnectCalls, 1);
  assert.equal(harness.destroyed.length, 1);
  assert.equal(harness.guard.calls.start, 1);
  assert.equal(harness.guard.calls.failures.length, 1);
  assert.equal(harness.guard.calls.stop, 1);
});
