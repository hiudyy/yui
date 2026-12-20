import { spawnSync } from 'node:child_process';
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compareVersions, isNewerVersion } from '../update/version.js';
import { downloadArchive } from '../update/source.js';
import { extractTarGzTo } from '../update/tar.js';
import { archiveUrl, fetchRemoteManifest, formatPluginSource, parsePluginSource, resolveSourceHead } from '../update/forge.js';
import { parseManifest } from './manifest.js';

const MANIFEST_FILE = 'plugin.json';
const STAGING_DIR = 'plugins';
const TRASH_DIR = '.trash';
const CHECKS_FILE = 'plugin-checks.json';
const SOURCE_KV_KEY = '_update_source';
const DRAIN_WAIT_MS = 15_000;
const DRAIN_POLL_MS = 50;

export class PluginUpdateError extends Error {
  constructor(message, { step = null, rolledBack = false } = {}) {
    super(message);
    this.name = 'PluginUpdateError';
    this.step = step;
    this.rolledBack = rolledBack;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resolves the module type Node would use for `file`, walking up to the
 * nearest package.json. Used to syntax-check a staged entry without running it.
 */
function moduleTypeFor(file, exists = existsSync, read = readFileSync) {
  let dir = dirname(file);

  for (;;) {
    const pkgFile = join(dir, 'package.json');

    if (exists(pkgFile)) {
      try {
        const type = JSON.parse(read(pkgFile, 'utf8')).type;

        return type === 'module' ? 'module' : 'commonjs';
      } catch {
        return 'commonjs';
      }
    }

    const parent = dirname(dir);

    if (parent === dir) return 'commonjs';

    dir = parent;
  }
}

/**
 * Plugin update service: checks a plugin's `source` (GitHub or GitLab,
 * optionally a monorepo subfolder) and installs the pinned archive with a
 * drain → swap → reload → rollback sequence.
 */
export function createPluginUpdateService({
  projectDir,
  pluginsDir,
  updateDir,
  db = null,
  fetchFn = globalThis.fetch,
  logger = null,
  now = Date.now,
  hostVersion = () => null,
  reloadPlugin = null,
  drainPlugin = null,
  getSourceOverride = () => null,
  renameFn = renameSync,
  copyFn = cpSync,
} = {}) {
  if (typeof projectDir !== 'string' || projectDir === '') {
    throw new TypeError('createPluginUpdateService: projectDir é obrigatório.');
  }
  if (typeof pluginsDir !== 'string' || pluginsDir === '') {
    throw new TypeError('createPluginUpdateService: pluginsDir é obrigatório.');
  }
  if (typeof updateDir !== 'string' || updateDir === '') {
    throw new TypeError('createPluginUpdateService: updateDir é obrigatório.');
  }

  const stagingRoot = join(updateDir, STAGING_DIR);
  const trashRoot = join(pluginsDir, TRASH_DIR);
  const checksFile = join(updateDir, CHECKS_FILE);
  const updating = new Set();

  function pluginDir(id) {
    return join(pluginsDir, id);
  }

  function readLocalManifest(id) {
    try {
      const text = readFileSync(join(pluginDir(id), MANIFEST_FILE), 'utf8');
      return parseManifest(text, { dirName: id });
    } catch {
      return null;
    }
  }

  function recordedSource(id) {
    if (!db || typeof db.kvGet !== 'function') return null;

    try {
      return db.kvGet(id, SOURCE_KV_KEY, null);
    } catch {
      return null;
    }
  }

  function effectiveSource(id, manifest) {
    try {
      return getSourceOverride(id) ?? manifest?.source ?? null;
    } catch {
      return manifest?.source ?? null;
    }
  }

  function readChecks() {
    try {
      const parsed = JSON.parse(readFileSync(checksFile, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeChecks(checks) {
    try {
      mkdirSync(updateDir, { recursive: true });
      writeFileSync(checksFile, `${JSON.stringify(checks, null, 2)}\n`);
    } catch (error) {
      logger?.warn?.(`[plugins] não consegui salvar o cache de checks: ${error.message}`);
    }
  }

  function cacheKey(parsed) {
    return `${parsed.forge}:${parsed.projectPath}:${parsed.ref}:${parsed.subdir}`;
  }

  /**
   * Moves a path with rename, falling back to copy + remove when source and
   * destination live on different filesystems (EXDEV).
   */
  function movePath(from, to) {
    mkdirSync(dirname(to), { recursive: true });

    try {
      renameFn(from, to);
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error;

      copyFn(from, to, { recursive: true });
      rmSync(from, { recursive: true, force: true });
    }
  }

  function cleanTrash(id) {
    try {
      for (const entry of readdirSync(trashRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith(`${id}-`)) {
          rmSync(join(trashRoot, entry.name), { recursive: true, force: true });
        }
      }
    } catch {
      // No trash yet.
    }
  }

  /**
   * Checks one plugin source without downloading the archive.
   * Never throws for expected failures: returns `{ error, reason }` instead.
   */
  /**
   * Applies the comparison for an already resolved head. Shared by `check`
   * (ETag per plugin) and `checkAll` (one head per repository).
   */
  async function inspect({ id, local, source, parsed, cached, head, checks }) {
    const localVersion = local?.version ?? '0.0.0';
    const key = cacheKey(parsed);

    if (head.notModified) {
      if (!cached) return { id, error: true, reason: 'resposta 304 sem cache local; tente de novo.' };

      const remote = cached.manifest ?? null;
      const sha = cached.sha ?? null;
      const upToDate = remote
        ? !isNewerVersion(remote.version, localVersion)
        : sha !== null && sha === recordedSource(id)?.sha;

      return {
        id,
        upToDate,
        notModified: true,
        current: localVersion,
        remote: remote?.version ?? null,
        sha,
        notes: cached.notes ?? '',
        source: parsed,
      };
    }

    let text;

    try {
      text = await fetchRemoteManifest({ parsed, sha: head.sha, fetchFn });
    } catch (error) {
      return { id, error: true, reason: error.message };
    }

    let remote;

    try {
      remote = parseManifest(text, { dirName: id });
    } catch (error) {
      return { id, error: true, reason: `plugin.json remoto inválido: ${error.message}` };
    }

    checks[key] = {
      at: now(),
      sha: head.sha,
      etag: head.etag ?? null,
      notes: typeof head.notes === 'string' ? head.notes.slice(0, 200) : '',
      manifest: { version: remote.version, name: remote.name, description: remote.description },
    };
    writeChecks(checks);

    return {
      id,
      upToDate: !isNewerVersion(remote.version, localVersion),
      current: localVersion,
      remote: remote.version,
      sha: head.sha,
      notes: head.notes ?? '',
      source: parsed,
    };
  }

  async function check({ id, manifest = null } = {}) {
    if (typeof id !== 'string' || id === '') {
      throw new TypeError('check: id é obrigatório.');
    }

    const local = manifest ?? readLocalManifest(id);
    const source = effectiveSource(id, local);

    if (!source) {
      return { id, skipped: true, reason: 'o plugin não declara "source" no plugin.json.' };
    }

    if (updating.has(id)) {
      return { id, skipped: true, reason: 'já existe um update em andamento.' };
    }

    let parsed;

    try {
      parsed = parsePluginSource(source);
    } catch (error) {
      return { id, error: true, reason: error.message };
    }

    const checks = readChecks();
    const cached = checks[cacheKey(parsed)] ?? null;
    let head;

    try {
      head = await resolveSourceHead({ parsed, fetchFn, etag: cached?.etag ?? null });
    } catch (error) {
      return { id, error: true, reason: error.message };
    }

    return inspect({ id, local, source, parsed, cached, head, checks });
  }

  /**
   * Checks every plugin (or the given ids) that declares a `source`.
   * Plugins from the same repository share one head lookup, which keeps
   * GitHub's anonymous 60 req/hour quota manageable for big monorepos.
   */
  async function checkAll(ids = null) {
    const targets = Array.isArray(ids)
      ? ids
      : readdirSync(pluginsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('_'))
        .map((entry) => entry.name)
        .sort();
    const checks = readChecks();
    const heads = new Map();
    const results = [];
    const order = new Map(targets.map((id, index) => [id, index]));

    for (const id of targets) {
      const local = readLocalManifest(id);
      const source = effectiveSource(id, local);

      if (!source) continue;

      if (updating.has(id)) {
        results.push({ id, skipped: true, reason: 'já existe um update em andamento.' });
        continue;
      }

      let parsed;

      try {
        parsed = parsePluginSource(source);
      } catch (error) {
        results.push({ id, error: true, reason: error.message });
        continue;
      }

      const repoKey = `${parsed.forge}:${parsed.projectPath}:${parsed.ref}`;
      let head = heads.get(repoKey);

      if (!head) {
        try {
          // Unconditional on purpose: one head lookup shared by every plugin
          // in the repository (the 304 ETag only saves bytes, not quota).
          head = await resolveSourceHead({ parsed, fetchFn });
        } catch (error) {
          head = { error };
        }

        heads.set(repoKey, head);
      }

      if (head.error) {
        results.push({ id, error: true, reason: head.error.message });
        continue;
      }

      results.push(await inspect({
        id,
        local,
        source,
        parsed,
        cached: checks[cacheKey(parsed)] ?? null,
        head,
        checks,
      }));
    }

    return results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }

  function syntaxCheck(file) {
    const type = moduleTypeFor(file);
    const probeDir = join(stagingRoot, '.check');

    mkdirSync(probeDir, { recursive: true });

    const probe = join(probeDir, `entry-${process.pid}-${Date.now()}.${type === 'module' ? 'mjs' : 'cjs'}`);

    try {
      copyFileSync(file, probe);

      const result = spawnSync(process.execPath, ['--check', probe], { stdio: 'ignore', timeout: 10_000 });

      return !result.error && result.status === 0;
    } catch {
      return false;
    } finally {
      rmSync(probe, { force: true });
    }
  }

  function validateStaged({ id, dir, remote }) {
    const manifestFile = join(dir, MANIFEST_FILE);

    if (!existsSync(manifestFile)) {
      throw new PluginUpdateError(
        `o archive não tem plugin.json (confira a subpasta no source).`,
        { step: 'validate' },
      );
    }

    const entryFile = join(dir, remote.entry);

    if (!existsSync(entryFile)) {
      throw new PluginUpdateError(`o entry "${remote.entry}" não existe no plugin novo.`, { step: 'validate' });
    }

    if (!syntaxCheck(entryFile)) {
      throw new PluginUpdateError(`o entry "${remote.entry}" tem erro de sintaxe.`, { step: 'validate' });
    }
  }

  async function rollback({ id, backupDir }) {
    const current = pluginDir(id);
    const failed = join(trashRoot, `${id}-failed-${Date.now()}`);

    try {
      if (existsSync(current)) movePath(current, failed);
      movePath(backupDir, current);
    } catch (error) {
      logger?.error?.(`[plugins] rollback de "${id}" falhou: ${error.message}`);
      return false;
    }

    try {
      if (typeof reloadPlugin === 'function') await reloadPlugin(id);
    } catch (error) {
      logger?.error?.(`[plugins] versão anterior de "${id}" também falhou ao carregar: ${error.message}`);
    }

    rmSync(failed, { recursive: true, force: true });

    return true;
  }

  async function installStaged({
    id,
    stagedPluginDir,
    remote,
    pluginSource,
    parsed,
    sha,
    localVersion = null,
    notes = '',
  }) {
    const target = pluginDir(id);
    const existing = existsSync(target);

    // Wait for in-flight command executions before touching the files.
    if (existing && typeof drainPlugin === 'function') {
      try {
        await drainPlugin(id, { timeoutMs: DRAIN_WAIT_MS, pollMs: DRAIN_POLL_MS });
      } catch (error) {
        logger?.warn?.(`[plugins] drain de "${id}" não concluiu: ${error.message}`);
      }
    }

    const backupDir = existing
      ? join(trashRoot, `${id}-${new Date(now()).toISOString().replace(/[:.]/g, '-')}`)
      : null;

    if (backupDir) {
      cleanTrash(id);
      mkdirSync(trashRoot, { recursive: true });
      movePath(target, backupDir);
    }

    try {
      movePath(stagedPluginDir, target);
    } catch (error) {
      if (backupDir) movePath(backupDir, target);
      throw new PluginUpdateError(`falha ao instalar os arquivos novos: ${error.message}`, { step: 'swap' });
    }

    try {
      if (typeof reloadPlugin === 'function') await reloadPlugin(id);
    } catch (error) {
      if (backupDir) {
        const restored = await rollback({ id, backupDir });

        throw new PluginUpdateError(
          restored
            ? `o plugin novo falhou ao carregar (${error.message}); a versão anterior foi restaurada.`
            : `o plugin novo falhou ao carregar (${error.message}); o rollback também falhou, confira plugins/.trash.`,
          { step: 'reload', rolledBack: restored },
        );
      }

      rmSync(target, { recursive: true, force: true });
      throw new PluginUpdateError(
        `o plugin novo falhou ao carregar (${error.message}); nada foi mantido.`,
        { step: 'reload' },
      );
    }

    if (db && typeof db.kvSet === 'function' && pluginSource) {
      try {
        db.kvSet(id, SOURCE_KV_KEY, {
          source: pluginSource,
          forge: parsed.forge,
          projectPath: parsed.projectPath,
          ref: parsed.ref,
          subdir: parsed.subdir || null,
          sha,
          version: remote.version,
          updatedAt: now(),
        });
      } catch (error) {
        logger?.warn?.(`[plugins] não consegui registrar a fonte de "${id}": ${error.message}`);
      }
    }

    if (backupDir) rmSync(backupDir, { recursive: true, force: true });

    return {
      updated: true,
      id,
      from: localVersion ?? '0.0.0',
      to: remote.version,
      isNew: localVersion === null,
      sha,
      notes: typeof notes === 'string' ? notes.slice(0, 400) : '',
      source: parsed,
    };
  }

  async function runApply({ id, manifest: manifestOverride = null }) {
    const local = manifestOverride ?? readLocalManifest(id);

    if (!local) {
      throw new PluginUpdateError(`plugin "${id}" não encontrado em disco.`, { step: 'preflight' });
    }

    const resolvedSource = effectiveSource(id, local);

    if (!resolvedSource) {
      throw new PluginUpdateError(
        `plugin "${id}" não declara "source"; não sei de onde atualizar. Use !plugins source ${id} <url>.`,
        { step: 'preflight' },
      );
    }

    const parsed = parsePluginSource(resolvedSource);
    const head = await resolveSourceHead({ parsed, fetchFn });
    const recorded = recordedSource(id);

    if (recorded?.sha && recorded.sha === head.sha) {
      return { updated: false, upToDate: true, id, from: local.version, sha: head.sha };
    }

    const text = await fetchRemoteManifest({ parsed, sha: head.sha, fetchFn });
    let remote;

    try {
      remote = parseManifest(text, { dirName: id });
    } catch (error) {
      throw new PluginUpdateError(`plugin.json remoto inválido: ${error.message}`, { step: 'validate' });
    }

    const current = hostVersion();

    if (remote.minHostVersion && current && compareVersions(current, remote.minHostVersion) < 0) {
      throw new PluginUpdateError(
        `o plugin exige o bot ${remote.minHostVersion} ou mais novo (atual ${current}). Atualize o bot primeiro.`,
        { step: 'validate' },
      );
    }

    const stagingDir = join(stagingRoot, id);
    const stagedPluginDir = parsed.subdir ? join(stagingDir, parsed.subdir) : stagingDir;

    rmSync(stagingDir, { recursive: true, force: true });
    mkdirSync(stagingDir, { recursive: true });

    try {
      const download = await downloadArchive({ url: archiveUrl(parsed, head.sha), fetchFn });

      extractTarGzTo(download.buffer, stagingDir);
      validateStaged({ id, dir: stagedPluginDir, remote });
    } catch (error) {
      rmSync(stagingDir, { recursive: true, force: true });

      if (error instanceof PluginUpdateError) throw error;

      throw new PluginUpdateError(`falha ao preparar o plugin novo: ${error.message}`, { step: 'staging' });
    }

    try {
      return await installStaged({
        id,
        stagedPluginDir,
        remote,
        pluginSource: resolvedSource,
        parsed,
        sha: head.sha,
        localVersion: local.version,
        notes: head.notes,
      });
    } finally {
      rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  function findPluginDirs(root, { maxDepth = 5 } = {}) {
    const skip = new Set(['node_modules', '.git', '.tmp', 'test', 'tests', 'examples', 'docs', 'coverage']);
    const found = [];

    function walk(dir, relative, depth) {
      if (depth > maxDepth) return;

      let entries;

      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }

      if (entries.some((entry) => entry.isFile() && entry.name === MANIFEST_FILE)) {
        found.push({ dir, relative });
        return;
      }

      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || skip.has(entry.name)) continue;

        walk(join(dir, entry.name), relative ? `${relative}/${entry.name}` : entry.name, depth + 1);
      }
    }

    walk(root, '', 0);

    return found;
  }

  /**
   * Pulls every plugin from one repository in a single archive download.
   * New plugins are installed; existing ones are only replaced when the
   * remote version is newer (or `force`).
   */
  async function syncRepository({ repository, ids = null, force = false } = {}) {
    if (!repository || typeof repository.source !== 'string' || repository.source === '') {
      throw new TypeError('syncRepository: repository.source é obrigatório.');
    }

    const parsed = parsePluginSource(repository.source);
    const head = await resolveSourceHead({ parsed, fetchFn });
    const slug = String(repository.name ?? 'repo')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    const stagingDir = join(stagingRoot, `repo-${slug}-${now()}`);
    const results = [];
    const seen = new Set();

    rmSync(stagingDir, { recursive: true, force: true });
    mkdirSync(stagingDir, { recursive: true });

    try {
      const download = await downloadArchive({ url: archiveUrl(parsed, head.sha), fetchFn });

      extractTarGzTo(download.buffer, stagingDir);

      const base = parsed.subdir ? join(stagingDir, parsed.subdir) : stagingDir;

      for (const candidate of findPluginDirs(base)) {
        let remote;

        try {
          remote = parseManifest(readFileSync(join(candidate.dir, MANIFEST_FILE), 'utf8'));
        } catch (error) {
          results.push({
            id: candidate.relative || candidate.dir,
            error: true,
            reason: `plugin.json inválido: ${error.message}`,
          });
          continue;
        }

        const id = remote.id;

        if (seen.has(id)) continue;
        seen.add(id);

        if (Array.isArray(ids) && !ids.includes(id)) continue;

        if (updating.has(id)) {
          results.push({ id, skipped: true, reason: 'já existe um update em andamento.' });
          continue;
        }

        const local = readLocalManifest(id);

        if (local && !force && !isNewerVersion(remote.version, local.version)) {
          results.push({ id, upToDate: true, current: local.version, remote: remote.version });
          continue;
        }

        const current = hostVersion();

        if (remote.minHostVersion && current && compareVersions(current, remote.minHostVersion) < 0) {
          results.push({
            id,
            error: true,
            reason: `exige o bot ${remote.minHostVersion}+ (atual ${current}).`,
          });
          continue;
        }

        const relative = parsed.subdir
          ? `${parsed.subdir}/${candidate.relative}`.replace(/^\/+/, '')
          : candidate.relative;
        const pluginSource = formatPluginSource({ parsed, subdir: relative });

        updating.add(id);

        try {
          results.push(
            await installStaged({
              id,
              stagedPluginDir: candidate.dir,
              remote,
              pluginSource,
              parsed: parsePluginSource(pluginSource),
              sha: head.sha,
              localVersion: local?.version ?? null,
              notes: head.notes,
            }),
          );
        } catch (error) {
          results.push({ id, error: true, reason: error.message });
        } finally {
          updating.delete(id);
        }
      }
    } finally {
      rmSync(stagingDir, { recursive: true, force: true });
    }

    return { name: repository.name, sha: head.sha, results };
  }

  async function apply({ id, manifest = null } = {}) {
    if (typeof id !== 'string' || id === '') {
      throw new TypeError('apply: id é obrigatório.');
    }

    if (updating.has(id)) {
      throw new PluginUpdateError(`já existe um update em andamento para "${id}".`, { step: 'lock' });
    }

    updating.add(id);

    try {
      return await runApply({ id, manifest });
    } finally {
      updating.delete(id);
    }
  }

  function sourceInfo(id) {
    const local = readLocalManifest(id);
    const source = effectiveSource(id, local);

    if (!source) return null;

    let parsed = null;

    try {
      parsed = parsePluginSource(source);
    } catch {
      parsed = null;
    }

    return {
      id,
      version: local?.version ?? '0.0.0',
      source,
      forge: parsed?.forge ?? null,
      projectPath: parsed?.projectPath ?? null,
      ref: parsed?.ref ?? null,
      subdir: parsed?.subdir || null,
      minHostVersion: local?.minHostVersion ?? null,
      installed: recordedSource(id),
    };
  }

  return Object.freeze({ check, checkAll, apply, sourceInfo, syncRepository });
}
