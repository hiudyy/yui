import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Creates an isolated workspace with plugins/ and data/ directories.
 */
export async function createTempWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'yui-plugin-'));
  const pluginsDir = join(root, 'plugins');
  const dataDir = join(root, 'data');

  await mkdir(pluginsDir, { recursive: true });
  await mkdir(dataDir, { recursive: true });

  return {
    root,
    pluginsDir,
    dataDir,
    dbPath: join(dataDir, 'yui.sqlite'),
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/**
 * Writes a plugin folder (plugin.json + entry file) into the workspace.
 */
export async function writePlugin(workspace, id, { manifest, code }) {
  const dir = join(workspace.pluginsDir, id);

  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(dir, manifest.entry ?? 'index.js'), code);

  return dir;
}

/**
 * Logger that records entries for assertions.
 */
export function createFakeLogger() {
  const entries = [];
  const write = (level) => (...args) => {
    entries.push({ level, args });
  };

  return {
    entries,
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
  };
}

/**
 * Minimal WhatsApp client double for host tests.
 */
export function createFakeClient({
  sendResult = { id: 'sent-id' },
  groupMetadata = null,
} = {}) {
  const sends = [];
  const client = new EventEmitter();

  client.sends = sends;
  client.message = {
    async send(...args) {
      sends.push(args);
      return sendResult;
    },
  };
  client.group = {
    async queryGroupMetadata() {
      return groupMetadata;
    },
  };
  client.getState = () => ({ connected: true, registered: true });
  client.getSelfJid = () => '5511999999999@s.whatsapp.net';

  return client;
}

/**
 * Convenience harness combining workspace, fake client and logger.
 */
export async function createPluginHarness() {
  const workspace = await createTempWorkspace();

  return {
    ...workspace,
    client: createFakeClient(),
    logger: createFakeLogger(),
  };
}