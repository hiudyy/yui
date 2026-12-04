import { mkdirSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Base dos diretórios temporários dos testes, dentro do próprio projeto
 * (`.tmp/tests/`). Evita depender de `/tmp`, que em ambientes como
 * Pterodactyl/containers pode ser noexec, pequeno ou não gravável.
 *
 * A raiz é resolvida a partir deste arquivo, não do `cwd`, para funcionar
 * independentemente de onde o test runner foi iniciado.
 */
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const baseDir = join(projectRoot, '.tmp', 'tests');

export function testTmpDir(prefix = 'yui-') {
  mkdirSync(baseDir, { recursive: true });

  return mkdtempSync(join(baseDir, prefix));
}

/** Caminho dentro de `.tmp/tests/` sem criar um diretório único. */
export function testTmpPath(name) {
  mkdirSync(baseDir, { recursive: true });

  return join(baseDir, name);
}
