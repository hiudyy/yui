/**
 * Per-plugin scheduler. Tracks every timer so the host can cancel them all on unload.
 * Timer primitives are injectable for deterministic tests.
 */
export function createScheduler({
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  const timeouts = new Set();
  const intervals = new Set();

  function after(delayMs, fn) {
    let handle;
    const wrapped = () => {
      timeouts.delete(handle);
      fn();
    };

    handle = setTimer(wrapped, delayMs);
    timeouts.add(handle);
    return handle;
  }

  function every(intervalMs, fn) {
    const handle = setIntervalFn(fn, intervalMs);
    intervals.add(handle);
    return handle;
  }

  function cancel(handle) {
    if (timeouts.delete(handle)) {
      clearTimer(handle);
      return true;
    }

    if (intervals.delete(handle)) {
      clearIntervalFn(handle);
      return true;
    }

    return false;
  }

  function clearAll() {
    for (const handle of timeouts) clearTimer(handle);
    for (const handle of intervals) clearIntervalFn(handle);
    timeouts.clear();
    intervals.clear();
  }

  function pending() {
    return timeouts.size + intervals.size;
  }

  return Object.freeze({ after, every, cancel, clearAll, pending });
}
