import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Message from '../models/Message.js';
import Room from '../models/Room.js';
import User from '../models/User.js';

dotenv.config({path: '/var/www/erp.sof.vn.v1/chat-erp-backend/.env', quiet: true});
dotenv.config({
  path: process.env.MOBILECHAT_QA_ENV_FILE || '/home/chungcto/.local/share/mobilechat-test/couchdb.env',
  override: true,
  quiet: true,
});

assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required');
const mongoUri = new URL(process.env.MONGODB_URI);
mongoUri.pathname = '/mobilechat_test';
assert.equal(mongoUri.pathname, '/mobilechat_test', 'This smoke may only write to the isolated QA database');

const base = process.env.MOBILECHAT_QA_SOCKET_BASE || 'http://127.0.0.1:5070';
const socketUrl = new URL('/socket.io/', base);
const jwtSecret = process.env.JWT_SECRET || 'keyOfsof.vn';
const nonce = randomUUID().replaceAll('-', '');
const senderId = `qa-relay-s-${nonce}`;
const recipientId = `qa-relay-r-${nonce}`;
const clientMessageId = `qa-relay-${nonce}`;
const onlineClientMessageId = `qa-online-${nonce}`;
const content = `Temporary offline relay ${nonce}`;
const onlineContent = `Temporary live delivery ${nonce}`;
const sessions = [];
let roomId = '';
let messageId = '';

class PollingSocket {
  constructor(userId) {
    this.userId = userId;
    this.engineId = '';
    this.nextAckId = 1;
    this.backlog = [];
    this.closed = false;
  }

  requestUrl() {
    const url = new URL(socketUrl);
    url.searchParams.set('EIO', '4');
    url.searchParams.set('transport', 'polling');
    if (this.engineId) url.searchParams.set('sid', this.engineId);
    url.searchParams.set('t', String(Date.now()));
    return url;
  }

  async post(packet) {
    const response = await fetch(this.requestUrl(), {
      method: 'POST',
      headers: {'Content-Type': 'text/plain;charset=UTF-8'},
      body: packet,
      signal: AbortSignal.timeout(8_000),
    });
    assert.equal(response.status, 200, 'Socket.IO polling POST should succeed');
    assert.equal((await response.text()).trim(), 'ok');
  }

  async poll() {
    try {
      const response = await fetch(this.requestUrl(), {signal: AbortSignal.timeout(5_000)});
      assert.equal(response.status, 200, 'Socket.IO polling GET should succeed');
      const packets = (await response.text()).split('\x1e').filter(Boolean);
      const output = [];
      for (const packet of packets) {
        if (packet === '2') await this.post('3');
        else output.push(packet);
      }
      return output;
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return [];
      throw error;
    }
  }

  async takePacket(predicate, description, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const index = this.backlog.findIndex(predicate);
      if (index >= 0) return this.backlog.splice(index, 1)[0];
      this.backlog.push(...await this.poll());
    }
    throw new Error(`Timed out waiting for ${description}`);
  }

  async connect() {
    const response = await fetch(this.requestUrl(), {signal: AbortSignal.timeout(8_000)});
    assert.equal(response.status, 200, 'Engine.IO open request should succeed');
    const openPacket = await response.text();
    assert.ok(openPacket.startsWith('0'), 'Engine.IO should return its open packet');
    this.engineId = JSON.parse(openPacket.slice(1)).sid;
    assert.ok(this.engineId, 'Engine.IO should return a session id');
    await this.post(`40${JSON.stringify({token: jwt.sign({id: this.userId}, jwtSecret, {expiresIn: '5m'})})}`);
    const connected = await this.takePacket(packet => packet.startsWith('40'), 'authenticated Socket.IO connection');
    assert.ok(connected.startsWith('40'));
  }

  async emitWithAck(event, payload) {
    const id = String(this.nextAckId++);
    await this.post(`42${id}${JSON.stringify([event, payload])}`);
    const packet = await this.takePacket(value => value.startsWith(`43${id}[`), `${event} acknowledgement`);
    const result = JSON.parse(packet.slice(2 + id.length))[0];
    assert.ok(result?.success, `${event} should succeed: ${result?.error || 'no detail'}`);
    return result;
  }

  async waitForEvent(event, predicate = () => true) {
    const packet = await this.takePacket(value => {
      if (!value.startsWith('42')) return false;
      const eventPayload = parseEventPacket(value);
      return eventPayload?.[0] === event && predicate(eventPayload[1]);
    }, `${event} event`);
    return parseEventPacket(packet)[1];
  }

  async close() {
    if (this.closed || !this.engineId) return;
    this.closed = true;
    await this.post('41').catch(() => undefined);
    await this.post('1').catch(() => undefined);
  }
}

