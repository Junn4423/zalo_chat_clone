import {registerSocketSessionInvalidator} from '../services/sessionLifecycle';
import constants from '../contents/Api_URL';
import {useAuthStore} from '../auth/store/login.store';
import {cacheMessageMedia, createLocalFileTransferUrl, getLocalFileTransferId, getLocalMediaFileInfo, hasUncachedMedia, keepPickedAttachmentLocal, LOCAL_FILE_CHUNK_BYTES, readLocalMediaChunk, rememberLocalMedia, writeIncomingMediaChunk, type MediaMessage} from '../services/ChatAPI/localMedia';
import {addLocalUnreadMessage, loadCachedRoomIds, loadRoomMessages, saveRoomMessages} from '../services/ChatAPI/offlineCache';
import {useUnreadStore} from '../store/unreadStore';
import {attachDeviceSyncSocket, detachDeviceSyncSocket} from '../services/ChatAPI/deviceSync';

export async function uploadFiles(files: Array<{ uri: string, name: string, type: string, duration?: number; size?: number }>, roomId: string, replyToId?: string, replyToPreview?: OutboxMessage['replyToPreview']): Promise<any | null> {
  try {
    const auth = useAuthStore.getState().auth;
    const accountId = String(auth?.user?.username || '');
    if (!accountId || !files.length || files.length > 5) return null;
    const localMetas = await Promise.all(files.map(async file => {
      const localUri = await keepPickedAttachmentLocal(accountId, file.uri, file.name);
      const transferId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      const fileUrl = createLocalFileTransferUrl(transferId);
      rememberLocalMedia(accountId, fileUrl, localUri);
      const info = await getLocalMediaFileInfo(accountId, fileUrl);
      if (!info) throw new Error(`Không đọc được file cục bộ: ${file.name}`);
      return {
        fileName: file.name,
        fileType: file.type || 'application/octet-stream',
        fileSize: info.size,
        fileUrl,
        transferId,
        ...(file.type?.startsWith('audio/') && Number(file.duration) > 0 ? {duration: Number(file.duration)} : {}),
      };
    }));

    const groupedPhotos = localMetas.length > 1;
    const fileMeta = groupedPhotos
      ? {
          fileName: `${localMetas.length} ảnh`,
          fileType: 'image/group',
          fileSize: localMetas.reduce((sum, file) => sum + file.fileSize, 0),
          fileUrl: `mobilechat-file://album-${localMetas[0].transferId}`,
          images: localMetas,
        }
      : localMetas[0];
    const fileType = groupedPhotos ? 'image'
      : files[0].type.startsWith('image/') ? 'image'
        : files[0].type.startsWith('video/') ? 'video'
          : files[0].type.startsWith('audio/') ? 'audio' : 'file';
    const content = groupedPhotos ? `${localMetas.length} ảnh` : localMetas[0].fileName;
    await sendMessage(roomId, content, fileType, fileMeta, replyToId, undefined, undefined, undefined, replyToPreview);
    return fileMeta;
  } catch (err) {
    console.warn('Unable to prepare and send local attachment:', err);
    return null;
  }
}

export const uploadFile = (file: {uri: string; name: string; type: string; duration?: number}, roomId: string, replyToId?: string, replyToPreview?: OutboxMessage['replyToPreview']) =>
  uploadFiles([file], roomId, replyToId, replyToPreview);


import { io, Socket } from "socket.io-client";
import {enqueueOutboxMessage, getOutboxMessages, markOutboxAttempted, removeOutboxMessage, retryOutboxMessage} from '../services/ChatAPI/outbox';
import type {OutboxMessage} from '../services/ChatAPI/outbox';
import {getHiddenChatAccessToken} from '../services/hiddenChatAccess';

// Keep the Socket.IO namespace at `/` while routing its Engine.IO transport
// through the public API's reverse-proxy path.
const socketOrigin = constants.API_ORIGIN.match(/^[a-z]+:\/\/[^/]+/i)?.[0] || constants.API_ORIGIN;

export let socket: Socket | null = null;
let outboxAccountId = '';
let flushingOutbox = false;
const outboxWaiters = new Map<string, {resolve: (value: any) => void; reject: (error: Error) => void}>();
const receivedMessageWrites = new Map<string, Promise<void>>();
const activeFileTransfers = new Set<string>();
const localMediaReadyListeners = new Set<(value: {roomId: string; messageId: string}) => void>();
const localReceiveMessageListeners = new Set<(value: any) => void>();

