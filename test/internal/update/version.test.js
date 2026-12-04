import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareVersions,
  isNewerVersion,
  parseVersion,
  satisfiesNodeEngine,
} from '../../../src/internal/update/version.js';

test('parseVersion entende versões com e sem prefixo v', () => {
  assert.deepEqual(parseVersion('1.2.3'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: null,
  });
  assert.equal(parseVersion('v2.0.10').major, 2);
  assert.equal(parseVersion('1.2.3-beta.1').prerelease, 'beta.1');
  assert.equal(parseVersion('1.2'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(null), null);
});

test('compareVersions ordena e entende prerelease', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1);
  assert.equal(compareVersions('1.0.0', '1.1.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0-rc.2'), -1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-beta'), -1);
  assert.throws(() => compareVersions('x', '1.0.0'), TypeError);
});

test('isNewerVersion nunca lança com entrada inválida', () => {
  assert.equal(isNewerVersion('1.0.1', '1.0.0'), true);
  assert.equal(isNewerVersion('1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('beta-abc', '1.0.0'), false);
});

test('satisfiesNodeEngine cobre os operadores usados pelo projeto', () => {
  assert.equal(satisfiesNodeEngine('>=22.13.0', '22.13.0'), true);
  assert.equal(satisfiesNodeEngine('>=22.13.0', '22.12.9'), false);
  assert.equal(satisfiesNodeEngine('^22', '22.5.1'), true);
  assert.equal(satisfiesNodeEngine('^22', '23.0.0'), false);
  assert.equal(satisfiesNodeEngine('~22.13', '22.13.4'), true);
  assert.equal(satisfiesNodeEngine('~22.13', '22.14.0'), false);
  assert.equal(satisfiesNodeEngine('>=22 <23', '22.8.0'), true);
  assert.equal(satisfiesNodeEngine('', '20.0.0'), true);
  assert.equal(satisfiesNodeEngine('>=22', 'not-a-version'), false);
});
