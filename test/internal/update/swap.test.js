import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { testTmpDir } from '../../helpers/tmp.js';
import { createCodeSwapper } from '../../../src/internal/update/swap.js';

function fixture(t) {
  const root = testTmpDir('yui-swap-');
  const projectDir = join(root, 'project');
  const stagingDir = join(root, 'staging');
  const backupDir = join(root, 'backup');

  t.after(() => rmSync(root, { recursive: true, force: true }));

  const write = (base, path, content) => {
    mkdirSync(join(base, path, '..'), { recursive: true });
    writeFileSync(join(base, path), content);
  };

  write(projectDir, 'package.json', '{"version":"1.0.0"}');
  write(projectDir, 'package-lock.json', '{"lock":1}');
  write(projectDir, 'src/start.js', '// v1');
  write(projectDir, 'plugins/ping/plugin.json', '{"id":"ping"}');
  write(projectDir, 'plugins/mine/plugin.json', '{"id":"mine"}');
  write(projectDir, '.auth/creds.json', 'auth');
  write(projectDir, 'data/yui.sqlite', 'db');

  write(stagingDir, 'package.json', '{"version":"2.0.0"}');
  write(stagingDir, 'package-lock.json', '{"lock":2}');
  write(stagingDir, 'src/start.js', '// v2');
  write(stagingDir, 'plugins/ping/plugin.json', '{"id":"ping","v":2}');

  return { projectDir, stagingDir, backupDir };
}

test('apply troca código e preserva dados e plugins do usuário', (t) => {
  const { projectDir, stagingDir, backupDir } = fixture(t);
  const swapper = createCodeSwapper({ projectDir });

  swapper.apply({ stagingDir, backupDir });

  assert.equal(readFileSync(join(projectDir, 'package.json'), 'utf8'), '{"version":"2.0.0"}');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v2');
  assert.equal(readFileSync(join(projectDir, 'plugins/ping/plugin.json'), 'utf8'), '{"id":"ping","v":2}');
  assert.equal(readFileSync(join(projectDir, 'plugins/mine/plugin.json'), 'utf8'), '{"id":"mine"}');
  assert.equal(readFileSync(join(projectDir, '.auth/creds.json'), 'utf8'), 'auth');
  assert.equal(readFileSync(join(projectDir, 'data/yui.sqlite'), 'utf8'), 'db');

  assert.equal(readFileSync(join(backupDir, 'code/src/start.js'), 'utf8'), '// v1');
  assert.equal(existsSync(join(backupDir, 'code/manifest.json')), true);
});

test('restore devolve a árvore anterior inteira', (t) => {
  const { projectDir, stagingDir, backupDir } = fixture(t);
  const swapper = createCodeSwapper({ projectDir });

  swapper.apply({ stagingDir, backupDir });
  swapper.restore({ backupDir });

  assert.equal(readFileSync(join(projectDir, 'package.json'), 'utf8'), '{"version":"1.0.0"}');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v1');
  assert.equal(readFileSync(join(projectDir, 'plugins/ping/plugin.json'), 'utf8'), '{"id":"ping"}');
  assert.equal(readFileSync(join(projectDir, 'plugins/mine/plugin.json'), 'utf8'), '{"id":"mine"}');
});

test('apply exige src no staging e restore exige manifesto', (t) => {
  const { projectDir, stagingDir, backupDir } = fixture(t);
  const swapper = createCodeSwapper({ projectDir });

  rmSync(join(stagingDir, 'src'), { recursive: true, force: true });

  assert.throws(() => swapper.apply({ stagingDir, backupDir }), /src/);
  assert.throws(() => swapper.restore({ backupDir }), /manifesto/);
});

test('plan lista apenas plugins empacotados no staging', (t) => {
  const { projectDir, stagingDir } = fixture(t);
  const swapper = createCodeSwapper({ projectDir });
  const plan = swapper.plan(stagingDir);

  assert.deepEqual(
    plan.entries.map((entry) => entry.path),
    ['package.json', 'package-lock.json', 'plugins/ping', 'src'],
  );
});

test('staging sem plugins não remove os plugins instalados', (t) => {
  const { projectDir, stagingDir, backupDir } = fixture(t);

  rmSync(join(stagingDir, 'plugins'), { recursive: true, force: true });

  const swapper = createCodeSwapper({ projectDir });
  const plan = swapper.plan(stagingDir);

  assert.deepEqual(
    plan.entries.map((entry) => entry.path),
    ['package.json', 'package-lock.json', 'src'],
  );

  swapper.apply({ stagingDir, backupDir });

  assert.equal(readFileSync(join(projectDir, 'plugins/ping/plugin.json'), 'utf8'), '{"id":"ping"}');
  assert.equal(readFileSync(join(projectDir, 'plugins/mine/plugin.json'), 'utf8'), '{"id":"mine"}');
});

test('apply e restore caem para copy+remove quando rename falha com EXDEV', (t) => {
  const { projectDir, stagingDir, backupDir } = fixture(t);
  let renameCalls = 0;
  const swapper = createCodeSwapper({
    projectDir,
    renameFn: () => {
      renameCalls += 1;

      const error = new Error('cross-device link');
      error.code = 'EXDEV';
      throw error;
    },
  });

  swapper.apply({ stagingDir, backupDir });

  assert.ok(renameCalls > 0);
  assert.equal(readFileSync(join(projectDir, 'package.json'), 'utf8'), '{"version":"2.0.0"}');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v2');
  assert.equal(readFileSync(join(backupDir, 'code/src/start.js'), 'utf8'), '// v1');

  swapper.restore({ backupDir });

  assert.equal(readFileSync(join(projectDir, 'package.json'), 'utf8'), '{"version":"1.0.0"}');
  assert.equal(readFileSync(join(projectDir, 'src/start.js'), 'utf8'), '// v1');
  assert.equal(readFileSync(join(projectDir, 'plugins/ping/plugin.json'), 'utf8'), '{"id":"ping"}');
});

test('apply propaga erros de rename que não sejam EXDEV', (t) => {
  const { projectDir, stagingDir, backupDir } = fixture(t);
  const swapper = createCodeSwapper({
    projectDir,
    renameFn: () => {
      const error = new Error('sem permissão');
      error.code = 'EACCES';
      throw error;
    },
  });

  assert.throws(() => swapper.apply({ stagingDir, backupDir }), /sem permissão/);
  assert.equal(readFileSync(join(projectDir, 'package.json'), 'utf8'), '{"version":"1.0.0"}');
});

test('createCodeSwapper valida renameFn e copyFn', () => {
  assert.throws(() => createCodeSwapper({ projectDir: '/tmp/yui-swap-check', renameFn: 'x' }), /renameFn/);
  assert.throws(() => createCodeSwapper({ projectDir: '/tmp/yui-swap-check', copyFn: null }), /copyFn/);
});
