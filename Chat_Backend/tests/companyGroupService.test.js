import test from 'node:test';
import assert from 'node:assert/strict';
import {companyGroupParticipants, normalizeCompanyDatabase} from '../services/companyGroup.service.js';

test('normalizes the lv670 company database value', () => {
  assert.equal(normalizeCompanyDatabase('  khachsan_pro_v900001_0  '), 'khachsan_pro_v900001_0');
  assert.equal(normalizeCompanyDatabase(null), '');
});

test('builds a unique, sorted company group membership list including the current user', () => {
  assert.deepEqual(
    companyGroupParticipants(['user-b', 'user-a', 'user-b', '  '], 'user-c'),
    ['user-a', 'user-b', 'user-c'],
  );
});
