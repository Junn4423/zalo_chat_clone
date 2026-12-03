import test from 'node:test';
import assert from 'node:assert/strict';
import User from '../models/User.js';
import {migrateLegacyChatEntitlementField} from '../services/userFieldMigration.service.js';

test('Mongo user schema stores CouchDB service permission in lv779', () => {
  assert.ok(User.schema.path('lv779'));
  assert.equal(User.schema.path('chatApiDomain'), undefined);
});

test('migrates legacy Mongo entitlement values into lv779 and unsets chatApiDomain', async () => {
  const users = [
    {_id: 'old-only', chatApiDomain: 'https://chat.example.com/mobilechat-api'},
    {_id: 'new-wins', lv779: 'https://new.example.com/mobilechat-api', chatApiDomain: 'https://old.example.com/mobilechat-api'},
  ];
  const writes = [];
  const collection = {
    find(filter, options) {
      assert.deepEqual(filter, {chatApiDomain: {$exists: true}});
      assert.equal(options.batchSize, 500);
      return {[Symbol.asyncIterator]: async function* () { yield* users; }};
    },
    async bulkWrite(operations, options) {
      assert.deepEqual(options, {ordered: false});
      writes.push(...operations);
    },
  };

  assert.equal(await migrateLegacyChatEntitlementField({collection}), 2);
  assert.deepEqual(writes.map(operation => operation.updateOne.update), [
    {
      $unset: {chatApiDomain: ''},
      $set: {lv779: 'https://chat.example.com/mobilechat-api'},
    },
    {$unset: {chatApiDomain: ''}},
  ]);
});
