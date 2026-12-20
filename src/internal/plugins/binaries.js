import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { access, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const execFileAsync = promisify(execFile);

const IMAGEMAGICK_BASE = 'https://download.imagemagick.org/archive/binaries';
const FFMPEG_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';

const INSTALL_TIMEOUT_MS = 120_000;
const MARKER = '.installed.json';

/**
 * Pinned sources. Every download is verified against the SHA-256 baked in
 * here, so a changed or tampered file is rejected before it runs.
 */
const PACKAGES = Object.freeze({
  imagemagick: Object.freeze({
    version: '7.1.2-38',
    kind: 'tar.xz',
    tools: Object.freeze(['magick']),
    sources: Object.freeze({
      'linux-arm64': Object.freeze({
        url: `${IMAGEMAGICK_BASE}/ImageMagick-7.1.2-38-portable-Q16-linux-arm64.tar.xz`,
        sha256: 'e5c97b8a08a21af8b5e71649f87ecbccebcb853d61fb4fd7fb689deed1819feb',
      }),
      'linux-x64': Object.freeze({
        url: `${IMAGEMAGICK_BASE}/ImageMagick-7.1.2-38-portable-Q16-linux-x64.tar.xz`,
        sha256: '078e637e979648c10bcfc59efe3d45fec8ee3322bfd83cb688a7d988b68eb7a1',
      }),
    }),
  }),
  ffmpeg: Object.freeze({
    version: 'b6.1.1',
    kind: 'gzip',
    tools: Object.freeze(['ffmpeg', 'ffprobe']),
    sources: Object.freeze({
      'linux-arm64': Object.freeze({
        ffmpeg: Object.freeze({
          url: `${FFMPEG_BASE}/ffmpeg-linux-arm64.gz`,
          sha256: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
        }),
        ffprobe: Object.freeze({
          url: `${FFMPEG_BASE}/ffprobe-linux-arm64.gz`,
          sha256: '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8',
        }),
      }),
      'linux-x64': Object.freeze({
        ffmpeg: Object.freeze({
          url: `${FFMPEG_BASE}/ffmpeg-linux-x64.gz`,
          sha256: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
        }),
        ffprobe: Object.freeze({
          url: `${FFMPEG_BASE}/ffprobe-linux-x64.gz`,
          sha256: '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067',
        }),
      }),
    }),
  }),
});

const TOOL_PACKAGE = Object.freeze({
  magick: 'imagemagick',
  ffmpeg: 'ffmpeg',
  ffprobe: 'ffmpeg',
});

const GLOBAL_NAMES = Object.freeze({
  magick: Object.freeze(['magick', 'convert']),
  ffmpeg: Object.freeze(['ffmpeg']),
  ffprobe: Object.freeze(['ffprobe']),
});

const LABELS = Object.freeze({
  magick: 'ImageMagick (magick)',
  ffmpeg: 'ffmpeg',
  ffprobe: 'ffprobe',
});

export class BinaryUnavailableError extends Error {
  constructor(binary, message) {
    super(message);
    this.name = 'BinaryUnavailableError';
    this.binary = binary;
  }
}

function platformKey(platform, arch) {
  return `${platform}-${arch}`;
}

function unique(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value !== ''))];
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function defaultAccess(path) {
  try {
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function defaultExtractTarXz(archive, target) {
  await execFileAsync('tar', ['-xJf', archive, '-C', target, '--strip-components=1'], {
    timeout: INSTALL_TIMEOUT_MS,
  });
}

function magickWrapper() {
  return [
    '#!/bin/sh',
    'DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    'export MAGICK_CONFIGURE_PATH="$DIR/etc/ImageMagick-7"',
    'exec "$DIR/bin/magick" "$@"',
    '',
  ].join('\n');
}

/**
 * Resolves external tools in this order:
 * configured path → global in PATH → local cache → verified download.
 * Downloads are limited to Linux and to the architectures pinned above.
 */
export function createBinaryResolver({
  cacheDir,
  platform = process.platform,
  arch = process.arch,
  pathEnv = process.env.PATH,
  fetchImpl = globalThis.fetch,
  accessFn = defaultAccess,
  extractTarXz = defaultExtractTarXz,
  packages = PACKAGES,
  logger,
  now = Date.now,
} = {}) {
  if (typeof cacheDir !== 'string' || cacheDir === '') {
    throw new TypeError('createBinaryResolver: cacheDir é obrigatório.');
  }

  const key = platformKey(platform, arch);
  const pending = new Map();

  async function findInPath(names) {
    const dirs = String(pathEnv ?? '').split(delimiter).filter(Boolean);
    const extensions = platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];

    for (const name of names) {
      for (const dir of dirs) {
        for (const extension of extensions) {
          const candidate = join(dir, `${name}${extension}`);

          if (await accessFn(candidate)) return candidate;
        }
      }
    }

    return null;
  }

  async function fromConfigured(configured) {
    const value = typeof configured === 'string' ? configured.trim() : '';

    if (value === '') return null;
    if (value.includes('/') || value.includes('\\')) return (await accessFn(value)) ? value : null;

    return findInPath([value]);
  }

  function packageDir(packageId) {
    return join(cacheDir, packageId, key);
  }

  async function readMarker(packageId) {
    try {
      return JSON.parse(await readFile(join(packageDir(packageId), MARKER), 'utf8'));
    } catch {
      return null;
    }
  }

  async function cachedTool(name) {
    const packageId = TOOL_PACKAGE[name];
    const manifest = packages[packageId];
    const marker = await readMarker(packageId);

    if (!marker || marker.version !== manifest.version) return null;

    const dir = packageDir(packageId);
    const candidate = name === 'magick' ? join(dir, 'magick') : join(dir, name);

    return (await accessFn(candidate)) ? candidate : null;
  }

  async function downloadVerified(url, expected) {
    if (typeof fetchImpl !== 'function') {
      throw new Error('download indisponível (fetch)');
    }

    const response = await fetchImpl(url, { redirect: 'follow' });

    if (!response?.ok) {
      throw new Error(`download falhou: HTTP ${response?.status ?? '?'}`);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = sha256(bytes);

    if (digest !== expected) {
      throw new Error(`checksum inválido (esperado ${expected.slice(0, 12)}…, obtido ${digest.slice(0, 12)}…)`);
    }

    return bytes;
  }

  async function installTarXz(packageId, source) {
    const dir = packageDir(packageId);
    const archive = join(cacheDir, `${packageId}-${key}.tar.xz`);

    await mkdir(dir, { recursive: true });
    await writeFile(archive, await downloadVerified(source.url, source.sha256));

    try {
      await extractTarXz(archive, dir);
    } catch (error) {
      throw new Error(
        `não consegui extrair .tar.xz (precisa de tar com suporte a xz): ${error?.message ?? error}`,
      );
    } finally {
      await rm(archive, { force: true });
    }

    const wrapper = join(dir, 'magick');

    await writeFile(wrapper, magickWrapper(), 'utf8');
    await chmod(wrapper, 0o755);
  }

  async function installGzip(packageId, source) {
    const dir = packageDir(packageId);

    await mkdir(dir, { recursive: true });

    for (const [name, file] of Object.entries(source)) {
      const bytes = await downloadVerified(file.url, file.sha256);
      const target = join(dir, name);

      await writeFile(target, gunzipSync(bytes));
      await chmod(target, 0o755);
    }
  }

  async function doInstall(packageId) {
    const manifest = packages[packageId];
    const source = manifest.sources[key];

    if (!source) {
      throw new BinaryUnavailableError(
        manifest.tools[0],
        `não há build disponível para ${key}; configure o caminho manualmente.`,
      );
    }

    const dir = packageDir(packageId);

    await rm(dir, { recursive: true, force: true });
    logger?.info?.(`[binaries] baixando ${packageId} ${manifest.version} para ${key}…`);

    try {
      if (manifest.kind === 'tar.xz') await installTarXz(packageId, source);
      else await installGzip(packageId, source);

      await writeFile(
        join(dir, MARKER),
        JSON.stringify({ version: manifest.version, platform, arch, installedAt: now() }),
        'utf8',
      );
      logger?.info?.(`[binaries] ${packageId} ${manifest.version} instalado em ${dir}`);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  function install(packageId) {
    const lock = `${packageId}:${key}`;
    const running = pending.get(lock);

    if (running) return running;

    const promise = doInstall(packageId).finally(() => pending.delete(lock));

    pending.set(lock, promise);

    return promise;
  }

  async function resolve(name, { configured, download = false } = {}) {
    if (!TOOL_PACKAGE[name]) {
      throw new TypeError(`binário desconhecido: ${name}`);
    }

    const configuredPath = await fromConfigured(configured);

    if (configuredPath) return configuredPath;

    const global = await findInPath(GLOBAL_NAMES[name]);

    if (global) return global;

    const cached = await cachedTool(name);

    if (cached) return cached;

    if (!download) {
      throw new BinaryUnavailableError(
        name,
        `${LABELS[name]} não encontrado; instale ou configure o caminho.`,
      );
    }

    await install(TOOL_PACKAGE[name]);

    const installed = await cachedTool(name);

    if (!installed) {
      throw new BinaryUnavailableError(name, `${LABELS[name]} não pôde ser instalado.`);
    }

    return installed;
  }

  return Object.freeze({ resolve });
}
