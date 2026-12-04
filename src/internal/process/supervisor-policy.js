export const TERMINAL_EXIT_CODES = Object.freeze([78]);
/**
 * Exit code a worker uses to ask for a restart after applying an update.
 * The supervisor respawns immediately without counting it as instability.
 */
export const UPDATE_RESTART_EXIT_CODE = 20;
export const DEFAULT_RESTART_DELAYS_MS = Object.freeze([0, 1_000, 2_000, 5_000, 10_000, 30_000]);
export const STABLE_RUN_MS = 5 * 60_000;

export function shouldRestart({ code, stopping = false } = {}) {
  if (stopping) return false;
  if (code === 0) return false;
  if (TERMINAL_EXIT_CODES.includes(code)) return false;

  return true;
}

export function isUpdateRestart({ code } = {}) {
  return code === UPDATE_RESTART_EXIT_CODE;
}

export function computeRestartDelay(restartCount, delays = DEFAULT_RESTART_DELAYS_MS) {
  const index = Math.min(Math.max(restartCount, 0), delays.length - 1);
  return delays[index];
}

export function isStableRun(uptimeMs, thresholdMs = STABLE_RUN_MS) {
  return uptimeMs >= thresholdMs;
}