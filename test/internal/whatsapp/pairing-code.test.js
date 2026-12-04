import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatPairingBanner,
  formatPairingCode,
  formatPairingCodeBox,
  requestAndDisplayPairingCode,
} from '../../../src/internal/whatsapp/pairing-code.js';
import { createStyler, plainStyler } from '../../../src/internal/shared/terminal-style.js';

test('formatPairingBanner mostra instruções de DDI e exemplo', () => {
  const output = formatPairingBanner(plainStyler);
  assert.ok(output.includes('DDI + DDD'));
  assert.ok(output.includes('5511999999999'));
});

test('formatPairingCodeBox destaca o código formatado e o caminho no celular', () => {
  const output = formatPairingCodeBox('ABCD1234', plainStyler);
  assert.ok(output.includes('ABCD-1234'));
  assert.ok(output.includes('Aparelhos conectados'));
});

test('createStyler aplica ANSI em TTY e texto puro fora dele', () => {
  const colored = createStyler({ isTTY: true });
  const plain = createStyler({ isTTY: false });

  assert.ok(colored.bold('x').includes('\x1b[1m'));
  assert.equal(plain.bold('x'), 'x');
  assert.equal(plainStyler.cyan('x'), 'x');
});

test('formatPairingCode formats 8-char code as XXXX-XXXX', () => {
  assert.equal(formatPairingCode('ABCD1234'), 'ABCD-1234');
});

test('formatPairingCode returns original value for non-8-char input', () => {
  assert.equal(formatPairingCode('SHORT'), 'SHORT');
  assert.equal(formatPairingCode(''), '');
  assert.equal(formatPairingCode(null), null);
  assert.equal(formatPairingCode(undefined), undefined);
});

test('requestAndDisplayPairingCode calls promptFn and client.auth.requestPairingCode', async () => {
  let requestedPhone = null;
  const mockClient = {
    auth: {
      requestPairingCode: async (phone) => {
        requestedPhone = phone;
        return 'WXYZ9876';
      },
    },
  };
  const logs = [];
  const mockLogger = { error: (...args) => logs.push(args) };
  const mockPrompt = async () => '5511999999999';

  const result = await requestAndDisplayPairingCode(mockClient, mockLogger, {
    promptFn: mockPrompt,
  });

  assert.equal(requestedPhone, '5511999999999');
  assert.equal(result, 'WXYZ9876');
  assert.equal(logs.length, 0);
});

test('requestAndDisplayPairingCode returns null and logs error on empty phone', async () => {
  const mockClient = { auth: { requestPairingCode: async () => 'SHOULD_NOT_CALL' } };
  const errors = [];
  const mockLogger = { error: (...args) => errors.push(args) };
  const mockPrompt = async () => '';

  const result = await requestAndDisplayPairingCode(mockClient, mockLogger, {
    promptFn: mockPrompt,
  });

  assert.equal(result, null);
  assert.equal(errors.length, 1);
});

test('requestAndDisplayPairingCode returns null and logs error on requestPairingCode failure', async () => {
  const mockClient = {
    auth: {
      requestPairingCode: async () => { throw new Error('network error'); },
    },
  };
  const errors = [];
  const mockLogger = { error: (...args) => errors.push(args) };
  const mockPrompt = async () => '5511999999999';

  const result = await requestAndDisplayPairingCode(mockClient, mockLogger, {
    promptFn: mockPrompt,
  });

  assert.equal(result, null);
  assert.equal(errors.length, 1);
  assert.ok(errors[0][1].error.includes('network error'));
});