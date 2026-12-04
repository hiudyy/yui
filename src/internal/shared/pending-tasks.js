const DEFAULT_DRAIN_TIMEOUT_MS = 5_000;

export function createPendingTaskTracker({
  timeoutMs = DEFAULT_DRAIN_TIMEOUT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const pending = new Set();
  let accepting = true;

  function track(task) {
    if (!accepting) return null;

    const tracked = Promise.resolve(task).finally(() => {
      pending.delete(tracked);
    });
    pending.add(tracked);
    return tracked;
  }

  function isAccepting() {
    return accepting;
  }

  async function drain() {
    accepting = false;
    const tasks = [...pending];

    if (tasks.length === 0) return;

    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimer(resolve, timeoutMs);
    });

    await Promise.race([Promise.allSettled(tasks), timeout]);
    clearTimer(timer);
  }

  return { track, isAccepting, drain };
}
