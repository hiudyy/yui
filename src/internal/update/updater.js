import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isNewerVersion, satisfiesNodeEngine } from './version.js';
import { downloadArchive, fetchChecksum, resolveBranchHead, resolveStableRelease, sha256Hex } from './source.js';
import { extractTarGzTo } from './tar.js';
import { createStateStore, readProjectVersion } from './state.js';
import { createBackupManager } from './backup.js';
import { createCodeSwapper } from './swap.js';
import { UPDATE_RESTART_EXIT_CODE } from '../process/supervisor-policy.js';

export const RESTART_EXIT_CODE = UPDATE_RESTART_EXIT_CODE;
export const BOOT_FAILURE_ROLLBACK_LIMIT = 2;

export class UpdateError extends Error {
  constructor(message, { step = null } = {}) {
    super(message);
    this.name = 'UpdateError';
    this.step = step;
  }
}

function assetNameFromUrl(url) {
  try {
    return new URL(url).pathname.split('/').at(-1) ?? '';
  } catch {
    return '';
  }
}

/**
 * Full update orchestrator: check → download → validate → backup → swap.
 * The restart is done by exiting with `RESTART_EXIT_CODE`; the supervisor
 * respawns the worker and the boot reconciliation confirms or rolls back.
 */
export function createUpdater({
  projectDir,
  repo,
  branch = 'main',
  now = Date.now,
  fetchFn = globalThis.fetch,
  spawn = spawnSync,
  statePath,
  updateDir,
  hasIpc = typeof process.send === 'function',
  swapper = null,
  backups: backupsOverride = null,
} = {}) {
  if (typeof projectDir !== 'string' || projectDir === '') {
    throw new TypeError('createUpdater: projectDir é obrigatório.');
  }
  if (typeof repo !== 'string' || repo === '') {
    throw new TypeError('createUpdater: repo é obrigatório.');
  }

  const dataUpdateDir = updateDir ?? join(projectDir, 'data', 'update');
  const state = createStateStore({ filePath: statePath ?? join(dataUpdateDir, 'state.json'), now });
  const backups = backupsOverride ?? createBackupManager({ projectDir, updateDir: dataUpdateDir, now });
  const codeSwapper = swapper ?? createCodeSwapper({ projectDir });

  /**
   * Staging lives inside `data/update` so the swap is a same-filesystem
   * rename. Using the OS temp dir breaks on systems where /tmp is a
   * different device (EXDEV).
   */
  function createStagingDir() {
    const dir = join(dataUpdateDir, 'staging');

    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });

    return dir;
  }

  function currentVersion() {
    return readProjectVersion(projectDir);
  }

  function resolveTarget({ channel = 'stable', etag = null } = {}) {
    return channel === 'beta'
      ? resolveBranchHead({ repo, branch, fetchFn, etag })
      : resolveStableRelease({ repo, fetchFn, etag });
  }

  function validateStaging(stagingDir) {
    const pkgFile = join(stagingDir, 'package.json');

    if (!existsSync(pkgFile)) throw new UpdateError('staging sem package.json.');
    if (!existsSync(join(stagingDir, 'src'))) throw new UpdateError('staging sem a pasta src.');

    let pkg;

    try {
      pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
    } catch (error) {
      throw new UpdateError(`package.json do update inválido: ${error.message}`);
    }

    const engines = pkg.engines?.node;

    if (engines && !satisfiesNodeEngine(engines, process.versions.node)) {
      throw new UpdateError(
        `a versão nova exige Node ${engines}; este processo roda Node ${process.versions.node}. Atualize o Node antes.`,
      );
    }

    return pkg;
  }

  function dependenciesChanged(stagingDir) {
    for (const name of ['package.json', 'package-lock.json']) {
      const current = join(projectDir, name);
      const staged = join(stagingDir, name);

      if (!existsSync(staged)) continue;
      if (!existsSync(current)) return true;

      try {
        if (sha256Hex(readFileSync(current)) !== sha256Hex(readFileSync(staged))) return true;
      } catch {
        return true;
      }
    }

    return false;
  }

  function runNpmCi() {
    const result = spawn('npm', ['ci', '--no-audit', '--no-fund'], {
      cwd: projectDir,
      stdio: 'ignore',
      encoding: 'utf8',
    });

    if (result.error) throw new UpdateError(`npm ci não pôde rodar: ${result.error.message}`, { step: 'npm-ci' });
    if (result.status !== 0) {
      throw new UpdateError('npm ci falhou; node_modules pode ter ficado inconsistente.', { step: 'npm-ci' });
    }
  }

  /**
   * Checks the configured channel without downloading anything.
   */
  async function check({ channel = 'stable' } = {}) {
    const lastCheck = state.read().lastCheck;
    const etag = lastCheck?.channel === channel ? lastCheck.etag : null;
    const target = await resolveTarget({ channel, etag });

    if (target.notModified) {
      const current = currentVersion();
      const installed = state.read().installed;
      const latest = lastCheck?.latest ?? current;
      const upToDate = channel === 'stable'
        ? !isNewerVersion(latest, current)
        : Boolean(lastCheck?.sha) && lastCheck.sha === installed?.sha;

      return {
        upToDate,
        notModified: true,
        channel,
        latest,
        tag: lastCheck?.tag ?? null,
        sha: lastCheck?.sha ?? null,
        current,
      };
    }

    if (target.unavailable) {
      return { upToDate: true, unavailable: true, reason: target.reason, channel, current: currentVersion() };
    }

    state.update((current) => ({
      ...current,
      lastCheck: {
        at: now(),
        channel,
        latest: target.version,
        tag: target.tag ?? null,
        sha: target.sha ?? null,
        etag: target.etag ?? null,
      },
    }));

    const installed = state.read().installed;
    const upToDate = channel === 'stable'
      ? !isNewerVersion(target.version, currentVersion())
      : target.sha !== null && target.sha === installed?.sha;

    return { upToDate, channel, current: currentVersion(), ...target };
  }

  async function resolveChecksum(target) {
    if (target.channel !== 'stable' || !target.hasAsset) return null;
    if (target.digest?.startsWith('sha256:')) return target.digest.slice('sha256:'.length);

    if (target.checksumUrl) {
      return fetchChecksum({ url: target.checksumUrl, fileName: assetNameFromUrl(target.downloadUrl), fetchFn });
    }

    return null;
  }

  /**
   * Applies the update from the configured channel.
   * Never restarts by itself — returns `{ restart: true }` and the caller
   * schedules the process exit with RESTART_EXIT_CODE.
   */
  async function apply({ channel = 'stable', allowNoSupervisor = false, beforeBackup = null } = {}) {
    const lock = state.acquireLock({ op: 'update' });

    if (!lock.ok) {
      throw new UpdateError('Já existe um update em andamento (ou um lock preso de uma execução anterior).');
    }

    try {
      const target = await resolveTarget({ channel });

      if (target.notModified || target.unavailable) {
        return { upToDate: true, current: currentVersion(), reason: target.reason ?? null };
      }

      const installed = state.read().installed;

      if (channel === 'stable' && !isNewerVersion(target.version, currentVersion())) {
        return { upToDate: true, current: currentVersion(), latest: target.version };
      }

      if (channel === 'beta' && target.sha !== null && target.sha === installed?.sha) {
        return { upToDate: true, current: currentVersion(), latest: target.tag };
      }

      if (!hasIpc && !allowNoSupervisor) {
        throw new UpdateError(
          'o bot não está sob o supervisor; o auto-restart não seria seguro. Rode "npm run update" no terminal (ou inicie com npm start).',
        );
      }

      const expectedSha = await resolveChecksum(target);
      const download = await downloadArchive({ url: target.downloadUrl, fetchFn, expectedSha256: expectedSha });
      // Staging MUST live on the same filesystem as the project: renaming from
      // /tmp (tmpfs) into the project fails with EXDEV on many systems.
      const stagingDir = createStagingDir();

      let pkg;
      let depsChanged;

      try {
        extractTarGzTo(download.buffer, stagingDir);
        pkg = validateStaging(stagingDir);
        depsChanged = dependenciesChanged(stagingDir);
      } catch (error) {
        rmSync(stagingDir, { recursive: true, force: true });
        throw error;
      }

      const from = currentVersion();
      const to = channel === 'beta' ? target.tag : (pkg.version ?? target.version);

      // The database may still have a hot WAL; let the caller checkpoint it
      // before the file copy so the backup is self-consistent.
      if (typeof beforeBackup === 'function') {
        try {
          beforeBackup();
        } catch {
          // A checkpoint failure must not block the update.
        }
      }

      const backup = backups.create({ version: from });

      function fail(error) {
        try {
          codeSwapper.restore({ backupDir: backup.dir });
        } catch {
          // The manifest is written before any move, so this normally works.
        }

        state.update((s) => ({ ...s, pending: null }));
        rmSync(stagingDir, { recursive: true, force: true });

        return error;
      }

      // Record `pending` before touching the tree: if the process dies during
      // the swap or npm ci, the next boot knows how to roll back.
      state.update((current) => ({
        ...current,
        pending: {
          from,
          to,
          channel,
          ref: target.tag,
          sha: target.sha ?? null,
          backupDir: backup.dir,
          startedAt: now(),
          attempts: 0,
        },
      }));

      try {
        codeSwapper.apply({ stagingDir, backupDir: backup.dir });
      } catch (error) {
        throw fail(new UpdateError(`falha ao aplicar os arquivos: ${error.message}`, { step: 'swap' }));
      }

      rmSync(stagingDir, { recursive: true, force: true });

      if (depsChanged) {
        try {
          runNpmCi();
        } catch (error) {
          // Without a consistent node_modules the next boot would fail.
          throw fail(error);
        }
      }

      return {
        updated: true,
        from,
        to,
        channel,
        notes: target.notes ?? '',
        ranNpmCi: depsChanged,
        restart: true,
      };
    } finally {
      state.releaseLock();
    }
  }

  /**
   * Boot-time reconciliation. Runs before sockets or the database open.
   *
   * - No pending update: seeds `installed` on first boot.
   * - Pending update, attempts under the limit: counts this boot attempt and
   *   lets the process start; `confirmBoot()` closes the update once healthy.
   * - Pending update, attempts at the limit: restores code + data together and
   *   asks the caller to restart into the restored tree.
   */
  function beginBoot() {
    const current = state.read();

    if (!current.pending) {
      if (!current.installed) {
        state.update((s) => ({
          ...s,
          installed: { version: currentVersion(), channel: 'stable', ref: null, sha: null, at: now() },
        }));
      }

      return { rolledBack: false, pending: null };
    }

    const pending = current.pending;
    const attempts = pending.attempts ?? 0;

    if (attempts >= BOOT_FAILURE_ROLLBACK_LIMIT) {
      // Migrations never go down: code and data travel back together.
      try {
        codeSwapper.restore({ backupDir: pending.backupDir });

        try {
          backups.restore({ backupDir: pending.backupDir });
        } catch {
          // Data restore is best effort; code rollback is the critical part.
        }
      } catch (error) {
        // Corrupt/missing backup: never trap the bot in a boot loop. Clear the
        // pending update and let the current tree try to start.
        state.update((s) => ({ ...s, pending: null }));

        return {
          rolledBack: false,
          action: 'rollback-failed',
          error,
          from: pending.to,
          to: pending.from,
          backupDir: pending.backupDir,
        };
      }

      state.update((s) => ({
        ...s,
        pending: null,
        installed: {
          version: pending.from,
          channel: s.installed?.channel ?? pending.channel,
          ref: null,
          sha: s.installed?.sha ?? null,
          at: now(),
        },
      }));

      return {
        rolledBack: true,
        action: 'rollback',
        from: pending.to,
        to: pending.from,
        backupDir: pending.backupDir,
      };
    }

    state.update((s) => ({ ...s, pending: { ...s.pending, attempts: attempts + 1 } }));

    return { rolledBack: false, action: 'attempt', attempts: attempts + 1, pending };
  }

  /**
   * Called once the bot is connected: the pending update booted fine.
   */
  function confirmBoot() {
    const current = state.read();

    if (!current.pending) return { action: null };

    const pending = current.pending;

    state.update((s) => ({
      ...s,
      installed: {
        version: pending.to,
        channel: pending.channel,
        ref: pending.ref,
        sha: pending.sha,
        at: now(),
      },
      pending: null,
    }));

    return { action: 'confirmed', update: pending };
  }

  function status() {
    const current = state.read();

    return {
      version: currentVersion(),
      installed: current.installed,
      pending: current.pending,
      lastCheck: current.lastCheck,
      backups: backups.list(),
    };
  }

  function rollback() {
    const current = state.read();
    const latest = backups.list().at(-1);
    const backupDir = current.pending?.backupDir ?? (latest ? join(backups.backupsRoot, latest) : null);

    if (!backupDir) throw new UpdateError('Nenhum backup disponível para rollback.');

    codeSwapper.restore({ backupDir });

    try {
      backups.restore({ backupDir });
    } catch {
      // Best effort.
    }

    state.update((s) => ({
      ...s,
      pending: null,
      installed: {
        version: currentVersion(),
        channel: s.installed?.channel ?? 'stable',
        ref: null,
        sha: null,
        at: now(),
      },
    }));

    return { rolledBack: true, backupDir };
  }

  return Object.freeze({
    check,
    apply,
    status,
    rollback,
    beginBoot,
    confirmBoot,
    currentVersion,
  });
}
