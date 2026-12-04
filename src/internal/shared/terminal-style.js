const ANSI_CODES = Object.freeze({
  bold: '1',
  dim: '2',
  red: '31',
  green: '32',
  yellow: '33',
  cyan: '36',
});

export function supportsColor(stream) {
  return Boolean(stream?.isTTY);
}

/**
 * Build a set of text styling helpers (bold, dim, colors).
 * Falls back to identity functions when the stream is not a TTY.
 */
export function createStyler(stream) {
  const enabled = supportsColor(stream);

  return Object.fromEntries(
    Object.entries(ANSI_CODES).map(([name, code]) => [
      name,
      (text) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : text),
    ]),
  );
}

/** Identity styler for tests or plain output. */
export const plainStyler = Object.freeze(
  Object.fromEntries(Object.keys(ANSI_CODES).map((name) => [name, (text) => text])),
);