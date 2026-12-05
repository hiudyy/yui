import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPrefix, bullets, bold, code, createUiHelpers, error, hint, italic, plural, success, title, warn } from '../../../src/internal/plugins/ui.js';

test('bold/italic/code cercam o texto', () => {
  assert.equal(bold('Plugins'), '*Plugins*');
  assert.equal(italic('Versão'), '_Versão_');
  assert.equal(code('!ping'), '`!ping`');
});

test('applyPrefix troca {prefix} pelo prefixo atual', () => {
  assert.equal(applyPrefix('{prefix}ping', '!'), '!ping');
  assert.equal(applyPrefix('{prefix}s3 e {prefix}s', '?'), '?s3 e ?s');
  assert.equal(applyPrefix('sem token', '!'), 'sem token');
  assert.equal(applyPrefix(undefined, '!'), undefined);
});

test('bullets junta itens com • e quebra de linha', () => {
  assert.equal(bullets(['a', 'b']), '• a\n• b');
  assert.equal(bullets([]), '');
  assert.equal(bullets(undefined), '');
});

test('title combina ícone e negrito', () => {
  assert.equal(title('🔌', 'Plugins (2)'), '🔌 *Plugins (2)*');
});

test('plural escolhe singular e plural', () => {
  assert.equal(plural(1, 'comando', 'comandos'), '1 comando');
  assert.equal(plural(2, 'comando', 'comandos'), '2 comandos');
  assert.equal(plural(0, 'comando', 'comandos'), '0 comandos');
});

test('prefixos de feedback', () => {
  assert.equal(error('Falhou'), '🚫 Falhou');
  assert.equal(success('Pronto'), '✅ Pronto');
  assert.equal(warn('Atenção'), '⚠️ Atenção');
  assert.equal(hint('Dica'), 'ℹ️ Dica');
});

test('createUiHelpers devolve objeto congelado com todas as funções', () => {
  const ui = createUiHelpers();

  assert.equal(Object.isFrozen(ui), true);
  assert.equal(ui.bold('x'), '*x*');
  assert.equal(ui.applyPrefix('{prefix}x', '/'), '/x');
  assert.equal(ui.plural(1, 'a', 'as'), '1 a');
});
