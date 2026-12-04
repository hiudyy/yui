const SPACE_CHARS = new Set([' ', '\t', '\n', '\r']);
const QUOTE_CHARS = new Set(['"', "'"]);
const COMMAND_PATTERN = /^([^\s]+)([\s\S]*)$/;

function isSpace(char) {
  return SPACE_CHARS.has(char);
}

/**
 * Splits the argument portion of a command into tokens.
 * Single/double quotes group text; there are no escapes in v1.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function tokenizeArgs(text) {
  if (typeof text !== 'string') return [];

  const tokens = [];
  let index = 0;

  while (index < text.length) {
    while (index < text.length && isSpace(text[index])) index += 1;
    if (index >= text.length) break;

    const quote = text[index];

    if (QUOTE_CHARS.has(quote)) {
      const start = ++index;
      while (index < text.length && text[index] !== quote) index += 1;
      tokens.push(text.slice(start, index));
      if (index < text.length) index += 1;
      continue;
    }

    const start = index;
    while (index < text.length && !isSpace(text[index])) index += 1;
    tokens.push(text.slice(start, index));
  }

  return tokens;
}

/**
 * Parses a raw message text into a command name and its argument tokens.
 * Returns null when the text does not start with the prefix or has no name.
 *
 * @param {string} text
 * @param {{ prefix?: string }} [options]
 * @returns {{ name: string, rawArgs: string, tokens: string[] } | null}
 */
export function parseCommandText(text, { prefix = '!' } = {}) {
  if (typeof text !== 'string' || prefix === '' || !text.startsWith(prefix)) return null;

  const match = COMMAND_PATTERN.exec(text.slice(prefix.length));

  if (!match) return null;

  return Object.freeze({
    name: match[1],
    rawArgs: match[2].trimStart(),
    tokens: tokenizeArgs(match[2]),
  });
}

function coerceArgument(raw, spec) {
  let value = raw;

  if (spec.type === 'number') {
    const parsed = Number(raw);

    if (!Number.isFinite(parsed)) return { error: `"${spec.name}" deve ser um número.` };

    value = parsed;
  } else if (spec.type === 'boolean') {
    if (raw === 'true') value = true;
    else if (raw === 'false') value = false;
    else return { error: `"${spec.name}" deve ser true ou false.` };
  }

  if (spec.choices && !spec.choices.includes(value)) {
    return { error: `"${spec.name}" deve ser um de: ${spec.choices.join(', ')}.` };
  }

  return { value };
}

/**
 * Binds positional tokens to an argument specification.
 * Returns `{ args, error }`; `args` is frozen on success.
 *
 * @param {string[]} tokens
 * @param {readonly object[]} [specs]
 * @returns {{ args: Readonly<Record<string, unknown>>|null, error: string|null }}
 */
export function bindArguments(tokens, specs) {
  if (!specs) return { args: Object.freeze({}), error: null };

  const args = {};
  let index = 0;

  for (const spec of specs) {
    if (!spec || typeof spec.name !== 'string' || spec.name === '') {
      return { args: null, error: 'Definição de argumento inválida.' };
    }

    if (spec.rest) {
      const remainder = tokens.slice(index).join(' ');
      index = tokens.length;

      if (remainder === '' && spec.required) {
        return { args: null, error: `Falta o argumento "${spec.name}".` };
      }

      if (remainder !== '') args[spec.name] = remainder;
      else if (spec.default !== undefined) args[spec.name] = spec.default;

      continue;
    }

    if (tokens[index] === undefined) {
      if (spec.default !== undefined) args[spec.name] = spec.default;
      else if (spec.required) return { args: null, error: `Falta o argumento "${spec.name}".` };
      continue;
    }

    const coerced = coerceArgument(tokens[index], spec);

    if (coerced.error) return { args: null, error: coerced.error };

    args[spec.name] = coerced.value;
    index += 1;
  }

  if (index < tokens.length) return { args: null, error: 'Argumentos demais.' };

  return { args: Object.freeze(args), error: null };
}
