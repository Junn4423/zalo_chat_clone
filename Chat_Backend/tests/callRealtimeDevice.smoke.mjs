import dotenv from 'dotenv';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Call from '../models/Call.js';
import Message from '../models/Message.js';
import Room from '../models/Room.js';

dotenv.config({path: '/var/www/erp.sof.vn.v1/chat-erp-backend/.env', quiet: true});
dotenv.config({path: '/home/chungcto/.local/share/mobilechat-test/couchdb.env', override: true, quiet: true});
assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required');
const mongoUri = new URL(process.env.MONGODB_URI);
mongoUri.pathname = '/mobilechat_test';
assert.equal(mongoUri.pathname, '/mobilechat_test', 'This smoke may only write to the isolated QA database');

const callerId = String(process.env.CALL_TEST_CALLER || '');
const recipientId = String(process.env.CALL_TEST_RECIPIENT || '');
const holdMs = Number(process.env.CALL_TEST_HOLD_MS || 14_000);
assert.ok(callerId && recipientId && callerId !== recipientId, 'Distinct QA caller and recipient IDs are required');
assert.ok(Number.isInteger(holdMs) && holdMs >= 4_000 && holdMs <= 30_000, 'CALL_TEST_HOLD_MS must be from 4000 to 30000');

const apiBase = 'http://127.0.0.1:5070';
const engineUrl = new URL('/socket.io/', apiBase);
const socketUrl = (sid = '') => {
  const url = new URL(engineUrl);
  url.searchParams.set('EIO', '4');
  url.searchParams.set('transport', 'polling');
  if (sid) url.searchParams.set('sid', sid);
  url.searchParams.set('t', String(Date.now()));
  return url;
};

class PollingSocket {
  constructor(userId) {
    this.userId = userId;
    this.sid = '';
    this.nextAckId = 1;
  }
  async send(packet) {
    const response = await fetch(socketUrl(this.sid), {
      method: 'POST',
      headers: {'Content-Type': 'text/plain;charset=UTF-8'},
      body: packet,
      signal: AbortSignal.timeout(8_000),
    });
    assert.equal(response.status, 200, 'Socket.IO polling POST should succeed');
    assert.equal((await response.text()).trim(), 'ok');
  }
  async read() {
    const response = await fetch(socketUrl(this.sid), {signal: AbortSignal.timeout(5_000)});
    assert.equal(response.status, 200, 'Socket.IO polling GET should succeed');
    return (await response.text()).split('\x1e').filter(Boolean);
  }
  async connect() {
    const response = await fetch(socketUrl(), {signal: AbortSignal.timeout(8_000)});
    assert.equal(response.status, 200, 'Engine.IO open request should succeed');
    const packet = await response.text();
    assert.ok(packet.startsWith('0'), 'Engine.IO should return its open packet');
    this.sid = JSON.parse(packet.slice(1)).sid;
    assert.ok(this.sid, 'Engine.IO should return a session id');
    const token = jwt.sign({id: this.userId}, process.env.JWT_SECRET || 'keyOfsof.vn', {expiresIn: '5m'});
    await this.send(`40${JSON.stringify({token})}`);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      for (const incoming of await this.read()) {
        if (incoming.startsWith('40')) return;
        if (incoming === '2') await this.send('3');
        if (incoming.startsWith('44')) throw new Error(`Socket.IO rejected the QA session: ${incoming.slice(0, 80)}`);
      }
    }
    throw new Error('Socket.IO did not acknowledge the authenticated QA session');
  }
  async emitWithAck(event, payload) {
    const ackId = String(this.nextAckId++);
    await this.send(`42${ackId}${JSON.stringify([event, payload])}`);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      for (const incoming of await this.read()) {
        if (incoming === '2') {
          await this.send('3');
          continue;
        }
        if (!incoming.startsWith(`43${ackId}`)) continue;
        const result = JSON.parse(incoming.slice(`43${ackId}`.length))[0];
        assert.ok(result?.success, result?.error || `${event} was rejected`);
        return result;
      }
    }
    throw new Error(`Socket.IO did not acknowledge ${event}`);
  }
  async close() {
    if (this.sid) {
      try { await this.send('41'); } catch { }
      this.sid = '';
    }
  }
}

