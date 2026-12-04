const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40 });
const DEFAULT_LEVEL = 'warn';

/**
 * Creates a level-gated logger with an optional prefix.
 * Keeps logging concerns out of the modules that receive it via injection.
 *
 * @param {{ level?: keyof typeof LEVELS, prefix?: string, sink?: Console }} [options]
 */
export function createLogger({ level = DEFAULT_LEVEL, prefix = '', sink = console } = {}) {
  const threshold = LEVELS[level] ?? LEVELS[DEFAULT_LEVEL];
  const tag = prefix;

  function write(name, args) {
    if (LEVELS[name] < threshold) return;

    const method = typeof sink[name] === 'function' ? sink[name] : sink.log;

    if (typeof method !== 'function') return;

    method.call(sink, ...(tag ? [tag, ...args] : args));
  }

  return Object.freeze({
    debug: (...args) => write('debug', args),
    info: (...args) => write('info', args),
    warn: (...args) => write('warn', args),
    error: (...args) => write('error', args),
  });
}