export function onLocalMediaReady(listener: (value: {roomId: string; messageId: string}) => void) {
  localMediaReadyListeners.add(listener);
  return () => { localMediaReadyListeners.delete(listener); };
}

function attachmentsForMessage(message: any) {
  const meta = message?.fileMeta;
  if (!meta) return [];
  return Array.isArray(meta.images) && meta.images.length ? meta.images : [meta];
}

function requestMissingLocalFiles(accountId: string, message: any) {
  if (!socket?.connected || !accountId || !message?._id || !message?.roomId) return;
  for (const attachment of attachmentsForMessage(message)) {
    const transferId = String(attachment.transferId || getLocalFileTransferId(attachment.fileUrl));
    if (!transferId || !String(attachment.fileUrl || '').startsWith('mobilechat-file://') || attachment.localUri) continue;
    socket.timeout(8000).emit('requestFileTransfer', {
      roomId: String(message.roomId),
      messageId: String(message._id),
      transferId,
      hiddenChatAccessToken: getHiddenChatAccessToken() || undefined,
    }, () => undefined);
  }
}

async function saveCompletedLocalTransfer(accountId: string, payload: {roomId: string; messageId: string; fileUrl: string}, token: string) {
  const messages = loadRoomMessages(accountId, payload.roomId);
  const message = messages.find(item => String(item?._id || '') === String(payload.messageId));
  if (!message) return;
  const cached = await cacheMessageMedia(accountId, message as MediaMessage, token);
  if (!cached.fileMeta || hasUncachedMedia(cached as MediaMessage)) return;
  const nextMessages = messages.map(item => String(item?._id || '') === String(payload.messageId) ? cached : item);
  saveRoomMessages(accountId, payload.roomId, nextMessages);
  const pendingTo = Array.isArray(message.pendingDeliveryTo) ? message.pendingDeliveryTo.map(String) : [];
  if (socket?.connected && message.relayPending && pendingTo.includes(accountId)) {
    socket.emit('acknowledgeMessageDelivery', {
      roomId: payload.roomId,
      messageId: payload.messageId,
      hiddenChatAccessToken: getHiddenChatAccessToken() || undefined,
    });
  }
  localMediaReadyListeners.forEach(listener => listener({roomId: payload.roomId, messageId: payload.messageId}));
}

async function sendRequestedLocalFile(activeSocket: Socket, accountId: string, request: any) {
  const roomId = String(request?.roomId || '');
  const messageId = String(request?.messageId || '');
  const recipientId = String(request?.recipientId || '');
  const fileUrl = String(request?.fileUrl || '');
  const transferId = String(request?.transferId || getLocalFileTransferId(fileUrl));
  const key = `${messageId}:${recipientId}:${transferId}`;
  if (!roomId || !messageId || !recipientId || !transferId || !fileUrl.startsWith('mobilechat-file://')
    || activeFileTransfers.has(key)) return;

  activeFileTransfers.add(key);
  try {
    const info = await getLocalMediaFileInfo(accountId, fileUrl);
    if (!info) return;
    let position = 0;
    let index = 0;
    let first = true;
    while (first || position < info.size) {
      first = false;
      const {chunk, size} = await readLocalMediaChunk(accountId, fileUrl, position, LOCAL_FILE_CHUNK_BYTES);
      const byteLength = Math.min(LOCAL_FILE_CHUNK_BYTES, Math.max(0, size - position));
      const isLast = position + byteLength >= size;
      const result = await new Promise<any>(resolve => {
        activeSocket.timeout(30000).emit('sendFileTransferChunk', {
          roomId,
          messageId,
          recipientId,
          recipientSocketId: String(request.recipientSocketId || ''),
          transferId,
          index,
          chunk,
          isLast,
          hiddenChatAccessToken: getHiddenChatAccessToken() || undefined,
        }, (error: Error | null, response: any) => resolve(error ? {success: false, error: error.message} : response));
      });
      if (!result?.success) {
        console.warn('Local file transfer is waiting for the recipient device.');
        break;
      }
      position += byteLength;
      index += 1;
      if (isLast) break;
    }
  } catch (error: any) {
    console.warn('Local file transfer paused:', error?.message || 'unknown error');
  } finally {
    activeFileTransfers.delete(key);
  }
}

