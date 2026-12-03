import test from 'node:test';
import assert from 'node:assert/strict';
import {couchServiceDomainForMongoField} from '../services/couchAuth.service.js';

test('maps CouchDB field 779 into the MongoDB lv779 entitlement value', () => {
  assert.equal(
    couchServiceDomainForMongoField([{'779': 'https://chat.example.com/mobilechat-api/'}]),
    'https://chat.example.com/mobilechat-api',
  );
});

test('withholds entitlement when duplicate CouchDB documents disagree on field 779', () => {
  assert.equal(couchServiceDomainForMongoField([
    {'779': 'https://chat.example.com/mobilechat-api'},
    {'779': 'https://other.example.com/mobilechat-api'},
  ]), null);
});
