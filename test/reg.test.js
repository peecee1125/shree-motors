import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReg, isValidReg, formatReg } from '../src/reg.js';

test('normalizeReg strips spaces, dashes and case', () => {
  assert.equal(normalizeReg(' mh-12 ab.1234 '), 'MH12AB1234');
  assert.equal(normalizeReg(null), '');
  assert.equal(normalizeReg('एमएच12'), '12');
});

test('isValidReg needs 5-12 letters and digits with at least one of each', () => {
  for (const ok of ['MH12AB1234', 'DL3CAB9876', '22BH1234AA', 'KA01A1']) assert.ok(isValidReg(ok), ok);
  for (const bad of ['', '1234', 'MH12', 'ABCDEFG', '1234567', 'MH12AB1234567', 'mh12ab1234']) {
    assert.ok(!isValidReg(bad), bad);
  }
});

test('formatReg spaces out standard and BH-series numbers, leaves others alone', () => {
  assert.equal(formatReg('MH12AB1234'), 'MH 12 AB 1234');
  assert.equal(formatReg('DL3CAB9876'), 'DL 3 CAB 9876');
  assert.equal(formatReg('KA011234'), 'KA 01 1234');
  assert.equal(formatReg('22BH1234AA'), '22 BH 1234 AA');
  assert.equal(formatReg('X1Y2Z3'), 'X1Y2Z3');
});
