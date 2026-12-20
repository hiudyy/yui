import { UpdateSourceError } from './source.js';

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
const DEFAULT_REF = 'main';
const DEFAULT_TIMEOUT_MS = 20_000;
const USER_AGENT = 'yui-bot-plugin-updater';
const MANIFEST_FILE = 'plugin.json';
const SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

function fail(message, { status = null } = {}) {
  throw new UpdateSourceError(message, { status });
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

function decodeSegments(pathname) {
  return pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
}

function stripGitSuffix(name) {
  return name.endsWith('.git') ? name.slice(0, -'.git'.length) : name;
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function sanitizeSubdir(raw) {
  if (raw === null || raw === undefined || raw === '') return '';

  const normalized = String(raw).replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');

  if (normalized === '') return '';

  const segments = normalized.split('/');

  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    fail('source: subpasta inválida (não use ".." nem caminhos vazios).');
  }

  return segments.join('/');
}

/**
 * Parses a plugin `source` into a forge descriptor.
 *
 * GitHub: `https://github.com/dono/repo`, `/tree/<ref>/<subpasta>`, or a
 * `#path=<subpasta>&ref=<ref>` fragment. GitLab (gitlab.com or self-hosted):
 * `https://host/grupo/sub/repo`, `/-/tree/<ref>/<subpasta>`, or the same
 * fragment. Non-github hosts are treated as GitLab.
 */
export function parsePluginSource(source) {
  if (typeof source !== 'string' || source.trim() === '') {
    fail('source inválido: informe a URL do repositório (GitHub ou GitLab).');
  }

  const text = source.trim();
  let url;

  try {
    url = new URL(text);
  } catch {
    fail('source inválido: URL malformada.');
  }

  if (url.protocol !== 'https:') fail('source inválido: use https.');

  const host = url.hostname.toLowerCase();
  const forge = GITHUB_HOSTS.has(host) ? 'github' : 'gitlab';
  const segments = decodeSegments(url.pathname);
  let projectPath;
  let ref = null;
  let subdir = '';

  if (forge === 'github') {
    if (segments.length < 2) fail('source inválido: esperado /dono/repo.');

    projectPath = `${segments[0]}/${stripGitSuffix(segments[1])}`;

    const rest = segments.slice(2);

    if (rest.length > 0) {
      if (rest[0] !== 'tree') {
        fail('source inválido: use /tree/<ref>/<subpasta> ou #path=...&ref=...');
      }

      ref = rest[1] ?? null;
      subdir = rest.slice(2).join('/');
    }
  } else {
    const dashIndex = segments.indexOf('-');

    if (dashIndex >= 0) {
      if (segments[dashIndex + 1] !== 'tree') {
        fail('source inválido: use /-/tree/<ref>/<subpasta>.');
      }

      const projectSegments = segments.slice(0, dashIndex);

      if (projectSegments.length < 2) fail('source inválido: esperado /grupo/repo.');

      projectSegments[projectSegments.length - 1] = stripGitSuffix(projectSegments.at(-1));
      projectPath = projectSegments.join('/');
      ref = segments[dashIndex + 2] ?? null;
      subdir = segments.slice(dashIndex + 3).join('/');
    } else {
      if (segments.length < 2) fail('source inválido: esperado /grupo/repo.');

      segments[segments.length - 1] = stripGitSuffix(segments.at(-1));
      projectPath = segments.join('/');
    }
  }

  const params = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : url.hash);

  if (params.has('ref') && params.get('ref') !== '') ref = params.get('ref');
  if (params.has('path')) subdir = params.get('path') ?? '';

  return Object.freeze({
    source: text,
    forge,
    host,
    projectPath,
    ref: typeof ref === 'string' && ref !== '' ? ref : DEFAULT_REF,
    subdir: sanitizeSubdir(subdir),
  });
}

function githubHeaders(etag) {
  const headers = { 'user-agent': USER_AGENT, accept: 'application/vnd.github+json' };

  if (etag) headers['if-none-match'] = etag;

  return headers;
}

function gitlabHeaders(etag) {
  const headers = { 'user-agent': USER_AGENT, accept: 'application/json' };

  if (etag) headers['if-none-match'] = etag;

  return headers;
}

/** API URL used to resolve the current commit of `ref`. */
export function sourceHeadUrl(parsed) {
  if (!parsed?.forge) throw new TypeError('sourceHeadUrl: parsed é obrigatório.');

  if (parsed.forge === 'github') {
    return `https://api.github.com/repos/${encodePath(parsed.projectPath)}/commits/${encodeURIComponent(parsed.ref)}`;
  }

  return `https://${parsed.host}/api/v4/projects/${encodeURIComponent(parsed.projectPath)}/repository/commits/${encodeURIComponent(parsed.ref)}`;
}

