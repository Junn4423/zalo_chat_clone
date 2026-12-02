import {randomUUID} from 'node:crypto';

const sessions = new Map();
const SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_MESSAGE_BATCH = 100;
const MAX_MESSAGE_BATCH_BYTES = 4 * 1024 * 1024;
const MAX_CHUNK_BASE64_LENGTH = 360_000;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;

function pruneSessions() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(id);
  }
}

function sessionFor(socket, sessionId) {
  pruneSessions();
  const session = sessions.get(String(sessionId || ''));
  if (!session || session.status !== 'active' || session.userId !== String(socket.userId || '')
    || !session.socketIds.includes(socket.id)) return null;
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  const peerSocketId = session.socketIds.find(id => id !== socket.id);
  return peerSocketId ? {session, peerSocketId} : null;
}

function deviceDescriptor(socket) {
  const value = socket.data?.deviceSync || {};
  return {
    socketId: socket.id,
    deviceId: String(value.deviceId || ''),
    label: String(value.label || 'Thiết bị khác').slice(0, 80),
    platform: String(value.platform || 'unknown').slice(0, 20),
    connectedAt: Number(value.connectedAt || Date.now()),
  };
}

async function relay(io, socket, event, payload, callback) {
  const access = sessionFor(socket, payload?.sessionId);
  if (!access) {
    if (typeof callback === 'function') callback({success: false, error: 'Phiên đồng bộ không hợp lệ hoặc đã hết hạn.'});
    return;
  }

  if (event === 'deviceSync:messageBatch') {
    const messages = payload?.messages;
    if (!Array.isArray(messages) || messages.length > MAX_MESSAGE_BATCH
      || Buffer.byteLength(JSON.stringify(messages), 'utf8') > MAX_MESSAGE_BATCH_BYTES) {
      if (typeof callback === 'function') callback({success: false, error: 'Lô tin nhắn quá lớn hoặc không hợp lệ.'});
      return;
    }
  } else if (event === 'deviceSync:snapshot') {
    if (!payload?.snapshot || typeof payload.snapshot !== 'object'
      || Buffer.byteLength(JSON.stringify(payload.snapshot), 'utf8') > MAX_MESSAGE_BATCH_BYTES) {
      if (typeof callback === 'function') callback({success: false, error: 'Danh sách hội thoại quá lớn hoặc không hợp lệ.'});
      return;
    }
  } else {
    const chunk = payload?.chunk;
    const fileSize = Number(payload?.fileSize);
    const index = Number(payload?.index);
    if (typeof chunk !== 'string' || chunk.length > MAX_CHUNK_BASE64_LENGTH
      || !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk)
      || !Number.isSafeInteger(fileSize) || fileSize < 0 || fileSize > MAX_FILE_BYTES
      || !Number.isInteger(index) || index < 0 || index >= Math.max(1, Math.ceil(fileSize / CHUNK_BYTES))) {
      if (typeof callback === 'function') callback({success: false, error: 'Phần file đồng bộ không hợp lệ.'});
      return;
    }
    const decoded = Buffer.from(chunk, 'base64');
    const expectedBytes = Math.min(CHUNK_BYTES, Math.max(0, fileSize - index * CHUNK_BYTES));
    const isLast = index === Math.max(1, Math.ceil(fileSize / CHUNK_BYTES)) - 1;
    if (decoded.length !== expectedBytes || decoded.toString('base64') !== chunk || Boolean(payload.isLast) !== isLast) {
      if (typeof callback === 'function') callback({success: false, error: 'Kích thước phần file không khớp.'});
      return;
    }
  }

  io.to(access.peerSocketId).timeout(30_000).emit(event, payload, (error, responses) => {
    const response = responses?.[0];
    if (typeof callback === 'function') {
      callback(error ? {success: false, error: 'Thiết bị nhận chưa phản hồi.'} : (response || {success: true}));
    }
  });
}

