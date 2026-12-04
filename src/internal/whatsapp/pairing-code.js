import { createInterface } from 'node:readline';
import { createStyler } from '../shared/terminal-style.js';

const RULE_WIDTH = 44;

function renderRule(style) {
  return style.dim('─'.repeat(RULE_WIDTH));
}

export function formatPairingBanner(style) {
  return [
    '',
    renderRule(style),
    `  ${style.cyan('📱')} ${style.bold('Pareamento por código')}`,
    renderRule(style),
    `  Digite o número do WhatsApp com ${style.bold('DDI + DDD')}.`,
    `  ${style.dim('Exemplo:')} 5511999999999`,
    '',
  ].join('\n');
}

export function formatPairingCodeBox(code, style) {
  return [
    '',
    renderRule(style),
    `  ${style.green('✅')} ${style.bold('Código de pareamento')}`,
    renderRule(style),
    '',
    `      ${style.green(style.bold(formatPairingCode(code)))}`,
    '',
    '  No celular: WhatsApp → Aparelhos conectados',
    `  ${style.dim('→')} Conectar com número de telefone`,
    '  Digite o código acima quando solicitado.',
    renderRule(style),
    '',
  ].join('\n');
}

/**
 * Prompt user for phone number via terminal readline.
 * Returns a promise that resolves with the trimmed input.
 */
export function promptPhoneNumber({
  question = 'Número: ',
  input = process.stdin,
  output = process.stdout,
  banner = true,
} = {}) {
  return new Promise((resolve) => {
    const style = createStyler(output);

    if (banner) {
      output.write(`${formatPairingBanner(style)}\n`);
    }

    const rl = createInterface({ input, output });
    rl.question(`  ${style.cyan(style.bold(`→ ${question}`))}`, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * Format an 8-character pairing code as XXXX-XXXX for display.
 * Pure function — no side effects.
 */
export function formatPairingCode(code) {
  if (!code || code.length !== 8) return code;
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * Request a pairing code from the WhatsApp client and display it.
 * Orchestrates prompt → request → display.
 */
export async function requestAndDisplayPairingCode(
  client,
  logger,
  { promptFn = promptPhoneNumber, onPhone = () => {} } = {},
) {
  const phone = await promptFn();

  if (!phone) {
    logger.error('Nenhum número de telefone fornecido.');
    return null;
  }

  onPhone(phone);

  try {
    const code = await client.auth.requestPairingCode(phone);
    console.log(formatPairingCodeBox(code, createStyler(process.stdout)));
    return code;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'erro desconhecido';
    logger.error('Falha ao obter código de pareamento.', { error: message });
    return null;
  }
}