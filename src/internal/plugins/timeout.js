/**
 * Runs `fn` and rejects if it does not settle within `ms`.
 * A non-positive or non-finite timeout disables the limit.
 * Late settle/reject of a timed-out task is swallowed by Promise.race.
 */
export async function runWithTimeout(fn, ms, label = 'operação') {
  if (!Number.isFinite(ms) || ms <= 0) return fn();

  let timer;

  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout de ${ms}ms em ${label}.`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}