import { resolve } from 'node:path';

/**
 * Configuração fixa do bot. Não há leitura de ambiente.
 * Preferências de operação (prefixo, dono, nomes) ficam no SQLite e são
 * editadas via `!config`; os valores abaixo são apenas os defaults.
 */
export const config = Object.freeze({
  sessionId: 'yui',
  storePath: resolve('.auth/state.sqlite'),
  logLevel: 'error',
  reconnectBaseMs: 1_000,
  reconnectMaxMs: 60_000,
  healthCheckIntervalMs: 15_000,
  healthCheckFailures: 5,
  connectTimeoutMs: 20_000,
  pluginsDir: resolve('plugins'),
  pluginDbPath: resolve('data/yui.sqlite'),
  pluginBinariesDir: resolve('data/binaries'),
  pluginsStrict: false,
  pluginTimeoutMs: 10_000,
  pluginWatch: false,
  pluginDebugEvents: false,
  commandPrefix: '!',
  commandUnknown: 'ignore',
  pluginsEnabled: Object.freeze(['*']),
  pluginsDisabled: Object.freeze([]),
  ownerJids: Object.freeze([]),
  updateRepo: 'hiudyy/yui',
  updateBranch: 'main',
  updateDir: resolve('data/update'),
  updateCheckIntervalMs: 30 * 60_000,
  updateInitialCheckMs: 2 * 60_000,
});

export default config;