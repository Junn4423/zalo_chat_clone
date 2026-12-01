import dotenv from 'dotenv';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Message from '../models/Message.js';
import Room from '../models/Room.js';

dotenv.config({path: '/var/www/erp.sof.vn.v1/chat-erp-backend/.env', quiet: true});
dotenv.config({path: '/home/chungcto/.local/share/mobilechat-test/couchdb.env', override: true, quiet: true});
assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required');
const mongoUri = new URL(process.env.MONGODB_URI);
mongoUri.pathname = '/mobilechat_test';
assert.equal(mongoUri.pathname, '/mobilechat_test', 'This smoke may only write to the isolated QA database');
const senderId = String(process.env.CHAT_TEST_SENDER || '');
const recipientId = String(process.env.CHAT_TEST_RECIPIENT || '');
const holdMs = Number(process.env.CHAT_TEST_HOLD_MS || 12_000);
assert.ok(senderId && recipientId && senderId !== recipientId, 'Distinct QA sender and recipient IDs are required');
assert.ok(Number.isInteger(holdMs) && holdMs >= 1_000 && holdMs <= 30_000, 'CHAT_TEST_HOLD_MS must be from 1000 to 30000');

const base = 'http://127.0.0.1:5070';
const socketUrl = new URL('/socket.io/', base);
const socketToken = jwt.sign({id: senderId}, process.env.JWT_SECRET || 'keyOfsof.vn', {expiresIn: '5m'});
const uniqueId = `qa-sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
let engineId = '';
let messageId = '';
let roomId = '';

const socketRequestUrl = () => {
  const url = new URL(socketUrl);
  url.searchParams.set('EIO', '4');
  url.searchParams.set('transport', 'polling');
  if (engineId) url.searchParams.set('sid', engineId);
  url.searchParams.set('t', String(Date.now()));
  return url;
};
const sendSocketPacket = async packet => {
  const response = await fetch(socketRequestUrl(), {
    method: 'POST',
    headers: {'Content-Type': 'text/plain;charset=UTF-8'},
    body: packet,
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(response.status, 200, 'Socket.IO polling POST should succeed');
  assert.equal((await response.text()).trim(), 'ok');
};
const readSocketPackets = async () => {
  try {
    const response = await fetch(socketRequestUrl(), {signal: AbortSignal.timeout(5_000)});
    assert.equal(response.status, 200, 'Socket.IO polling GET should succeed');
    return (await response.text()).split('\x1e').filter(Boolean);
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return [];
    throw error;
  }
};
const waitForSocketConnect = async () => {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    for (const packet of await readSocketPackets()) {
      if (packet.startsWith('40')) return;
      if (packet === '2') await sendSocketPacket('3');
      if (packet.startsWith('44')) throw new Error(`Socket.IO rejected the QA session: ${packet.slice(0, 80)}`);
    }
  }
  throw new Error('Socket.IO did not acknowledge the authenticated QA session');
};
const waitForMessageAck = async packetId => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    for (const packet of await readSocketPackets()) {
      if (packet === '2') {
        await sendSocketPacket('3');
        continue;
      }
      if (!packet.startsWith(`43${packetId}`)) continue;
      const ack = JSON.parse(packet.slice(`43${packetId}`.length))[0];
      if (!ack?.success) throw new Error(ack?.error || 'Socket message was rejected');
      return ack;
    }
  }
  throw new Error('Socket.IO did not acknowledge the test message');
};

try {
  await mongoose.connect(mongoUri.toString());
  const room = await Room.findOne({
    type: 'one-to-one',
    participants: {$all: [senderId, recipientId]},
    deletedAt: null,
  }).select('_id').lean();
  assert.ok(room, 'QA sender and tablet recipient need a direct-chat room');
  roomId = String(room._id);

  const openResponse = await fetch(socketRequestUrl(), {signal: AbortSignal.timeout(8_000)});
  assert.equal(openResponse.status, 200, 'Engine.IO open request should succeed');
  const openPacket = await openResponse.text();
  assert.ok(openPacket.startsWith('0'), 'Engine.IO should return its open packet');
  engineId = JSON.parse(openPacket.slice(1)).sid;
  assert.ok(engineId, 'Engine.IO should return a session id');
  await sendSocketPacket(`40${JSON.stringify({token: socketToken})}`);
  await waitForSocketConnect();

  const content = `Realtime QA ${uniqueId}`;
  const payload = {
    roomId,
    message: content,
    type: 'text',
    clientMessageId: uniqueId,
  };
  const packetId = '1';
  await sendSocketPacket(`42${packetId}${JSON.stringify(['sendMessageTo', payload])}`);
  const ack = await waitForMessageAck(packetId);
  assert.ok(ack.messageId, 'Socket send should return the persisted message ID');
  messageId = String(ack.messageId);
  assert.ok(await Message.exists({_id: messageId, roomId, clientMessageId: uniqueId}));
  console.log('Socket message persisted and broadcast; waiting for tablet conversation-list sync.');
  await new Promise(resolve => setTimeout(resolve, holdMs));

  const recall = await fetch(`${base}/api/chat/message/${encodeURIComponent(messageId)}`, {
    method: 'DELETE',
    headers: {Authorization: `Bearer ${socketToken}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({scope: 'everyone'}),
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(recall.status, 200, 'The QA test message should be recalled before cleanup');
  await Message.deleteOne({_id: messageId, clientMessageId: uniqueId});
  messageId = '';
  console.log('QA message recalled, hard-deleted, and ready for one tablet refresh.');
} finally {
  await Message.deleteOne({userId: senderId, clientMessageId: uniqueId});
  if (engineId) {
    try { await sendSocketPacket('41'); } catch { }
  }
  await mongoose.disconnect();
}