async function persistReceivedSocketMessage(accountId: string, rawMessage: any, token?: string) {
  const roomId = String(rawMessage?.roomId || '');
  const messageId = String(rawMessage?._id || '');
  if (!accountId || !roomId || !messageId) return;
  const key = `${accountId}:${roomId}:${messageId}`;
  const activeWrite = receivedMessageWrites.get(key);
  if (activeWrite) return activeWrite;

  const write = (async () => {
    const normalized = {
      ...rawMessage,
      userId: String(rawMessage.userId || rawMessage.from || ''),
      timestamp: rawMessage.timestamp || rawMessage.createdAt || new Date().toISOString(),
      createdAt: rawMessage.createdAt || rawMessage.timestamp || new Date().toISOString(),
      serverBacked: false,
    };
    const senderId = String(normalized.userId || normalized.from || '');
    if (rawMessage.serverBacked === false && senderId && senderId !== accountId
      && addLocalUnreadMessage(accountId, roomId, messageId)) {
      useUnreadStore.getState().incrementUnreadCount(roomId);
    }
    const mergeIntoCache = (message: any) => {
      const current = loadRoomMessages(accountId, roomId);
      saveRoomMessages(accountId, roomId, [...current.filter(item => String(item?._id || '') !== messageId), message]);
    };
    mergeIntoCache(normalized);

    let cached = normalized;
    if (hasUncachedMedia(cached as MediaMessage)) {
      cached = await cacheMessageMedia(accountId, cached as MediaMessage, token);
      mergeIntoCache(cached);
      requestMissingLocalFiles(accountId, cached);
    }

    const pendingTo = Array.isArray(rawMessage.pendingDeliveryTo) ? rawMessage.pendingDeliveryTo.map(String) : [];
    if (rawMessage.relayPending && (pendingTo.length === 0 || pendingTo.includes(accountId))
      && !hasUncachedMedia(cached as MediaMessage) && socket?.connected) {
      socket.emit('acknowledgeMessageDelivery', {
        roomId,
        messageId,
        hiddenChatAccessToken: getHiddenChatAccessToken() || undefined,
      });
    }
  })().catch(error => {
    console.warn('Unable to save received message locally', error);
  }).finally(() => {
    receivedMessageWrites.delete(key);
  });
  receivedMessageWrites.set(key, write);
  return write;
}

async function flushOutbox() {
  if (flushingOutbox || !outboxAccountId || !socket?.connected) return;
  flushingOutbox = true;
  const accountId = outboxAccountId;
  try {
    while (socket?.connected && outboxAccountId === accountId) {
      const item = getOutboxMessages(accountId)[0];
      if (!item) break;
      // Keep an ambiguous attempt visible until reconnect or explicit retry;
      // the stable clientMessageId lets the server acknowledge it without duplication.
      if (item.lastAttemptAt) break;
      markOutboxAttempted(accountId, item.id);
      const activeSocket = socket;
      const outcome = await new Promise<{error: Error | null; result?: any}>(resolve => {
        activeSocket.timeout(15000).emit('sendMessageTo', {
          roomId: item.roomId,
          message: item.content,
          type: item.type,
          replyToId: item.replyToId,
          replyToPreview: item.replyToPreview,
          mentions: item.mentions,
          clientMessageId: item.id,
          hiddenChatAccessToken: getHiddenChatAccessToken() || undefined,
        }, (error: Error | null, result: any) => resolve({error, result}));
      });
      if (outboxAccountId !== accountId) break;
      if (outcome.error) {
        outboxWaiters.get(item.id)?.resolve({messageId: item.id, queued: true});
        outboxWaiters.delete(item.id);
        break;
      }
      if (!outcome.result?.success) {
        // A negative acknowledgement is definitive: the server did not save it.
        removeOutboxMessage(accountId, item.id);
        outboxWaiters.get(item.id)?.reject(new Error(outcome.result?.error || 'Không gửi được tin nhắn.'));
        outboxWaiters.delete(item.id);
        break;
      }
      removeOutboxMessage(accountId, item.id);
      outboxWaiters.get(item.id)?.resolve(outcome.result);
      outboxWaiters.delete(item.id);
    }
  } finally {
    flushingOutbox = false;
    if (outboxAccountId && outboxAccountId !== accountId && socket?.connected) void flushOutbox();
  }
}

