import dotenv from 'dotenv';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Call from '../models/Call.js';
import Room from '../models/Room.js';
import {getPendingCallInvites} from '../sockets/handlers/callWebRTC.socket.js';

dotenv.config({path: '/var/www/erp.sof.vn.v1/chat-erp-backend/.env', quiet: true});
dotenv.config({path: '/home/chungcto/.local/share/mobilechat-test/couchdb.env', override: true, quiet: true});
const mongoUri = process.env.MONGODB_URI;
assert.ok(mongoUri, 'MONGODB_URI is required');
const isolatedMongoUri = new URL(mongoUri);
isolatedMongoUri.pathname = '/mobilechat_test';
const databaseName = isolatedMongoUri.pathname.replace(/^\//, '');
assert.equal(databaseName, 'mobilechat_test', 'This smoke may only write to the isolated QA database');
process.env.MONGODB_URI = isolatedMongoUri.toString();

let callId;
try {
  await mongoose.connect(process.env.MONGODB_URI);
  const rooms = await Room.find({deletedAt: null, participants: {$exists: true}})
    .select('_id type participants')
    .limit(100)
    .lean();
  const room = rooms.find(item => item.participants?.length >= 2);
  assert.ok(room, 'QA needs a room with two or more members');

  const [caller, recipient] = room.participants.map(String);
  const clientCallId = `qa-persist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const inviteExpiresAt = new Date(Date.now() + 20_000);
  const call = await Call.create({
    roomId: room._id,
    caller,
    callee: recipient,
    status: 'pending',
    callType: 'video',
    clientCallId,
    isGroupCall: room.type === 'group',
    invitedUsers: [recipient],
    activeMemberIds: [caller],
    inviteExpiresAt,
    participants: room.type === 'group' ? room.participants : [],
    startedAt: new Date(),
  });
  callId = call._id;

  const invites = await getPendingCallInvites(recipient);
  const invite = invites.find(item => item.signal.callId === clientCallId);
  assert.ok(invite, 'the REST poller should find the DB-backed pending invitation');
  assert.equal(invite.roomId, String(room._id));
  assert.equal(invite.from, caller);
  assert.equal(invite.signal.kind, 'invite');
  assert.equal(invite.signal.video, true);
  console.log('DB-backed pending-call poll passed; synthetic record will be removed.');
} finally {
  if (callId) await Call.deleteOne({_id: callId});
  await mongoose.disconnect();
}
