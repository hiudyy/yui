import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';

export function prepareStorePath(storePath) {
  const directory = dirname(storePath);

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);

  const descriptor = openSync(storePath, 'a', 0o600);
  closeSync(descriptor);
  chmodSync(storePath, 0o600);
}
