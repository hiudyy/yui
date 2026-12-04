const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const ENGINE_TERM = /^(>=|<=|>|<|=|\^|~)?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;

export function parseVersion(text) {
  if (typeof text !== 'string') return null;

  const match = VERSION_PATTERN.exec(text.trim());

  if (!match) return null;

  return Object.freeze({
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  });
}

function comparePrerelease(left, right) {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;

  const a = left.split('.');
  const b = right.split('.');
  const length = Math.max(a.length, b.length);

  for (let index = 0; index < length; index += 1) {
    const x = a[index];
    const y = b[index];

    if (x === undefined) return -1;
    if (y === undefined) return 1;

    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);

    if (xNumeric && yNumeric) {
      const diff = Number(x) - Number(y);

      if (diff !== 0) return Math.sign(diff);
    } else if (xNumeric !== yNumeric) {
      return xNumeric ? -1 : 1;
    } else {
      const diff = x.localeCompare(y);

      if (diff !== 0) return Math.sign(diff);
    }
  }

  return 0;
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);

  if (!a || !b) {
    throw new TypeError(`versão inválida: ${left} / ${right}`);
  }

  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }

  return comparePrerelease(a.prerelease, b.prerelease);
}

export function isNewerVersion(candidate, current) {
  try {
    return compareVersions(candidate, current) > 0;
  } catch {
    return false;
  }
}

function compareTuple(a, b) {
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }

  return 0;
}

/**
 * Minimal `engines.node` check for common ranges (`>=22.13.0`, `^22`, `~22.13`).
 * Unknown syntax is ignored instead of blocking an update.
 */
export function satisfiesNodeEngine(range, version) {
  const current = parseVersion(version);

  if (typeof range !== 'string' || range.trim() === '') return true;
  if (!current) return false;

  return range
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => {
      const match = ENGINE_TERM.exec(term);

      if (!match) return true;

      const operator = match[1] ?? '=';
      const target = {
        major: Number(match[2]),
        minor: match[3] === undefined ? 0 : Number(match[3]),
        patch: match[4] === undefined ? 0 : Number(match[4]),
      };
      const cmp = compareTuple(current, target);

      switch (operator) {
        case '>=':
          return cmp >= 0;
        case '<=':
          return cmp <= 0;
        case '>':
          return cmp > 0;
        case '<':
          return cmp < 0;
        case '^':
          return current.major === target.major && cmp >= 0;
        case '~':
          return current.major === target.major && current.minor === target.minor && cmp >= 0;
        default:
          return cmp === 0;
      }
    });
}