let callerSocket;
let roomId = '';
let callRecordId = '';
let clientCallId = '';
try {
  await mongoose.connect(mongoUri.toString());
  const room = await Room.findOne({
    type: 'one-to-one',
    participants: {$all: [callerId, recipientId]},
    deletedAt: null,
  }).select('_id type participants').lean();
  assert.ok(room, 'QA caller and background tablet recipient need a direct-chat room');
  roomId = String(room._id);

  callerSocket = new PollingSocket(callerId);
  await callerSocket.connect();

  // Clear leftovers from an interrupted run and release backend in-memory call state.
  const staleCalls = await Call.find({
    roomId,
    caller: callerId,
    clientCallId: /^qa-live-call-/,
    startedAt: {$gt: new Date(Date.now() - 10 * 60_000)},
  }).lean();
  for (const stale of staleCalls) {
    if (['pending', 'answered'].includes(stale.status)) {
      try {
        await callerSocket.emitWithAck('webrtc-signal', {
          roomId,
          signal: {kind: 'end', callId: stale.clientCallId, reason: 'qa-cleanup'},
        });
      } catch { }
    }
    await Message.deleteMany({roomId, type: 'call', 'call.callId': stale._id});
    await Call.deleteOne({_id: stale._id});
  }

  clientCallId = `qa-live-call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const invite = await callerSocket.emitWithAck('webrtc-signal', {
    roomId,
    signal: {kind: 'invite', callId: clientCallId, video: false, group: false},
  });
  const call = await Call.findOne({roomId, caller: callerId, clientCallId}).lean();
  assert.ok(call, 'Real invite should persist a Call record');
  callRecordId = String(call._id);
  assert.ok(call.invitedUsers.map(String).includes(recipientId), 'Real invite should persist the tablet as an invitee');
  assert.ok(call.inviteExpiresAt > new Date(), 'Persisted invite should still be within its delivery window');
  console.log(`Socket.IO invite accepted; peerOnline=${invite.peerOnline}; waiting ${holdMs}ms for Android background delivery.`);

  const initialPendingResponse = await fetch(`${apiBase}/api/calls/pending`, {
    headers: {Authorization: `Bearer ${jwt.sign({id: recipientId}, process.env.JWT_SECRET || 'keyOfsof.vn', {expiresIn: '5m'})}`},
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(initialPendingResponse.status, 200, 'Pending-call polling route should succeed');
  const initialPending = await initialPendingResponse.json();
  assert.ok(initialPending.invites?.some(item => item.signal?.callId === clientCallId), 'Pending-call route should immediately expose this live Socket.IO invitation');
  await new Promise(resolve => setTimeout(resolve, holdMs));

  const afterWait = await Call.findById(call._id).select('status invitedUsers activeMemberIds').lean();
  console.log(`After background window: status=${afterWait?.status || 'removed'}, invited=${(afterWait?.invitedUsers || []).map(String).join(',') || 'none'}, activeMembers=${(afterWait?.activeMemberIds || []).map(String).join(',') || 'none'}.`);
  console.log('DB persistence and pending-call REST polling passed.');

  await callerSocket.emitWithAck('webrtc-signal', {
    roomId,
    signal: {kind: 'end', callId: clientCallId, reason: 'qa-cleanup'},
  });
  await Message.deleteMany({roomId, type: 'call', 'call.callId': call._id});
  await Call.deleteOne({_id: call._id});
  callRecordId = '';
  console.log('Temporary call and generated call-history message removed.');
} finally {
  const testCall = callRecordId
    ? await Call.findById(callRecordId).lean()
    : clientCallId ? await Call.findOne({roomId, caller: callerId, clientCallId}).lean() : null;
  if (testCall) {
    if (['pending', 'answered'].includes(testCall.status) && callerSocket?.sid) {
      try {
        await callerSocket.emitWithAck('webrtc-signal', {
          roomId,
          signal: {kind: 'end', callId: testCall.clientCallId, reason: 'qa-cleanup'},
        });
      } catch { }
    }
    await Message.deleteMany({roomId, type: 'call', 'call.callId': testCall._id});
    await Call.deleteOne({_id: testCall._id});
  }
  await callerSocket?.close();
  await mongoose.disconnect();
}
