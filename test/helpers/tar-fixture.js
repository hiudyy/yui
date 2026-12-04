import { gzipSync } from 'node:zlib';

const BLOCK = 512;

function octal(value, length) {
  return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

function makeHeader({ name, size = 0, type = '0', mode = 0o644, linkname = '' }) {
  const block = Buffer.alloc(BLOCK);

  block.write(name, 0, 100, 'utf8');
  block.write(octal(mode, 8), 100, 8, 'utf8');
  block.write(octal(0, 8), 108, 8, 'utf8');
  block.write(octal(0, 8), 116, 8, 'utf8');
  block.write(octal(size, 12), 124, 12, 'utf8');
  block.write(octal(0, 12), 136, 12, 'utf8');
  block.write('        ', 148, 8, 'utf8');
  block.write(type, 156, 1, 'utf8');

  if (linkname) block.write(linkname, 157, 100, 'utf8');

  block.write('ustar\0', 257, 6, 'utf8');
  block.write('00', 263, 2, 'utf8');

  let sum = 0;

  for (const byte of block) sum += byte;

  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'utf8');

  return block;
}

function paxRecords(fields) {
  const parts = [];

  for (const [key, value] of Object.entries(fields)) {
    const body = `${key}=${value}\n`;
    let total = body.length + 2;

    while (true) {
      const candidate = `${total} ${body}`;

      if (candidate.length === total) break;

      total = candidate.length;
    }

    parts.push(`${total} ${body}`);
  }

  return Buffer.from(parts.join(''), 'utf8');
}

function padToBlock(buffer) {
  const remainder = buffer.length % BLOCK;

  return remainder === 0 ? buffer : Buffer.concat([buffer, Buffer.alloc(BLOCK - remainder)]);
}

/**
 * Builds a `.tar.gz` fixture. Entries: `{ path, type: 'file'|'dir'|'symlink'|'pax', data, linkname, fields }`.
 */
export function buildTarGz(entries) {
  const chunks = [];

  for (const entry of entries) {
    if (entry.type === 'pax') {
      const data = paxRecords(entry.fields);

      chunks.push(makeHeader({ name: 'PaxHeader', size: data.length, type: 'x' }), padToBlock(data));
      continue;
    }

    if (entry.type === 'dir') {
      const name = entry.path.endsWith('/') ? entry.path : `${entry.path}/`;

      chunks.push(makeHeader({ name, type: '5', mode: 0o755 }));
      continue;
    }

    if (entry.type === 'symlink') {
      chunks.push(makeHeader({ name: entry.path, type: '2', linkname: entry.linkname }));
      continue;
    }

    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '', 'utf8');

    chunks.push(makeHeader({ name: entry.path, size: data.length, mode: entry.mode ?? 0o644 }), padToBlock(data));
  }

  chunks.push(Buffer.alloc(BLOCK * 2));

  return gzipSync(Buffer.concat(chunks));
}
