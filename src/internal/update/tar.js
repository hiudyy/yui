import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { posix, join, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

const BLOCK = 512;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 100_000;

export class TarError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TarError';
  }
}

function readString(buffer, offset, length) {
  const slice = buffer.subarray(offset, offset + length);
  const end = slice.indexOf(0);

  return (end === -1 ? slice : slice.subarray(0, end)).toString('utf8');
}

function readOctal(buffer, offset, length) {
  const raw = buffer.subarray(offset, offset + length);
  const text = readString(buffer, offset, length).trim();

  if (text !== '') return Number.parseInt(text, 8);

  // Base-256 encoding (large sizes). First byte has the high bit set.
  if (raw[0] !== undefined && (raw[0] & 0x80) !== 0) {
    let value = raw[0] & 0x7f;

    for (let index = 1; index < raw.length; index += 1) {
      value = value * 256 + raw[index];
    }

    return value;
  }

  return 0;
}

function headerChecksumIsValid(header) {
  const expected = readOctal(header, 148, 8);
  let sum = 0;

  for (let index = 0; index < BLOCK; index += 1) {
    sum += index >= 148 && index < 156 ? 32 : header[index];
  }

  return sum === expected;
}

function parsePaxRecords(content) {
  const fields = {};
  let offset = 0;

  while (offset < content.length) {
    const space = content.indexOf(32, offset);

    if (space === -1) break;

    const length = Number.parseInt(content.subarray(offset, space).toString('utf8'), 10);

    if (!Number.isInteger(length) || length <= 0) break;

    const record = content.subarray(space + 1, offset + length - 1).toString('utf8');
    const equals = record.indexOf('=');

    if (equals !== -1) {
      fields[record.slice(0, equals)] = record.slice(equals + 1);
    }

    offset += length;
  }

  return fields;
}

/**
 * Reads a tar buffer into entries (`file`, `dir`, `symlink`).
 * PAX (`x`/`g`) and GNU long name (`L`/`K`) headers are supported because
 * GitHub archives use PAX for long paths.
 */
export function readTar(buffer, { maxBytes = DEFAULT_MAX_BYTES, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const entries = [];
  let offset = 0;
  let totalBytes = 0;
  let nextPath = null;
  let nextLinkpath = null;
  let paxGlobal = {};

  while (offset + BLOCK <= buffer.length) {
    const header = buffer.subarray(offset, offset + BLOCK);

    if (header.every((byte) => byte === 0)) break;

    if (!headerChecksumIsValid(header)) {
      throw new TarError('cabeçalho tar com checksum inválido.');
    }

    const typeflag = String.fromCharCode(header[156] || 48);
    const size = readOctal(header, 124, 12);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;

    if (dataEnd > buffer.length) throw new TarError('tar truncado.');

    const data = buffer.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (typeflag === 'x') {
      nextPath = parsePaxRecords(data).path ?? nextPath;
      continue;
    }

    if (typeflag === 'g') {
      paxGlobal = { ...paxGlobal, ...parsePaxRecords(data) };
      continue;
    }

    if (typeflag === 'L') {
      nextPath = readString(data, 0, data.length);
      continue;
    }

    if (typeflag === 'K') {
      nextLinkpath = readString(data, 0, data.length);
      continue;
    }

    const prefix = readString(header, 345, 155);
    const name = readString(header, 0, 100);
    const rawPath = nextPath ?? paxGlobal.path ?? (prefix ? `${prefix}/${name}` : name);

    nextPath = null;
    nextLinkpath = null;

    if (typeflag === '5' || rawPath.endsWith('/')) {
      entries.push({ path: posix.normalize(rawPath), type: 'dir', mode: readOctal(header, 100, 8) });
      continue;
    }

    if (typeflag === '2') {
      entries.push({
        path: posix.normalize(rawPath),
        type: 'symlink',
        linkname: nextLinkpath ?? readString(header, 157, 100),
      });
      continue;
    }

    if (typeflag !== '0' && typeflag !== '\0' && typeflag !== '7') continue;

    totalBytes += data.length;
    entries.push({
      path: posix.normalize(rawPath),
      type: 'file',
      mode: readOctal(header, 100, 8) & 0o777,
      data,
    });

    if (totalBytes > maxBytes) {
      throw new TarError(`arquivo grande demais (limite de ${maxBytes} bytes).`);
    }

    if (entries.length > maxEntries) {
      throw new TarError('archive com entradas demais.');
    }
  }

  return entries;
}

/**
 * Rejects absolute paths and `..` traversal. Returns the normalized path.
 */
export function sanitizeEntryPath(entryPath) {
  if (typeof entryPath !== 'string' || entryPath === '') {
    throw new TarError('entrada tar sem caminho.');
  }

  if (entryPath.includes('\0') || entryPath.startsWith('/') || /^[A-Za-z]:/.test(entryPath)) {
    throw new TarError(`caminho inseguro no archive: ${entryPath}`);
  }

  const normalized = posix.normalize(entryPath.replaceAll('\\', '/'));

  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new TarError(`caminho inseguro no archive: ${entryPath}`);
  }

  return normalized;
}