export const connectSocket = (
  userId: string,
  chatToken: string,
  currentChatRoomId?: string
) => {
  console.log("Connecting socket with userId:", userId);
  const normalizedUserId = String(userId || '');
  const existingAuth = socket?.auth as Record<string, unknown> | undefined;
  if (socket && (String(existingAuth?.userId || '') !== normalizedUserId || String(existingAuth?.token || '') !== String(chatToken || ''))) {
    // Do not send a new account's outbox through a socket authenticated as an older account.
    disconnectSocket();
  }

  if (!socket) {
    const createdSocket = io(socketOrigin, {
      path: constants.API_SOCKET_PATH,
      transports: ["websocket"],
      auth: { userId: normalizedUserId, token: chatToken },
      reconnection: true,
      // Keep retrying while the device is offline or changes Wi-Fi networks.
      // Chat history and call signaling recover when connectivity returns.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });
    socket = createdSocket;
    outboxAccountId = normalizedUserId;

    createdSocket.on('connect_error', error => {
      if (socket === createdSocket) {
        console.warn('Socket connection failed:', error.message);
      }
    });
    createdSocket.on('disconnect', reason => {
      if (socket === createdSocket && reason !== 'io client disconnect') {
        console.warn('Socket disconnected:', reason);
      }
    });

    // Reply to the backend's application heartbeat so it can keep lastActive fresh.
    createdSocket.on('ping', timestamp => {
      if (socket === createdSocket) createdSocket.emit('pong', timestamp);
    });

    const accountId = normalizedUserId;
    const token = String(chatToken || '');
    attachDeviceSyncSocket(createdSocket, accountId, (roomId, message) => {
      const imported = {...message, roomId, from: String(message.userId || message.from || ''), deviceSyncImport: true};
      localReceiveMessageListeners.forEach(listener => listener(imported));
      if (message?._id) localMediaReadyListeners.forEach(listener => listener({roomId, messageId: String(message._id)}));
    }, (roomId, messageId) => {
      localMediaReadyListeners.forEach(listener => listener({roomId, messageId}));
    });
    createdSocket.on('receiveMessage', message => {
      if (socket === createdSocket && outboxAccountId === accountId) {
        void Promise.resolve().then(() => persistReceivedSocketMessage(accountId, message, token));
      }
    });

    createdSocket.on('fileTransferRequested', request => {
      if (socket === createdSocket && outboxAccountId === accountId) {
        void sendRequestedLocalFile(createdSocket, accountId, request);
      }
    });

    createdSocket.on('fileTransferChunk', (payload, acknowledge) => {
      void writeIncomingMediaChunk(accountId, payload)
        .then(async result => {
          if (result.complete) {
            await saveCompletedLocalTransfer(accountId, payload, token);
          }
          if (typeof acknowledge === 'function') acknowledge({success: true, complete: result.complete});
        })
        .catch(error => {
          if (typeof acknowledge === 'function') acknowledge({success: false, error: error?.message || 'Không lưu được file vào thiết bị.'});
        });
    });


    createdSocket.on("connect", () => {
      if (socket !== createdSocket) return;
      console.log("Kết nối socket thành công:", socket ? socket.id : "unknown");
      createdSocket.emit('requestPendingMessages');
      if (currentChatRoomId) {
        const joinPayload = {roomId: currentChatRoomId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined};
        createdSocket.emit("joinRoom", joinPayload, (result: any) => {
          if (result?.success) createdSocket.emit('requestPendingMessages', joinPayload);
        });
        console.log("Tham gia phòng khi kết nối:", currentChatRoomId);
      }
      setTimeout(() => {
        if (socket !== createdSocket || !createdSocket.connected) return;
        for (const roomId of loadCachedRoomIds(accountId)) {
          for (const message of loadRoomMessages(accountId, roomId)) {
            if (hasUncachedMedia(message as MediaMessage)) requestMissingLocalFiles(accountId, {...message, roomId});
          }
        }
      }, 1600);
      if (outboxAccountId) {
        getOutboxMessages(outboxAccountId).forEach(item => {
          if (item.lastAttemptAt) retryOutboxMessage(outboxAccountId, item.id);
        });
      }
      void flushOutbox();

      // Tự động request danh sách online users sau khi connect
      setTimeout(() => {
        if (socket === createdSocket && createdSocket.connected) {
          console.log("📋 Requesting online users list...");
          createdSocket.emit("getOnlineUsers");
        }
      }, 1000); // Đợi 1 giây để đảm bảo connection stable
    });

  }
  outboxAccountId = normalizedUserId;
  return socket;
};
export const disconnectSocket = () => {
  outboxAccountId = '';
  const previousSocket = socket;
  socket = null;
  detachDeviceSyncSocket(previousSocket || undefined);
  if (previousSocket) {
    previousSocket.disconnect();
    outboxWaiters.forEach(waiter => waiter.resolve({queued: true}));
    outboxWaiters.clear();
    console.log("Đã ngắt kết nối socket");
  }
};
registerSocketSessionInvalidator(disconnectSocket);
export const handleRoomEvents = (socket: Socket, roomId: string) => {
  console.log("Handling room events for roomId:", roomId);
  socket.emit("joinRoom", { roomId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined }, () => {
    console.log("Đã tham gia phòng:", roomId);
    console.log(`${(socket as any).userId} joined room ${roomId}`);
  });
};

export async function joinChatRooms(roomIds: string[]): Promise<string[]> {
  const activeSocket = socket;
  if (!activeSocket?.connected) return [];
  const uniqueIds = Array.from(new Set(roomIds.map(String).filter(Boolean)));
  const joined: string[] = [];

  for (let offset = 0; offset < uniqueIds.length; offset += 20) {
    const batch = uniqueIds.slice(offset, offset + 20);
    const results = await Promise.all(batch.map(roomId => new Promise<string | null>(resolve => {
      activeSocket.timeout(5000).emit('joinRoom', {roomId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined}, (error: Error | null, response: any) => {
        resolve(!error && response?.success ? roomId : null);
      });
    })));
    joined.push(...results.filter((roomId): roomId is string => Boolean(roomId)));
    if (activeSocket !== socket || !activeSocket.connected) break;
  }

  return joined;
}

export function sendMessage(roomId: string, message: string, type: string = "text", fileMeta?: any, replyToId?: string, location?: {latitude: number; longitude: number; accuracy?: number; liveSessionId?: string; isLive?: boolean; expiresAt?: string}, poll?: any, mentions?: string[], replyToPreview?: OutboxMessage['replyToPreview']) {
  if ((type === 'text' || type === 'sticker' || type === 'gif') && !fileMeta) {
    if (!outboxAccountId) return Promise.reject(new Error('Chưa xác định tài khoản gửi tin nhắn.'));
    let item: OutboxMessage;
    try {
      item = enqueueOutboxMessage({accountId: outboxAccountId, roomId, content: message, type, replyToId, replyToPreview, mentions});
    } catch (error: any) {
      return Promise.reject(new Error(error?.message || 'Không lưu được tin nhắn chờ gửi.'));
    }
    if (!socket?.connected) return Promise.resolve({messageId: item.id, queued: true});
    const result = new Promise<{messageId: string; queued?: boolean}>((resolve, reject) => {
      outboxWaiters.set(item.id, {resolve, reject});
    });
    void flushOutbox();
    return result;
  }
  if (!socket || !socket.connected) {
    return Promise.reject(new Error('Mất kết nối. Vui lòng kiểm tra mạng.'));
  }
  const activeSocket = socket;
  return new Promise<{messageId: string}>((resolve, reject) => {
    activeSocket.timeout(15000).emit("sendMessageTo", {roomId, message, type, fileMeta, replyToId, replyToPreview, location, poll, mentions, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined}, (error: Error | null, result: any) => {
      if (error) reject(new Error('Chưa nhận được xác nhận. Hãy kiểm tra cuộc trò chuyện trước khi gửi lại.'));
      else if (!result?.success) reject(new Error(result?.error || 'Không gửi được tin nhắn.'));
      else resolve(result);
    });
  });
}

export function retryQueuedMessage(id: string) {
  if (!outboxAccountId) return;
  retryOutboxMessage(outboxAccountId, id);
  void flushOutbox();
}
export const getFileType = (fileType: string): "image" | "video" | "audio" | "file" => {
  if (fileType.startsWith("image")) return "image";
  if (fileType.startsWith("video")) return "video";
  if (fileType.startsWith("audio")) return "audio";
  return "file";
};

export function onReceiveMessage(callback: (data: any) => void) {
  localReceiveMessageListeners.add(callback);
  socket?.on("receiveMessage", callback);
}

export function offReceiveMessage(handler?: (data: any) => void) {
  if (handler) {
    localReceiveMessageListeners.delete(handler);
    socket?.off('receiveMessage', handler);
  } else {
    localReceiveMessageListeners.clear();
    socket?.off('receiveMessage');
  }
}

export function requestPendingMessages(roomId?: string) {
  if (!socket?.connected) return;
  const payload: Record<string, string> = {};
  if (roomId) payload.roomId = String(roomId);
  const token = getHiddenChatAccessToken();
  if (token) payload.hiddenChatAccessToken = token;
  socket.emit('requestPendingMessages', payload);
}

// Hủy đăng ký sự kiện nhận tin nhắn
// Gửi tín hiệu WebRTC qua socket (offer/answer/candidate)
export function sendWebRTCSignal(roomId: string, signal: any) {
  console.log("Emitting webrtc-signal", roomId, signal);
  if (!socket || !socket.connected) {
    console.warn("Socket chưa kết nối. Không thể gửi WebRTC signal.");
    return;
  }
  socket.emit("webrtc-signal", { roomId, signal });
}

// Lắng nghe tín hiệu WebRTC từ server (offer/answer/candidate)
const signalHandlers = new WeakMap<(signal: any) => void, (data: {signal: any}) => void>();
export function onWebRTCSignal(callback: (signal: any) => void) {
  if (!socket) return;
  const handler = (data: {signal: any}) => callback(data.signal);
  signalHandlers.set(callback, handler);
  socket.on("webrtc-signal", handler);
}

// Hủy đăng ký lắng nghe tín hiệu WebRTC
export function offWebRTCSignal(handler?: (signal: any) => void) {
  if (!socket) return;
  if (handler) {
    const listener = signalHandlers.get(handler);
    if (listener) socket.off("webrtc-signal", listener);
    signalHandlers.delete(handler);
  } else {
    socket.off("webrtc-signal");
  }
}

// socket on groupCreated
export function onGroupCreated(socket: Socket, callback: (data: any) => void) {

  if (!socket) return;
  socket.on("groupCreated", (data: any) => {
    callback(data);
    console.log("Nhóm mới được tạo:", data);
  });
}

// Đánh dấu tin nhắn đã đọc
export function markMessageAsRead(messageId?: string, roomId?: string) {
  if (!socket || !socket.connected) {
    console.warn("Socket chưa kết nối. Không thể đánh dấu tin nhắn đã đọc.");
    return;
  }

  if (messageId && roomId) {
    // Đánh dấu 1 tin nhắn cụ thể
    socket.emit('markAsRead', {messageId, roomId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined});
    console.log("Đánh dấu tin nhắn đã đọc:", messageId);
  } else if (roomId) {
    // Đánh dấu tất cả tin nhắn trong room
    socket.emit('markAsRead', {roomId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined});
    console.log("Đánh dấu tất cả tin nhắn trong room đã đọc:", roomId);
  }
}

// Lắng nghe sự kiện tin nhắn được đánh dấu đã đọc
export function onMarkAsReadSuccess(callback: (data: any) => void) {
  if (!socket) return;
  socket.on("markAsReadSuccess", callback);
}

// Lắng nghe số lượng tin nhắn chưa đọc
export function onUnreadCountResponse(callback: (data: any) => void) {
  if (!socket) return;
  socket.on("unreadCountResponse", (data: any) => {
    callback(data);
  });
}

// Lấy số lượng tin nhắn chưa đọc
export function getUnreadCount(roomId: string, requestId?: number) {
  if (!socket || !socket.connected) {
    console.warn("Socket chưa kết nối. Không thể lấy số tin nhắn chưa đọc.");
    return;
  }
  socket.emit('getUnreadCount', {roomId, requestId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined});
}

// Lắng nghe tin nhắn mới được đọc bởi người khác (để cập nhật UI)
export function onMessageRead(callback: (data: any) => void) {
  if (!socket) return;
  socket.on("messageRead", callback);
}

// Hủy đăng ký sự kiện tin nhắn được đọc
export function offMessageRead(handler?: (data: any) => void) {
  if (!socket) return;
  if (handler) {
    socket.off("messageRead", handler);
  } else {
    socket.off("messageRead");
  }
}

export function onAllMessagesRead(callback: (data: any) => void) {
  if (!socket) return;
  socket.on("allMessagesRead", callback);
}

export function offAllMessagesRead(handler?: (data: any) => void) {
  if (!socket) return;
  if (handler) socket.off("allMessagesRead", handler);
  else socket.off("allMessagesRead");
}

// Hủy đăng ký các sự kiện đánh dấu đã đọc
export function offMarkAsReadEvents(handler?: (data: any) => void) {
  if (!socket) return;
  if (handler) {
    socket.off("markAsReadSuccess", handler);
    socket.off("unreadCountResponse", handler);
  } else {
    socket.off("markAsReadSuccess");
    socket.off("unreadCountResponse");
  }
}

// Cleanup tất cả handlers - hàm mới để dọn dẹp toàn bộ
export function cleanupAllSocketHandlers() {
  if (!socket) return;

  console.log("🧹 Cleaning up all socket handlers");
  socket.off("messageUpdated");
  socket.off("messageDeleted");
  socket.off("messageHidden");
  socket.off("markAsReadSuccess");
  socket.off("unreadCountResponse");
  socket.off("messageRead");
  socket.off("allMessagesRead");
  socket.off("messageReadStatus");
  socket.off("groupCreated");
  socket.off("groupMembersUpdated");
  socket.off("groupAdminChanged");
  socket.off("groupImageChanged");
  socket.off("userAvatarUpdated");
  socket.off("groupRemoved");
  socket.off("roomDeleted");
  socket.off("chatConversationDeleted");
  socket.off("chatConversationRestored");
  socket.off("groupRenamed");
  socket.off("groupImageChanged");
  socket.off("chatPreferenceChanged");
  socket.off("onlineUsers");
  socket.off("userOnline");
  socket.off("userOffline");
}

// Lấy thông tin ai đã đọc tin nhắn trong group
export function getMessageReadStatus(messageId: string, roomId: string) {
  if (!socket || !socket.connected) {
    console.warn("Socket not connected when getting message read status");
    return;
  }
  socket.emit('getMessageReadStatus', {messageId, roomId, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined});
}

// Lắng nghe thông tin ai đã đọc tin nhắn
export function onMessageReadStatus(callback: (data: any) => void) {
  if (!socket) return;
  socket.on("messageReadStatus", callback);
}

// Hủy đăng ký sự kiện trạng thái đọc tin nhắn
export function offMessageReadStatus(handler?: (data: any) => void) {
  if (!socket) return;
  if (handler) {
    socket.off("messageReadStatus", handler);
  } else {
    socket.off("messageReadStatus");
  }
}

export function handleOnlineUserEvents(socket: Socket, {
  onOnlineUsers,
  onUserOnline,
  onUserOffline
}: {
  onOnlineUsers?: (users: string[]) => void,
  onUserOnline?: (userId: string) => void,
  onUserOffline?: (userId: string) => void
}) {
  if (!socket) {
    console.warn('Socket is null, cannot listen online user events');
    return;
  }

  console.log('🎯 Setting up online user event listeners...');

  socket.on("onlineUsers", (users: string[]) => {
    console.log("📋 Online users received:", users);
    console.log("📊 Total online users:", users.length);

    // Filter out duplicates
    const uniqueUsers = [...new Set(users)];
    console.log("🔄 Filtered unique users:", uniqueUsers);

    if (onOnlineUsers) onOnlineUsers(uniqueUsers);
  });

  socket.on("userOnline", async (data: any) => {
    console.log("🟢 User online event:", data);
    console.log("🔍 User data type:", typeof data);
    console.log("🔍 Full data object:", JSON.stringify(data, null, 2));

    // Backend có thể gửi object hoặc string
    let userId: string;
    if (typeof data === 'string') {
      userId = data;
    } else if (data && data.userId) {
      userId = data.userId;
    } else {
      console.warn("❌ Invalid userOnline data format:", data);
      return;
    }

    console.log("✅ Extracted userId:", userId);
    if (onUserOnline) {
      onUserOnline(userId);
    }
  });

  socket.on("userOffline", (data: any) => {
    console.log("🔴 User offline event:", data);

    // Backend có thể gửi object hoặc string
    let userId: string;
    if (typeof data === 'string') {
      userId = data;
    } else if (data && data.userId) {
      userId = data.userId;
    } else {
      console.warn("❌ Invalid userOffline data format:", data);
      return;
    }

    console.log("✅ Extracted userId:", userId);
    if (onUserOffline) {
      onUserOffline(userId);
    }
  });
}
