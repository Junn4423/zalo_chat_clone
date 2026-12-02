import assert from 'node:assert/strict';
import test from 'node:test';
import {handleDeviceSyncEvents} from '../sockets/handlers/deviceSync.socket.js';

class FakeSocket {
  constructor(id, userId) {
    this.id = id;
    this.userId = userId;
    this.data = {};
    this.handlers = new Map();
    this.received = [];
  }

  on(event, handler) { this.handlers.set(event, handler); return this; }

  emit(event, payload, acknowledgement) {
    this.received.push({event, payload});
    const handler = this.handlers.get(event);
    if (handler) {
      if (typeof acknowledgement === 'function') handler(payload, response => acknowledgement(null, [response]));
      else handler(payload);
    }
    return this;
  }

  async clientEmit(event, ...args) {
    const handler = this.handlers.get(event);
    assert.ok(handler, `missing socket event handler: ${event}`);
    return await handler(...args);
  }
}

function makeIo(sockets) {
  const byId = new Map(sockets.map(socket => [socket.id, socket]));
  return {
    sockets: {sockets: byId},
    in(userId) {
      return {fetchSockets: async () => sockets.filter(socket => socket.userId === String(userId))};
    },
    to(socketId) {
      const target = {
        timeout: () => target,
        emit: (event, payload, acknowledgement) => byId.get(socketId)?.emit(event, payload, acknowledgement),
      };
      return target;
    },
  };
}

test('device sync relays same-account messages and media and rejects cross-account targets', async () => {
  const desktop = new FakeSocket('desktop-socket', 'account-a');
  const mobile = new FakeSocket('mobile-socket', 'account-a');
  const outsider = new FakeSocket('outsider-socket', 'account-b');
  const io = makeIo([desktop, mobile, outsider]);
  [desktop, mobile, outsider].forEach(socket => handleDeviceSyncEvents(socket, io));

  let incoming;
  let starts = 0;
  mobile.on('deviceSync:incoming', request => { incoming = request; });
  desktop.on('deviceSync:started', () => { starts += 1; });
  mobile.on('deviceSync:started', () => { starts += 1; });
  let desktopReceived;
  desktop.on('deviceSync:messageBatch', (payload, acknowledge) => {
    desktopReceived = payload;
    acknowledge({success: true});
  });
  let mobileReceived;
  mobile.on('deviceSync:mediaChunk', (payload, acknowledge) => {
    mobileReceived = payload;
    acknowledge({success: true, complete: true});
  });

  await desktop.clientEmit('deviceSync:register', {deviceId: 'desktop-1', label: 'Desktop'});
  await mobile.clientEmit('deviceSync:register', {deviceId: 'mobile-1', label: 'Mobile'});
  await outsider.clientEmit('deviceSync:register', {deviceId: 'other-1', label: 'Other'});

  let listed;
  await desktop.clientEmit('deviceSync:list', value => { listed = value; });
  assert.deepEqual(listed.devices.map(device => device.socketId), ['mobile-socket']);

  let requestResult;
  await desktop.clientEmit('deviceSync:request', {targetSocketId: mobile.id}, value => { requestResult = value; });
  assert.equal(requestResult.success, true);
  assert.ok(incoming?.sessionId);

  let accepted;
  await mobile.clientEmit('deviceSync:respond', {sessionId: incoming.sessionId, accept: true}, value => { accepted = value; });
  assert.equal(accepted.success, true);
  assert.equal(starts, 2);

  const messageBatch = {sessionId: incoming.sessionId, messages: [{roomId: 'room', message: {_id: 'm1', content: 'local-only'}}]};
  let messageAck;
  await mobile.clientEmit('deviceSync:messageBatch', messageBatch, value => { messageAck = value; });
  assert.deepEqual(messageAck, {success: true});
  assert.deepEqual(desktopReceived, messageBatch);

  const mediaChunk = {sessionId: incoming.sessionId, transferId: 'file-1', fileUrl: 'mobilechat-file://file-1', originalFileUrl: '/private/file', fileName: 'private.txt', fileType: 'text/plain', fileSize: 3, index: 0, chunk: 'YWJj', isLast: true};
  let mediaAck;
  await desktop.clientEmit('deviceSync:mediaChunk', mediaChunk, value => { mediaAck = value; });
  assert.deepEqual(mediaAck, {success: true, complete: true});
  assert.deepEqual(mobileReceived, mediaChunk);

  let unauthorized;
  await desktop.clientEmit('deviceSync:request', {targetSocketId: outsider.id}, value => { unauthorized = value; });
  assert.equal(unauthorized.success, false);
  assert.match(unauthorized.error, /không còn trực tuyến/i);

  await desktop.clientEmit('deviceSync:end', {sessionId: incoming.sessionId, reason: 'test-complete'});
});
