export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_TIMEOUT_MS = 90_000;
export const HEARTBEAT_CHECK_INTERVAL_MS = 15_000;

/**
 * Sends a heartbeat to the supervisor over the IPC channel.
 * No-op when the process was not spawned with an IPC channel.
 */
export function startHeartbeat({
  intervalMs = HEARTBEAT_INTERVAL_MS,
  send = typeof process.send === 'function' ? process.send.bind(process) : null,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onError = () => {},
} = {}) {
  if (typeof send !== 'function') {
    return { stop() {} };
  }

  let timer = null;

  function beat() {
    try {
      send({ type: 'heartbeat', at: Date.now() });
    } catch (error) {
      onError(error);
    }
  }

  function schedule() {
    timer = setTimer(() => {
      beat();
      schedule();
    }, intervalMs);
  }

  beat();
  schedule();

  return {
    stop() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
  };
}