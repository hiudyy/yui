/**
 * Per-plugin circuit breaker: after `threshold` consecutive failures the
 * plugin pauses for `cooldownMs`. Success resets the counter.
 */
export function createCircuitBreaker({ threshold = 5, cooldownMs = 5 * 60 * 1000, now = Date.now } = {}) {
  const failures = new Map();
  const pausedUntil = new Map();

  function isPaused(pluginId) {
    const until = pausedUntil.get(pluginId) ?? 0;

    if (now() < until) return true;

    if (until > 0) {
      pausedUntil.delete(pluginId);
      failures.delete(pluginId);
    }

    return false;
  }

  function recordSuccess(pluginId) {
    failures.delete(pluginId);
  }

  function recordFailure(pluginId) {
    if (!pluginId) return { tripped: false };

    const count = (failures.get(pluginId) ?? 0) + 1;
    failures.set(pluginId, count);

    if (count >= threshold && !isPaused(pluginId)) {
      pausedUntil.set(pluginId, now() + cooldownMs);
      return { tripped: true, failures: count };
    }

    return { tripped: false, failures: count };
  }

  function reset(pluginId) {
    failures.delete(pluginId);
    pausedUntil.delete(pluginId);
  }

  return Object.freeze({ isPaused, recordSuccess, recordFailure, reset });
}