export function handleDeviceSyncEvents(socket, io) {
  const userId = String(socket.userId || '');

  socket.on('deviceSync:register', (data = {}, callback) => {
    const deviceId = String(data.deviceId || '').slice(0, 120);
    if (!deviceId) {
      if (typeof callback === 'function') callback({success: false, error: 'Thiếu mã thiết bị.'});
      return;
    }
    socket.data.deviceSync = {
      deviceId,
      label: String(data.label || 'Thiết bị').slice(0, 80),
      platform: String(data.platform || 'unknown').slice(0, 20),
      connectedAt: Date.now(),
    };
    if (typeof callback === 'function') callback({success: true});
  });

  socket.on('deviceSync:list', async (...args) => {
    const callback = args.find(value => typeof value === 'function');
    try {
      const peers = await io.in(userId).fetchSockets();
      const ownDeviceId = String(socket.data?.deviceSync?.deviceId || '');
      const devices = peers
        .filter(peer => peer.id !== socket.id && peer.data?.deviceSync?.deviceId && peer.data.deviceSync.deviceId !== ownDeviceId)
        .map(deviceDescriptor);
      if (typeof callback === 'function') callback({success: true, devices});
    } catch {
      if (typeof callback === 'function') callback({success: false, error: 'Không lấy được danh sách thiết bị.'});
    }
  });

  socket.on('deviceSync:request', async (data = {}, callback) => {
    try {
      pruneSessions();
      const targetSocketId = String(data.targetSocketId || '');
      const peers = await io.in(userId).fetchSockets();
      const target = peers.find(peer => peer.id === targetSocketId && peer.data?.deviceSync?.deviceId
        && peer.data.deviceSync.deviceId !== String(socket.data?.deviceSync?.deviceId || ''));
      if (!target) throw new Error('Thiết bị đó không còn trực tuyến.');
      const id = randomUUID();
      const session = {
        id,
        userId,
        socketIds: [socket.id, target.id],
        status: 'pending',
        finishedSocketIds: [],
        expiresAt: Date.now() + SESSION_TTL_MS,
      };
      sessions.set(id, session);
      target.emit('deviceSync:incoming', {
        sessionId: id,
        from: deviceDescriptor(socket),
        expiresAt: session.expiresAt,
      });
      if (typeof callback === 'function') callback({success: true, sessionId: id});
    } catch (error) {
      if (typeof callback === 'function') callback({success: false, error: error.message || 'Không gửi được yêu cầu đồng bộ.'});
    }
  });

  socket.on('deviceSync:respond', (data = {}, callback) => {
    pruneSessions();
    const session = sessions.get(String(data.sessionId || ''));
    if (!session || session.status !== 'pending' || session.userId !== userId
      || session.socketIds[1] !== socket.id) {
      if (typeof callback === 'function') callback({success: false, error: 'Yêu cầu đồng bộ đã hết hạn.'});
      return;
    }
    const accepted = Boolean(data.accept);
    const initiatorId = session.socketIds[0];
    if (!accepted) {
      sessions.delete(session.id);
      io.to(initiatorId).emit('deviceSync:declined', {sessionId: session.id});
      if (typeof callback === 'function') callback({success: true});
      return;
    }
    session.status = 'active';
    session.expiresAt = Date.now() + SESSION_TTL_MS;
    for (const socketId of session.socketIds) {
      const peerSocket = socketId === socket.id ? awaitSocket(io, initiatorId) : socket;
      io.to(socketId).emit('deviceSync:started', {sessionId: session.id, peer: deviceDescriptor(peerSocket)});
    }
    if (typeof callback === 'function') callback({success: true});
  });

  socket.on('deviceSync:messageBatch', (payload = {}, callback) => void relay(io, socket, 'deviceSync:messageBatch', payload, callback));
  socket.on('deviceSync:snapshot', (payload = {}, callback) => void relay(io, socket, 'deviceSync:snapshot', payload, callback));
  socket.on('deviceSync:mediaChunk', (payload = {}, callback) => void relay(io, socket, 'deviceSync:mediaChunk', payload, callback));
  socket.on('deviceSync:finished', (payload = {}) => {
    const access = sessionFor(socket, payload.sessionId);
    if (!access) return;
    const finished = new Set([...(access.session.finishedSocketIds || []), socket.id]);
    access.session.finishedSocketIds = [...finished];
    io.to(access.peerSocketId).emit('deviceSync:peerFinished', {sessionId: String(payload.sessionId)});
    if (finished.size === 2) {
      sessions.delete(access.session.id);
      for (const socketId of access.session.socketIds) {
        io.to(socketId).emit('deviceSync:ended', {sessionId: access.session.id, reason: 'finished'});
      }
    }
  });
  socket.on('deviceSync:end', (payload = {}) => {
    const sessionId = String(payload.sessionId || '');
    const session = sessions.get(sessionId);
    if (!session || session.userId !== userId || !session.socketIds.includes(socket.id)) return;
    sessions.delete(sessionId);
    for (const peerId of session.socketIds.filter(id => id !== socket.id)) {
      io.to(peerId).emit('deviceSync:ended', {sessionId, reason: String(payload.reason || 'finished')});
    }
  });

  socket.on('disconnect', () => {
    for (const [id, session] of sessions) {
      if (!session.socketIds.includes(socket.id)) continue;
      sessions.delete(id);
      for (const peerId of session.socketIds.filter(value => value !== socket.id)) {
        io.to(peerId).emit('deviceSync:ended', {sessionId: id, reason: 'disconnected'});
      }
    }
  });
}

function awaitSocket(io, socketId) {
  return io.sockets.sockets.get(socketId);
}
