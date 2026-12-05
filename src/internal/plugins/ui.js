/**
 * Shared WhatsApp formatting helpers (pure functions).
 * Used by host commands and exposed to plugins as `ctx.ui`.
 */

export function bold(text) {
  return `*${text}*`;
}

export function italic(text) {
  return `_${text}_`;
}

export function code(text) {
  return `\`${text}\``;
}

/**
 * Replaces `{prefix}` placeholders with the current command prefix.
 * Plugin metadata (tutorial/usage/examples) uses it so the text follows
 * whatever prefix the bot is configured with.
 */
export function applyPrefix(text, prefix) {
  if (typeof text !== 'string') return text;

  return text.split('{prefix}').join(prefix);
}

/**
 * Joins items as WhatsApp bullets: `• item` per line.
 */
export function bullets(items) {
  if (!Array.isArray(items)) return '';
  return items.map((item) => `• ${item}`).join('\n');
}

/**
 * Renders a titled section header: `🔌 *Plugins (2)*`.
 */
export function title(icon, text) {
  return `${icon} *${text}*`;
}

/**
 * Chooses singular/plural by count: `plural(2, 'comando', 'comandos')` → "2 comandos".
 */
export function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function error(text) {
  return `🚫 ${text}`;
}

export function success(text) {
  return `✅ ${text}`;
}

export function warn(text) {
  return `⚠️ ${text}`;
}

export function hint(text) {
  return `ℹ️ ${text}`;
}

export function createUiHelpers() {
  return Object.freeze({
    bold,
    italic,
    code,
    applyPrefix,
    bullets,
    title,
    plural,
    error,
    success,
    warn,
    hint,
  });
}