/** Raw URL of the remote `plugin.json` pinned to `sha`. */
export function rawManifestUrl(parsed, sha) {
  if (!parsed?.forge) throw new TypeError('rawManifestUrl: parsed é obrigatório.');
  if (typeof sha !== 'string' || sha === '') throw new TypeError('rawManifestUrl: sha é obrigatório.');

  const suffix = parsed.subdir ? `${encodePath(parsed.subdir)}/${MANIFEST_FILE}` : MANIFEST_FILE;

  if (parsed.forge === 'github') {
    return `https://raw.githubusercontent.com/${encodePath(parsed.projectPath)}/${encodeURIComponent(sha)}/${suffix}`;
  }

  return `https://${parsed.host}/${encodePath(parsed.projectPath)}/-/raw/${encodeURIComponent(sha)}/${suffix}`;
}

/** Archive URL pinned to `sha` (no release assets needed). */
export function archiveUrl(parsed, sha) {  if (!parsed?.forge) throw new TypeError('archiveUrl: parsed é obrigatório.');
  if (typeof sha !== 'string' || sha === '') throw new TypeError('archiveUrl: sha é obrigatório.');

  if (parsed.forge === 'github') {
    return `https://github.com/${encodePath(parsed.projectPath)}/archive/${encodeURIComponent(sha)}.tar.gz`;
  }

  return `https://${parsed.host}/api/v4/projects/${encodeURIComponent(parsed.projectPath)}/repository/archive.tar.gz?sha=${encodeURIComponent(sha)}`;
}

/** Rebuilds a plugin source URL pinned to a subfolder and ref. */
export function formatPluginSource({ parsed, subdir = '' } = {}) {
  if (!parsed?.forge) throw new TypeError('formatPluginSource: parsed é obrigatório.');

  const base = parsed.forge === 'github'
    ? `https://github.com/${parsed.projectPath}`
    : `https://${parsed.host}/${parsed.projectPath}`;
  const params = new URLSearchParams();
  const path = sanitizeSubdir(subdir);

  if (path) params.set('path', path);
  params.set('ref', parsed.ref);

  return `${base}#${params.toString()}`;
}

/**
 * Resolves the current commit SHA for the parsed source, honoring an ETag so
 * repeated checks stay cheap (GitHub allows only 60 anonymous requests/hour).
 */
export async function resolveSourceHead({
  parsed,
  fetchFn = globalThis.fetch,
  etag = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!parsed?.forge) throw new TypeError('resolveSourceHead: parsed é obrigatório.');

  const url = sourceHeadUrl(parsed);
  const headers = parsed.forge === 'github' ? githubHeaders(etag) : gitlabHeaders(etag);
  const response = await fetchWithTimeout(fetchFn, url, { headers }, timeoutMs);

  if (response.status === 304) return Object.freeze({ notModified: true, etag });

  if (!response.ok) {
    fail(`a fonte respondeu HTTP ${response.status}.`, { status: response.status });
  }

  let body;

  try {
    body = await response.json();
  } catch {
    fail('a fonte respondeu JSON inválido.');
  }

  const sha = String(parsed.forge === 'github' ? body.sha ?? '' : body.id ?? '');

  if (!SHA_PATTERN.test(sha)) fail('a fonte não retornou o SHA do commit.');

  const notes = parsed.forge === 'github'
    ? body.commit?.message
    : body.message ?? body.title;

  return Object.freeze({
    sha: sha.toLowerCase(),
    etag: typeof response.headers?.get === 'function' ? response.headers.get('etag') : null,
    notes: typeof notes === 'string' ? notes : '',
    publishedAt: parsed.forge === 'github'
      ? body.commit?.committer?.date ?? null
      : body.committed_date ?? null,
  });
}

/** Fetches the remote `plugin.json` text pinned to `sha`. */
export async function fetchRemoteManifest({
  parsed,
  sha,
  fetchFn = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const url = rawManifestUrl(parsed, sha);
  const response = await fetchWithTimeout(
    fetchFn,
    url,
    { headers: { 'user-agent': USER_AGENT }, redirect: 'follow' },
    timeoutMs,
  );

  if (!response.ok) {
    fail(`o plugin.json remoto respondeu HTTP ${response.status}.`, { status: response.status });
  }

  return response.text();
}
