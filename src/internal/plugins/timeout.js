/**
 * Runs `fn` and rejects if it does not settle within `ms`.
 * A non-positive or non-finite timeout disables the limit.
 * Late settle/reject of a timed-out task is swallowed by Promise.race.
 *
 * The timer is intentionally ref'd: while the caller awaits this promise the
 * timeout is the only thing keeping the event loop alive, so `unref()` would
 * let Node exit mid-await ("Promise resolution is still pending but the event
 * loop has already resolved"). It is always cleared once the task settles.
 */
export async function runWithTimeout(fn, ms, label = 'operação') {
  if (!Number.isFinite(ms) || ms <= 0) return fn();

  let timer;

  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout de ${ms}ms em ${label}.`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}