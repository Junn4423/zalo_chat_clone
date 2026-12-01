import dotenv from 'dotenv';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Call from '../models/Call.js';
import Room from '../models/Room.js';

dotenv.config({path: '/var/www/erp.sof.vn.v1/chat-erp-backend/.env', quiet: true});
dotenv.config({path: '/home/chungcto/.local/share/mobilechat-test/couchdb.env', override: true, quiet: true});
assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required');
const mongoUri = new URL(process.env.MONGODB_URI);
mongoUri.pathname = '/mobilechat_test';
assert.equal(mongoUri.pathname, '/mobilechat_test', 'This smoke may only write to the isolated QA database');
const callerId = String(process.env.CALL_TEST_CALLER || '');
const recipientId = String(process.env.CALL_TEST_RECIPIENT || '');
const holdMs = Number(process.env.CALL_TEST_HOLD_MS || 10_000);
assert.ok(callerId && recipientId && callerId !== recipientId, 'Distinct QA caller and recipient IDs are required');
assert.ok(Number.isInteger(holdMs) && holdMs >= 1_000 && holdMs <= 30_000, 'CALL_TEST_HOLD_MS must be from 1000 to 30000');

let callId;
try {
  await mongoose.connect(mongoUri.toString());
  const room = await Room.findOne({
    participants: {$all: [callerId, recipientId]},
    deletedAt: null,
  }).select('_id type participants').lean();
  assert.ok(room, 'QA caller and tablet recipient need a shared chat room');

  const clientCallId = `qa-device-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const call = await Call.create({
    roomId: room._id,
    caller: callerId,
    callee: recipientId,
    status: 'pending',
    callType: 'audio',
    clientCallId,
    isGroupCall: room.type === 'group',
    invitedUsers: [recipientId],
    activeMemberIds: [callerId],
    inviteExpiresAt: new Date(Date.now() + Math.max(25_000, holdMs + 8_000)),
    participants: room.type === 'group' ? room.participants : [],
    startedAt: new Date(),
  });
  callId = call._id;
  console.log('Synthetic incoming call staged for background-device delivery.');
  await new Promise(resolve => setTimeout(resolve, holdMs));
} finally {
  if (callId) await Call.deleteOne({_id: callId});
  await mongoose.disconnect();
  console.log('Synthetic call record removed.');
}
