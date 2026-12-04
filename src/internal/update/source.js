import { createHash } from 'node:crypto';

export class UpdateSourceError extends Error {
  constructor(message, { status = null } = {}) {
    super(message);
    this.name = 'UpdateSourceError';
    this.status = status;
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const API_BASE = 'https://api.github.com';
const ARCHIVE_BASE = 'https://github.com';

function githubHeaders(extra = {}) {
  return {
    'user-agent': 'yui-bot-updater',
    accept: 'application/vnd.github+json',
    ...extra,
  };
}

function normalizeRepo(repo) {
  if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new UpdateSourceError('repositório inválido (esperado "dono/repo").');
  }

  return repo;
}

async function fetchWithTimeout(fetchFn, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(response, context) {
  if (!response.ok) {
    throw new UpdateSourceError(`${context}: GitHub respondeu ${response.status}.`, { status: response.status });
  }

  try {
    return await response.json();
  } catch {
    throw new UpdateSourceError(`${context}: resposta JSON inválida.`);
  }
}

/**
 * Resolves the latest stable release (no prereleases).
 * Returns `{ unavailable }` when the repository has no releases yet.
 */
export async function resolveStableRelease({
  repo,
  fetchFn = globalThis.fetch,
  etag = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const ownerRepo = normalizeRepo(repo);
  const headers = githubHeaders(etag ? { 'if-none-match': etag } : {});
  const response = await fetchWithTimeout(
    fetchFn,
    `${API_BASE}/repos/${ownerRepo}/releases/latest`,
    { headers },
    timeoutMs,
  );

  if (response.status === 304) return { notModified: true, etag };

  if (response.status === 404) {
    return { unavailable: true, reason: 'O repositório ainda não publicou nenhuma release.' };
  }

  const release = await readJson(response, 'releases/latest');
  const tag = String(release.tag_name ?? '');
  const version = tag.replace(/^v/, '');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const tarballAsset = assets.find((asset) => typeof asset.name === 'string' && /\.tar\.gz$/i.test(asset.name));
  const sumAsset = assets.find((asset) => /sha256|checksums?/i.test(asset.name ?? ''));
  const archiveUrl = `${ARCHIVE_BASE}/${ownerRepo}/archive/refs/tags/${encodeURIComponent(tag)}.tar.gz`;

  return Object.freeze({
    channel: 'stable',
    tag,
    version,
    ref: tag,
    publishedAt: release.published_at ?? null,
    notes: typeof release.body === 'string' ? release.body : '',
    etag: response.headers.get('etag'),
    downloadUrl: tarballAsset?.browser_download_url ?? archiveUrl,
    checksumUrl: sumAsset?.browser_download_url ?? null,
    digest: typeof tarballAsset?.digest === 'string' ? tarballAsset.digest : null,
    hasAsset: Boolean(tarballAsset),
  });
}

/**
 * Resolves the current head of a branch (beta channel). The archive is pinned
 * to the commit SHA so a newer push mid-download cannot mix versions.
 */
export async function resolveBranchHead({
  repo,
  branch = 'main',
  fetchFn = globalThis.fetch,
  etag = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const ownerRepo = normalizeRepo(repo);
  const headers = githubHeaders(etag ? { 'if-none-match': etag } : {});
  const response = await fetchWithTimeout(
    fetchFn,
    `${API_BASE}/repos/${ownerRepo}/commits/${encodeURIComponent(branch)}`,
    { headers },
    timeoutMs,
  );

  if (response.status === 304) return { notModified: true, etag };

  const commit = await readJson(response, `commits/${branch}`);
  const sha = String(commit.sha ?? '');

  if (!sha) throw new UpdateSourceError('commit sem SHA.');

  return Object.freeze({
    channel: 'beta',
    tag: `beta-${sha.slice(0, 7)}`,
    version: `0.0.0-beta.${sha.slice(0, 7)}`,
    ref: sha,
    sha,
    publishedAt: commit.commit?.committer?.date ?? null,
    notes: typeof commit.commit?.message === 'string' ? commit.commit.message : '',
    etag: response.headers.get('etag'),
    downloadUrl: `${ARCHIVE_BASE}/${ownerRepo}/archive/${sha}.tar.gz`,
    checksumUrl: null,
    digest: null,
    hasAsset: false,
  });
}

async function readBodyWithLimit(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));

  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new UpdateSourceError(`download grande demais (${declared} bytes).`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());

  if (buffer.length > maxBytes) {
    throw new UpdateSourceError(`download grande demais (${buffer.length} bytes).`);
  }

  return buffer;
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Downloads an archive and verifies its SHA-256 when one is provided
 * (release asset digest or a published checksum file).
 */
export async function downloadArchive({
  url,
  fetchFn = globalThis.fetch,
  expectedSha256 = null,
  maxBytes = DEFAULT_MAX_BYTES,
  timeoutMs = 120_000,
} = {}) {
  if (typeof url !== 'string' || !/^https:\/\//i.test(url)) {
    throw new UpdateSourceError('URL de download inválida.');
  }

  const response = await fetchWithTimeout(
    fetchFn,
    url,
    { headers: { 'user-agent': 'yui-bot-updater' }, redirect: 'follow' },
    timeoutMs,
  );

  if (!response.ok) {
    throw new UpdateSourceError(`download falhou: HTTP ${response.status}.`, { status: response.status });
  }

  const buffer = await readBodyWithLimit(response, maxBytes);
  const actual = sha256Hex(buffer);

  if (expectedSha256 && actual !== expectedSha256.toLowerCase()) {
    throw new UpdateSourceError('checksum do download não confere.');
  }

  return { buffer, sha256: actual };
}

/**
 * Downloads a `SHA256SUMS.txt` asset and extracts the hash for a file name.
 */
export async function fetchChecksum({ url, fileName, fetchFn = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (!url) return null;

  const response = await fetchWithTimeout(
    fetchFn,
    url,
    { headers: { 'user-agent': 'yui-bot-updater' }, redirect: 'follow' },
    timeoutMs,
  );

  if (!response.ok) return null;

  const text = await response.text();

  for (const line of text.split('\n')) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());

    if (match && match[2].trim() === fileName) return match[1].toLowerCase();
  }

  return null;
}
