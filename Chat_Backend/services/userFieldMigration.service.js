import User from '../models/User.js';

const BATCH_SIZE = 500;

/** Move the legacy MongoDB field to lv779 without changing CouchDB's `779` field. */
export async function migrateLegacyChatEntitlementField({collection = User.collection, batchSize = BATCH_SIZE} = {}) {
  const cursor = collection.find(
    {chatApiDomain: {$exists: true}},
    {projection: {_id: 1, lv779: 1, chatApiDomain: 1}, batchSize},
  );
  let operations = [];
  let migrated = 0;

  const flush = async () => {
    if (!operations.length) return;
    await collection.bulkWrite(operations, {ordered: false});
    operations = [];
  };

  for await (const user of cursor) {
    const existingValue = String(user.lv779 || '').trim();
    const legacyValue = String(user.chatApiDomain || '').trim();
    const update = {$unset: {chatApiDomain: ''}};
    if (!existingValue && legacyValue) update.$set = {lv779: legacyValue};
    operations.push({updateOne: {filter: {_id: user._id}, update}});
    migrated += 1;
    if (operations.length >= BATCH_SIZE) await flush();
  }

  await flush();
  return migrated;
}
