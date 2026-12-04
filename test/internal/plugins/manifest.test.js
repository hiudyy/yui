import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAPABILITIES,
  DEFAULT_TIMEOUT_MS,
  parseManifest,
  validateManifest,
} from '../../../src/internal/plugins/manifest.js';

function createManifest(overrides = {}) {
  return {
    id: 'welcome',
    name: 'Boas-vindas',
    version: '1.0.0',
    apiVersion: 1,
    description: 'Mensagens de boas-vindas e despedida.',
    entry: 'index.js',
    ...overrides,
  };
}

test('validateManifest aceita manifesto válido e aplica defaults', () => {
  const manifest = validateManifest(createManifest(), { dirName: 'welcome' });

  assert.equal(manifest.id, 'welcome');
  assert.equal(manifest.name, 'Boas-vindas');
  assert.equal(manifest.version, '1.0.0');
  assert.equal(manifest.apiVersion, 1);
  assert.equal(manifest.entry, 'index.js');
  assert.equal(manifest.timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.deepEqual(manifest.capabilities, []);
  assert.deepEqual(manifest.defaultConfig, {});
  assert.equal(Object.isFrozen(manifest), true);
  assert.equal(Object.isFrozen(manifest.capabilities), true);
  assert.equal(Object.isFrozen(manifest.defaultConfig), true);
});

test('validateManifest normaliza espaços e deduplica capabilities', () => {
  const manifest = validateManifest(createManifest({
    id: '  welcome  ',
    name: '  Boas-vindas  ',
    capabilities: ['messages.read', 'messages.read', 'db'],
  }));

  assert.equal(manifest.id, 'welcome');
  assert.equal(manifest.name, 'Boas-vindas');
  assert.deepEqual(manifest.capabilities, ['messages.read', 'db']);
});

test('validateManifest rejeita id diferente do nome da pasta', () => {
  assert.throws(
    () => validateManifest(createManifest(), { dirName: 'outro' }),
    /id.*nome da pasta/,
  );
});

test('validateManifest rejeita ids inválidos', () => {
  for (const id of ['Welcome', '-welcome', 'a', 'welcome_1', 'x'.repeat(33), '']) {
    assert.throws(() => validateManifest(createManifest({ id })), /id/, `id=${id}`);
  }
});

test('validateManifest rejeita name e description vazios', () => {
  assert.throws(() => validateManifest(createManifest({ name: '   ' })), /name/);
  assert.throws(() => validateManifest(createManifest({ description: '' })), /description/);
});

test('validateManifest rejeita versão fora do semver', () => {
  for (const version of ['1', '1.0', 'v1.0.0', '1.0.0.0', 'abc']) {
    assert.throws(() => validateManifest(createManifest({ version })), /version/, `version=${version}`);
  }
});

test('validateManifest rejeita apiVersion não suportada', () => {
  for (const apiVersion of [0, 2, 1.5, '1', null]) {
    assert.throws(
      () => validateManifest(createManifest({ apiVersion })),
      /apiVersion/,
      `apiVersion=${apiVersion}`,
    );
  }
});

test('validateManifest rejeita entry absoluto, com traversal ou extensão errada', () => {
  const invalidEntries = [
    '',
    '/etc/passwd',
    'C:\\plugin\\index.js',
    '../index.js',
    'dir/../../index.js',
    'index.txt',
    'index.js\0',
  ];

  for (const entry of invalidEntries) {
    assert.throws(() => validateManifest(createManifest({ entry })), /entry/, `entry=${entry}`);
  }
});

test('validateManifest aceita subdiretório e extensão .mjs', () => {
  const manifest = validateManifest(createManifest({ entry: 'dist/index.mjs' }));

  assert.equal(manifest.entry, 'dist/index.mjs');
});

test('validateManifest rejeita timeout fora do intervalo', () => {
  for (const timeoutMs of [999, 60_001, 1.5, '10000']) {
    assert.throws(
      () => validateManifest(createManifest({ timeoutMs })),
      /timeoutMs/,
      `timeoutMs=${timeoutMs}`,
    );
  }
});

test('validateManifest rejeita capabilities desconhecidas ou inválidas', () => {
  assert.throws(() => validateManifest(createManifest({ capabilities: 'db' })), /capabilities/);
  assert.throws(() => validateManifest(createManifest({ capabilities: ['db', 'nope'] })), /capabilities/);
  assert.throws(() => validateManifest(createManifest({ capabilities: [1] })), /capabilities/);
});

test('validateManifest aceita todas as capabilities conhecidas', () => {
  const manifest = validateManifest(createManifest({ capabilities: [...CAPABILITIES] }));

  assert.deepEqual(manifest.capabilities, [...CAPABILITIES]);
});

test('validateManifest aplica defaults de configSchema', () => {
  const manifest = validateManifest(createManifest());

  assert.deepEqual(manifest.configSchema, {});
  assert.equal(Object.isFrozen(manifest.configSchema), true);
});

test('validateManifest aceita configSchema válido', () => {
  const manifest = validateManifest(createManifest({
    configSchema: {
      template: { type: 'string', default: 'oi', description: 'Mensagem.' },
      mode: { type: 'string', choices: ['on', 'off'], default: 'on', secret: false },
      retries: { type: 'number', default: 3 },
      flag: { type: 'boolean', default: true, secret: true },
    },
  }));

  assert.equal(manifest.configSchema.mode.default, 'on');
  assert.deepEqual(manifest.configSchema.mode.choices, ['on', 'off']);
  assert.equal(manifest.configSchema.flag.secret, true);
});

test('validateManifest rejeita configSchema inválido', () => {
  assert.throws(() => validateManifest(createManifest({ configSchema: [] })), /configSchema/);
  assert.throws(
    () => validateManifest(createManifest({ configSchema: { get: { type: 'string', default: 'x' } } })),
    /reservada/,
  );
  assert.throws(
    () => validateManifest(createManifest({ configSchema: { 'a b': { type: 'string', default: 'x' } } })),
    /inválida/,
  );
  assert.throws(
    () => validateManifest(createManifest({ configSchema: { k: { type: 'date', default: 'x' } } })),
    /type/,
  );
  assert.throws(
    () => validateManifest(createManifest({ configSchema: { k: { type: 'string' } } })),
    /default/,
  );
  assert.throws(
    () => validateManifest(createManifest({ configSchema: { k: { type: 'string', default: 'x', choices: [] } } })),
    /choices/,
  );
  assert.throws(
    () => validateManifest(createManifest({ configSchema: { k: { type: 'string', default: 'y', choices: ['x'] } } })),
    /choices/,
  );
  assert.throws(
    () => validateManifest(createManifest({
      defaultConfig: { mode: 1 },
      configSchema: { mode: { type: 'string', default: 'on' } },
    })),
    /conflito/,
  );
});

test('validateManifest rejeita defaultConfig inválido ou não serializável', () => {
  assert.throws(() => validateManifest(createManifest({ defaultConfig: null })), /defaultConfig/);
  assert.throws(() => validateManifest(createManifest({ defaultConfig: [] })), /defaultConfig/);

  const circular = {};
  circular.self = circular;

  assert.throws(() => validateManifest(createManifest({ defaultConfig: circular })), /defaultConfig/);
});

test('validateManifest ignora campos desconhecidos', () => {
  const manifest = validateManifest(createManifest({ futureField: true }));

  assert.equal('futureField' in manifest, false);
});

test('validateManifest aceita source do GitHub e do GitLab', () => {
  const github = validateManifest(createManifest({
    source: 'https://github.com/dono/repo#path=plugins/welcome&ref=main',
  }));

  assert.equal(github.source, 'https://github.com/dono/repo#path=plugins/welcome&ref=main');

  const gitlab = validateManifest(createManifest({
    source: 'https://gitlab.example.com/grp/sub/repo/-/tree/dev/plugins/welcome',
  }));

  assert.equal(gitlab.source, 'https://gitlab.example.com/grp/sub/repo/-/tree/dev/plugins/welcome');
  assert.equal(validateManifest(createManifest()).source, null);
});

test('validateManifest rejeita source inválido', () => {
  for (const source of ['', '   ', 'http://github.com/a/b', 'https://github.com/a', 'https://github.com/a/b?x=1', 'lixo']) {
    assert.throws(() => validateManifest(createManifest({ source })), /source/, `source=${source}`);
  }
});

test('validateManifest valida minHostVersion', () => {
  assert.equal(validateManifest(createManifest({ minHostVersion: '1.2.3' })).minHostVersion, '1.2.3');
  assert.equal(validateManifest(createManifest()).minHostVersion, null);
  assert.throws(() => validateManifest(createManifest({ minHostVersion: 'v1.2.3' })), /minHostVersion/);
});

test('parseManifest valida JSON e propaga erro de JSON inválido', () => {
  const text = JSON.stringify(createManifest());

  assert.equal(parseManifest(text, { dirName: 'welcome' }).id, 'welcome');
  assert.throws(() => parseManifest('{ nope'), /JSON inválido/);
});