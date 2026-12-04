import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { prepareStorePath } from '../../../src/internal/shared/store-path.js';

function createTempDirectory() {
  return mkdtempSync(join(tmpdir(), 'yui-store-test-'));
}

test('protege diretório e arquivo existentes sem truncar o SQLite', () => {
  const directory = createTempDirectory();

  try {
    chmodSync(directory, 0o755);
    const storePath = join(directory, 'state.sqlite');
    writeFileSync(storePath, 'conteudo existente', { mode: 0o644 });
    chmodSync(storePath, 0o644);

    prepareStorePath(storePath);

    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(statSync(storePath).mode & 0o777, 0o600);
    assert.equal(readFileSync(storePath, 'utf8'), 'conteudo existente');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('cria diretórios aninhados e arquivo com permissões seguras', () => {
  const directory = createTempDirectory();

  try {
    const storePath = join(directory, 'nested', 'state.sqlite');

    prepareStorePath(storePath);

    assert.equal(statSync(join(directory, 'nested')).mode & 0o777, 0o700);
    assert.equal(statSync(storePath).mode & 0o777, 0o600);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