function parseEventPacket(packet) {
  if (!packet.startsWith('42')) return null;
  let offset = 2;
  while (offset < packet.length && /\d/.test(packet[offset])) offset += 1;
  if (packet[offset] !== '[') return null;
  try { return JSON.parse(packet.slice(offset)); } catch { return null; }
}

const waitUntil = async (condition, description, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${description}`);
};

try {
  await mongoose.connect(mongoUri.toString());
  await User.create([
    {lv001: senderId, maNhanVien: senderId, name: 'Temporary relay sender'},
    {lv001: recipientId, maNhanVien: recipientId, name: 'Temporary relay recipient'},
  ]);
  const room = await Room.create({
    type: 'one-to-one',
    participants: [senderId, recipientId],
    createdBy: senderId,
  });
  roomId = String(room._id);

  const sender = new PollingSocket(senderId);
  sessions.push(sender);
  await sender.connect();
  await sender.emitWithAck('joinRoom', {roomId});

  const sent = await sender.emitWithAck('sendMessageTo', {
    roomId,
    message: content,
    type: 'text',
    clientMessageId,
  });
  messageId = String(sent.messageId);
  assert.ok(mongoose.Types.ObjectId.isValid(messageId), 'The queued message should have a server ID');

  const queued = await Message.findOne({_id: messageId}).select('+relayExpiresAt').lean();
  assert.ok(queued, 'An offline recipient should cause a temporary queue record');
  assert.deepEqual(queued.pendingDeliveryTo, [recipientId], 'Only the offline recipient should be in the queue');
  assert.equal(queued.relayExpiresAt, null, 'Queued delivery remains until the recipient acknowledges it');
  assert.equal(await Message.exists({
    _id: messageId,
    $or: [{pendingDeliveryTo: {$exists: false}}, {pendingDeliveryTo: {$size: 0}}],
  }), null, 'The pending message must be excluded from long-term chat history');

  const recipient = new PollingSocket(recipientId);
  sessions.push(recipient);
  await recipient.connect();
  await recipient.emitWithAck('joinRoom', {roomId});
  await recipient.emitWithAck('requestPendingMessages', {});
  const delivery = await recipient.waitForEvent('receiveMessage', payload => String(payload?._id) === messageId);
  assert.equal(delivery.content, content, 'The recipient should get the queued message after reconnecting');
  assert.equal(delivery.offlineQueued, true);
  assert.equal(delivery.serverBacked, false);
  const acknowledged = await recipient.emitWithAck('acknowledgeMessageDelivery', {roomId, messageId});
  assert.equal(acknowledged.removedFromServer, true, 'The final delivery ACK should remove the server relay');
  await waitUntil(() => Message.exists({_id: messageId}).then(value => !value), 'server queue cleanup');

  const onlineSent = await sender.emitWithAck('sendMessageTo', {
    roomId,
    message: onlineContent,
    type: 'text',
    clientMessageId: onlineClientMessageId,
  });
  const liveDelivery = await recipient.waitForEvent('receiveMessage', payload =>
    String(payload?.clientMessageId) === onlineClientMessageId);
  assert.equal(liveDelivery.content, onlineContent, 'An online recipient should get the live message immediately');
  assert.equal(liveDelivery.relayPending, false, 'An online-only message should not be a relay');
  assert.equal(await Message.exists({_id: onlineSent.messageId}), null, 'An online-only message must not be stored in the server database');

  console.log('PASS: offline content was queued, excluded from history, delivered on reconnect and deleted after ACK; online content was broadcast without a database record.');
} finally {
  await Promise.all(sessions.map(session => session.close()));
  if (roomId) await Message.deleteMany({roomId}).catch(() => undefined);
  if (roomId) await Room.deleteOne({_id: roomId}).catch(() => undefined);
  await User.deleteMany({lv001: {$in: [senderId, recipientId]}}).catch(() => undefined);
  try {
    if (mongoose.connection.readyState === 1) {
      assert.equal(await Message.countDocuments({clientMessageId: {$in: [clientMessageId, onlineClientMessageId]}}), 0, 'QA messages must be cleaned up');
      if (roomId) assert.equal(await Room.countDocuments({_id: roomId}), 0, 'QA room must be cleaned up');
      assert.equal(await User.countDocuments({lv001: {$in: [senderId, recipientId]}}), 0, 'QA users must be cleaned up');
    }
  } finally {
    await mongoose.disconnect().catch(() => undefined);
  }
}
