import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBackupManager } from '../../../src/internal/update/backup.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'yui-backup-'));
  const projectDir = join(root, 'project');
  const updateDir = join(root, 'update');

  t.after(() => rmSync(root, { recursive: true, force: true }));

  mkdirSync(join(projectDir, 'data'), { recursive: true });
  mkdirSync(join(projectDir, '.auth'), { recursive: true });
  writeFileSync(join(projectDir, 'data/yui.sqlite'), 'db-v1');
  writeFileSync(join(projectDir, 'data/yui.sqlite-wal'), 'wal-v1');
  writeFileSync(join(projectDir, 'data/notes.txt'), 'not backed up');
  writeFileSync(join(projectDir, '.auth/creds.json'), 'creds-v1');

  return { projectDir, updateDir };
}

test('backup copia banco, WAL e sessão', (t) => {
  const { projectDir, updateDir } = fixture(t);
  const manager = createBackupManager({ projectDir, updateDir });

  const backup = manager.create({ version: '1.0.0' });

  assert.equal(existsSync(join(backup.dir, 'data/yui.sqlite')), true);
  assert.equal(existsSync(join(backup.dir, 'data/yui.sqlite-wal')), true);
  assert.equal(existsSync(join(backup.dir, 'auth/creds.json')), true);
  assert.equal(readFileSync(join(backup.dir, 'data/yui.sqlite'), 'utf8'), 'db-v1');
  assert.equal(existsSync(join(backup.dir, 'data/notes.txt')), false);
  assert.equal(manager.list().length, 1);
});

test('restore repõe dados e sessão', (t) => {
  const { projectDir, updateDir } = fixture(t);
  const manager = createBackupManager({ projectDir, updateDir });
  const backup = manager.create({ version: '1.0.0' });

  writeFileSync(join(projectDir, 'data/yui.sqlite'), 'db-v2');
  writeFileSync(join(projectDir, '.auth/creds.json'), 'creds-v2');

  manager.restore({ backupDir: backup.dir });

  assert.equal(readFileSync(join(projectDir, 'data/yui.sqlite'), 'utf8'), 'db-v1');
  assert.equal(readFileSync(join(projectDir, '.auth/creds.json'), 'utf8'), 'creds-v1');
});

test('rotação mantém apenas os N backups mais novos', (t) => {
  const { projectDir, updateDir } = fixture(t);
  let tick = 0;
  const manager = createBackupManager({
    projectDir,
    updateDir,
    keep: 2,
    now: () => 1_700_000_000_000 + (tick += 1000),
  });

  manager.create({ version: '1.0.0' });
  manager.create({ version: '1.1.0' });
  manager.create({ version: '1.2.0' });

  const dirs = manager.list();

  assert.equal(dirs.length, 2);
  assert.match(dirs[0], /1\.1\.0$/);
  assert.match(dirs[1], /1\.2\.0$/);
});

test('restore de backup inexistente falha', (t) => {
  const { projectDir, updateDir } = fixture(t);
  const manager = createBackupManager({ projectDir, updateDir });

  assert.throws(() => manager.restore({ backupDir: join(updateDir, 'nada') }), /não encontrado/);
});
