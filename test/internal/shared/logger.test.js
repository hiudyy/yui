import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLogger } from '../../../src/internal/shared/logger.js';

function createSink() {
  const entries = { debug: [], info: [], warn: [], error: [] };

  return {
    entries,
    debug: (...args) => entries.debug.push(args),
    info: (...args) => entries.info.push(args),
    warn: (...args) => entries.warn.push(args),
    error: (...args) => entries.error.push(args),
  };
}

test('createLogger respeita o nível mínimo', () => {
  const sink = createSink();
  const logger = createLogger({ level: 'warn', sink });

  logger.debug('d');
  logger.info('i');
  logger.warn('w');
  logger.error('e');

  assert.deepEqual(sink.entries.debug, []);
  assert.deepEqual(sink.entries.info, []);
  assert.deepEqual(sink.entries.warn, [['w']]);
  assert.deepEqual(sink.entries.error, [['e']]);
});

test('createLogger usa warn como nível padrão', () => {
  const sink = createSink();
  createLogger({ sink }).info('ignorado');

  assert.deepEqual(sink.entries.info, []);
});

test('createLogger prefixa a saída quando informado', () => {
  const sink = createSink();
  createLogger({ level: 'debug', prefix: '[plugin:ping]', sink }).info('olá');

  assert.deepEqual(sink.entries.info, [['[plugin:ping]', 'olá']]);
});

test('createLogger cai para o default em nível desconhecido', () => {
  const sink = createSink();
  const logger = createLogger({ level: 'barulhento', sink });

  logger.info('ignorado');
  logger.error('mostrado');

  assert.deepEqual(sink.entries.info, []);
  assert.deepEqual(sink.entries.error, [['mostrado']]);
});

test('createLogger não lança quando o sink não tem o método', () => {
  const logger = createLogger({ level: 'debug', sink: {} });

  assert.doesNotThrow(() => logger.info('sem método'));
});