/**
 * Removes the single top-level directory GitHub adds to archives
 * (`yui-main/...` → `...`). Returns a new entry list.
 */
export function stripTopLevelDirectory(entries) {
  const roots = new Set();
  const withoutTrailingSlash = (entryPath) => (entryPath.endsWith('/') ? entryPath.slice(0, -1) : entryPath);

  for (const entry of entries) {
    const [root] = withoutTrailingSlash(entry.path).split('/');

    if (root) roots.add(root);
  }

  if (roots.size !== 1) {
    throw new TarError('o archive precisa ter uma única pasta raiz.');
  }

  const [root] = roots;

  return entries
    .map((entry) => {
      const entryPath = withoutTrailingSlash(entry.path);

      if (entryPath === root) return null;

      if (!entryPath.startsWith(`${root}/`)) {
        throw new TarError(`entrada fora da pasta raiz: ${entry.path}`);
      }

      return { ...entry, path: entryPath.slice(root.length + 1) };
    })
    .filter(Boolean);
}

/**
 * Extracts a `.tar.gz` buffer into `destDir` after stripping the archive root.
 * Symlinks are rejected: they could escape the destination directory.
 * Returns the list of written file paths (relative).
 */
export function extractTarGzTo(archive, destDir, options = {}) {
  let raw;

  try {
    raw = typeof archive === 'string' ? gunzipSync(Buffer.from(archive, 'binary')) : gunzipSync(archive);
  } catch (error) {
    throw new TarError(`não consegui abrir o gzip: ${error.message}`);
  }

  const root = resolve(destDir);
  const entries = stripTopLevelDirectory(readTar(raw, options));
  const written = [];

  mkdirSync(root, { recursive: true });

  for (const entry of entries) {
    const relative = sanitizeEntryPath(entry.path);
    const target = resolve(join(root, relative));

    if (target !== root && !target.startsWith(`${root}${sep}`)) {
      throw new TarError(`entrada escapa da pasta de destino: ${entry.path}`);
    }

    if (entry.type === 'dir') {
      mkdirSync(target, { recursive: true });
      continue;
    }

    if (entry.type === 'symlink') {
      throw new TarError(`symlink não é permitido no archive: ${entry.path}`);
    }

    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, entry.data);

    if (entry.mode) {
      try {
        chmodSync(target, entry.mode);
      } catch {
        // Permission bits are a nicety; never fail the extraction.
      }
    }

    written.push(relative);
  }

  return written;
}

/**
 * Lists the files inside a `.tar.gz` buffer without writing anything.
 */
export function listTarGz(archive) {
  const raw = gunzipSync(archive);
  const entries = stripTopLevelDirectory(readTar(raw));

  return entries.map((entry) => ({ path: entry.path, type: entry.type, size: entry.data?.length ?? 0 }));
}
