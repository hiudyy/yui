import { runWithTimeout } from './timeout.js';

/**
 * In-process event bus shared by the host and plugins.
 * Listeners are tracked per plugin so the host can drop them on unload.
 * `raw` listeners receive every forwarded zapo event as `{ name, payload }`.
 */
export function createEventBus({ logger, onError } = {}) {
  const listeners = new Map();

  function sortByPriority(list) {
    return list.sort((a, b) => b.priority - a.priority);
  }

  function on(pluginId, type, handler, { priority = 0, filter, includeSelf = false } = {}) {
    if (typeof handler !== 'function') {
      throw new TypeError('O handler do evento deve ser uma função.');
    }

    const entry = {
      pluginId,
      handler,
      priority: Number.isFinite(priority) ? priority : 0,
      filter: typeof filter === 'function' ? filter : null,
      includeSelf: includeSelf === true,
    };

    const list = listeners.get(type) ?? [];
    listeners.set(type, sortByPriority([...list, entry]));

    return () => off(pluginId, type, handler);
  }

  function off(pluginId, type, handler) {
    const list = listeners.get(type);

    if (!list) return false;

    const next = list.filter((entry) => !(entry.pluginId === pluginId && entry.handler === handler));

    if (next.length === list.length) return false;

    if (next.length === 0) listeners.delete(type);
    else listeners.set(type, next);

    return true;
  }

  function removePlugin(pluginId) {
    let removed = 0;

    for (const [type, list] of [...listeners.entries()]) {
      const next = list.filter((entry) => entry.pluginId !== pluginId);
      removed += list.length - next.length;

      if (next.length === 0) listeners.delete(type);
      else listeners.set(type, next);
    }

    return removed;
  }

  function resolveTimeout(timeoutMs, pluginId) {
    return typeof timeoutMs === 'function' ? timeoutMs(pluginId) : timeoutMs;
  }

  async function emit(type, payload, context = {}) {
    const handlerContext = Object.freeze({ fromSelf: context.fromSelf === true });

    for (const entry of listeners.get(type) ?? []) {
      if (context.pluginFilter && !context.pluginFilter(entry.pluginId)) continue;

      if (entry.filter) {
        let matched = false;

        try {
          matched = entry.filter(payload) === true;
        } catch (error) {
          logger?.error?.(`Filtro do listener de "${type}" do plugin ${entry.pluginId} falhou.`, error);
          continue;
        }

        if (!matched) continue;
      }

      if (!entry.includeSelf && context.fromSelf) continue;

      const timeoutMs = resolveTimeout(context.timeoutMs, entry.pluginId);

      try {
        await runWithTimeout(
          () => entry.handler(payload, handlerContext),
          timeoutMs,
          `listener de "${type}" do plugin ${entry.pluginId}`,
        );
      } catch (error) {
        logger?.error?.(`Falha no listener de "${type}" do plugin ${entry.pluginId}.`, error);

        if (typeof onError === 'function') {
          try {
            onError(entry.pluginId, error, type);
          } catch {
            // Error hooks must never break dispatch.
          }
        }
      }
    }
  }

  /**
   * Emits a raw zapo event: named listeners (`on(name)`) and `raw` listeners
   * (`on('raw')`, wrapped as `{ name, payload }`) both receive it.
   */
  async function emitRaw(name, payload, context = {}) {
    await emit(name, payload, context);
    await emit('raw', { name, payload }, context);
  }

  function countFor(pluginId) {
    let total = 0;

    for (const list of listeners.values()) {
      total += list.filter((entry) => entry.pluginId === pluginId).length;
    }

    return total;
  }

  function clear() {
    listeners.clear();
  }

  return Object.freeze({ on, off, removePlugin, emit, emitRaw, countFor, clear, types: () => [...listeners.keys()] });
}