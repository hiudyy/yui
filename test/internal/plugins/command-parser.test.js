import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bindArguments,
  parseCommandText,
  tokenizeArgs,
} from '../../../src/internal/plugins/command-parser.js';

test('tokenizeArgs separa palavras por espaços', () => {
  assert.deepEqual(tokenizeArgs('  a  b\tc\n'), ['a', 'b', 'c']);
});

test('tokenizeArgs agrupa com aspas simples e duplas', () => {
  assert.deepEqual(tokenizeArgs('set "bom dia" \'tudo bem\''), ['set', 'bom dia', 'tudo bem']);
});

test('tokenizeArgs aceita aspas vazias e mistas', () => {
  assert.deepEqual(tokenizeArgs('"" a"b"'), ['', 'a"b"']);
});

test('tokenizeArgs devolve vazio para texto ausente', () => {
  assert.deepEqual(tokenizeArgs(undefined), []);
  assert.deepEqual(tokenizeArgs(''), []);
});

test('parseCommandText extrai nome, args brutos e tokens', () => {
  const parsed = parseCommandText('!welcome set "bom dia"', { prefix: '!' });

  assert.deepEqual(parsed, {
    name: 'welcome',
    rawArgs: 'set "bom dia"',
    tokens: ['set', 'bom dia'],
  });
});

test('parseCommandText exige o prefixo na posição inicial', () => {
  assert.equal(parseCommandText(' !ping', { prefix: '!' }), null);
  assert.equal(parseCommandText('ping', { prefix: '!' }), null);
  assert.equal(parseCommandText('?ping', { prefix: '!' }), null);
});

test('parseCommandText devolve null quando não há nome', () => {
  assert.equal(parseCommandText('!', { prefix: '!' }), null);
  assert.equal(parseCommandText('!   ', { prefix: '!' }), null);
  assert.equal(parseCommandText(undefined, { prefix: '!' }), null);
});

test('parseCommandText aceita prefixo multichar e mantém a caixa do nome', () => {
  const parsed = parseCommandText('//ping', { prefix: '//' });

  assert.equal(parsed.name, 'ping');
  assert.equal(parseCommandText('!PING', { prefix: '!' }).name, 'PING');
});

test('bindArguments aplica padrões e marca obrigatórios', () => {
  const result = bindArguments(['on'], [
    { name: 'action', type: 'string', required: true, choices: ['on', 'off'] },
    { name: 'text', type: 'string', rest: true },
  ]);

  assert.equal(result.error, null);
  assert.deepEqual(result.args, { action: 'on' });
  assert.equal(Object.isFrozen(result.args), true);
});

test('bindArguments junta o remainder no argumento rest', () => {
  const result = bindArguments(['set', 'bom', 'dia', 'a', 'todos'], [
    { name: 'action' },
    { name: 'text', rest: true },
  ]);

  assert.deepEqual(result.args, { action: 'set', text: 'bom dia a todos' });
});

test('bindArguments converte números e booleanos', () => {
  const result = bindArguments(['3', 'true'], [
    { name: 'count', type: 'number' },
    { name: 'force', type: 'boolean' },
  ]);

  assert.deepEqual(result.args, { count: 3, force: true });
});

test('bindArguments usa default quando o token falta', () => {
  const result = bindArguments([], [{ name: 'limit', type: 'number', default: 10 }]);

  assert.deepEqual(result.args, { limit: 10 });
});

test('bindArguments reprova obrigatório ausente', () => {
  const result = bindArguments([], [{ name: 'action', required: true }]);

  assert.match(result.error, /Falta o argumento "action"/);
  assert.equal(result.args, null);
});

test('bindArguments reprova valor fora de choices', () => {
  const result = bindArguments(['talvez'], [{ name: 'action', choices: ['on', 'off'] }]);

  assert.match(result.error, /"action" deve ser um de: on, off/);
});

test('bindArguments reprova número e booleano inválidos', () => {
  assert.match(bindArguments(['abc'], [{ name: 'n', type: 'number' }]).error, /número/);
  assert.match(bindArguments(['sim'], [{ name: 'b', type: 'boolean' }]).error, /true ou false/);
});

test('bindArguments reprova argumentos demais quando há spec explícita', () => {
  const result = bindArguments(['a', 'b'], [{ name: 'first' }]);

  assert.match(result.error, /Argumentos demais/);
});

test('bindArguments sem specs ignora tokens extras', () => {
  const result = bindArguments(['a', 'b'], undefined);

  assert.deepEqual(result.args, {});
  assert.equal(result.error, null);
});

test('bindArguments reprova definição de argumento inválida', () => {
  const result = bindArguments(['a'], [{ required: true }]);

  assert.match(result.error, /Definição de argumento inválida/);
});
