import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRepositoryStore,
  OFFICIAL_REPOSITORY,
  suggestRepositoryName,
} from '../../../src/internal/plugins/repositories.js';

function createFakeDb() {
  const values = new Map();

  return {
    kvGet: (id, key, fallback) => (values.has(`${id}:${key}`) ? values.get(`${id}:${key}`) : fallback),
    kvSet: (id, key, value) => values.set(`${id}:${key}`, value),
    values,
  };
}

test('o repositório oficial sempre existe e não é salvo', () => {
  const db = createFakeDb();
  const store = createRepositoryStore({ db });

  assert.deepEqual(store.list(), [OFFICIAL_REPOSITORY]);
  assert.equal(store.get('oficial'), OFFICIAL_REPOSITORY);
  assert.equal(db.values.size, 0);
});

test('adiciona, lista, busca e remove repositórios', () => {
  const store = createRepositoryStore({ db: createFakeDb(), now: () => 123 });

  const added = store.add({ name: 'meu-repo', source: 'https://github.com/owner/repo' });

  assert.equal(added.name, 'meu-repo');
  assert.equal(added.official, false);
  assert.equal(added.addedAt, 123);
  assert.equal(store.get('MEU-REPO').source, 'https://github.com/owner/repo');
  assert.equal(store.list().length, 2);

  assert.equal(store.remove('meu-repo'), true);
  assert.equal(store.remove('meu-repo'), false);
  assert.deepEqual(store.list(), [OFFICIAL_REPOSITORY]);
});

test('adicionar sem nome deriva do repositório', () => {
  const store = createRepositoryStore({ db: createFakeDb() });

  assert.equal(suggestRepositoryName('https://github.com/hiudyy/yui-plugins'), 'yui-plugins');
  assert.equal(store.add({ source: 'https://github.com/hiudyy/yui-plugins' }).name, 'yui-plugins');
});

test('não deixa mexer no oficial e valida entradas', () => {
  const store = createRepositoryStore({ db: createFakeDb() });

  assert.throws(() => store.add({ name: 'oficial', source: 'https://github.com/a/b' }), /oficial/);
  assert.throws(() => store.remove('oficial'), /oficial/);
  assert.throws(() => store.add({ name: 'Nome Inválido', source: 'https://github.com/a/b' }), /inválido/);
  assert.throws(() => store.add({ name: 'x', source: 'git@github.com:a/b.git' }), /source/);
  assert.throws(
    () => store.add({ name: 'x', source: 'https://github.com/a/b#path=plugins' }),
    /subpasta/,
  );
});
