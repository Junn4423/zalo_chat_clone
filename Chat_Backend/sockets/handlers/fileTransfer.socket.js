import mongoose from 'mongoose';
import Message from '../../models/Message.js';
import Room from '../../models/Room.js';
import {assertChatRoomAccess} from '../../services/chatRoomAccess.service.js';
import {completeOnlineLocalFileTransfer, getOnlineLocalFileTransfer, listOnlineLocalFileTransfers} from '../../services/localFileTransfer.service.js';

const MAX_CHUNK_BASE64_LENGTH = 360_000;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;

const findAttachment = (fileMeta, transferId) => {
  const attachments = [fileMeta, ...(Array.isArray(fileMeta?.images) ? fileMeta.images : [])];
  return attachments.find(item => String(item?.transferId || '') === transferId
    && String(item?.fileUrl || '').startsWith('mobilechat-file://'));
};

const fileRequestPayload = (message, roomId, recipientId, recipientSocketId, attachment) => ({
  messageId: String(message._id),
  roomId: String(roomId),
  recipientId: String(recipientId),
  recipientSocketId: String(recipientSocketId),
  transferId: String(attachment.transferId),
  fileUrl: String(attachment.fileUrl),
  fileName: String(attachment.fileName || 'attachment'),
  fileType: String(attachment.fileType || 'application/octet-stream'),
  fileSize: Number(attachment.fileSize || 0),
});

export async function notifyPendingFileTransfers(io, senderId) {
  const messages = await Message.find({
    userId: String(senderId),
    pendingDeliveryTo: {$exists: true, $ne: []},
  }).select('_id roomId pendingDeliveryTo fileMeta').lean();

  for (const message of messages) {
    const roomId = String(message.roomId);
    const attachments = [message.fileMeta, ...(Array.isArray(message.fileMeta?.images) ? message.fileMeta.images : [])];
    for (const recipientId of message.pendingDeliveryTo || []) {
      const recipientSockets = await io.in(String(recipientId)).fetchSockets();
      const recipientSocket = recipientSockets.find(peer => peer.rooms.has(roomId));
      if (!recipientSocket) continue;
      for (const attachment of attachments) {
        if (!attachment?.transferId || !String(attachment.fileUrl || '').startsWith('mobilechat-file://')) continue;
        io.to(String(senderId)).emit('fileTransferRequested', fileRequestPayload(message, roomId, recipientId, recipientSocket.id, attachment));
      }
    }
  }

  for (const transfer of listOnlineLocalFileTransfers(senderId)) {
    const recipientSockets = await io.in(transfer.recipientId).fetchSockets();
    const recipientSocket = recipientSockets.find(peer => peer.rooms.has(transfer.roomId));
    if (!recipientSocket) continue;
    io.to(String(senderId)).emit('fileTransferRequested', fileRequestPayload(
      {_id: transfer.messageId},
      transfer.roomId,
      transfer.recipientId,
      recipientSocket.id,
      transfer.attachment,
    ));
  }
}

export function handleFileTransferEvents(socket, io) {
  const senderId = String(socket.context?.userId || '');
  const notifyPending = () => {
    if (!senderId) return;
    void notifyPendingFileTransfers(io, senderId).catch(error => {
      console.warn('Unable to resume queued local file transfers:', error.message);
    });
  };
  socket.once('connect', notifyPending);
  setTimeout(notifyPending, 1200).unref?.();

  socket.on('requestFileTransfer', async (data = {}, callback) => {
    try {
      const roomId = String(data.roomId || '');
      const messageId = String(data.messageId || '');
      const transferId = String(data.transferId || '');
      const recipientId = String(socket.context?.userId || '');
      if (!mongoose.Types.ObjectId.isValid(roomId) || !mongoose.Types.ObjectId.isValid(messageId)
        || !recipientId || !transferId || transferId.length > 100) {
        throw Object.assign(new Error('Thông tin chuyển file không hợp lệ.'), {status: 400});
      }

      const room = await Room.findOne({_id: roomId, participants: recipientId, deletedAt: null}).select('_id').lean();
      if (!room) throw Object.assign(new Error('Không có quyền truy cập phòng này.'), {status: 403});
      await assertChatRoomAccess({userId: recipientId, roomId, token: data.hiddenChatAccessToken});

      let message = await Message.findOne({_id: messageId, roomId, pendingDeliveryTo: recipientId})
        .select('_id userId roomId pendingDeliveryTo fileMeta').lean();
      const onlineTransfer = message ? null : getOnlineLocalFileTransfer({messageId, roomId, senderId: '', recipientId, transferId});
      if (!message && onlineTransfer) message = {_id: messageId, roomId, userId: onlineTransfer.session.senderId};
      const attachment = findAttachment(message?.fileMeta, transferId) || onlineTransfer?.attachment;
      if (!message || !attachment) throw Object.assign(new Error('Không tìm thấy file đang chờ nhận.'), {status: 404});

      const senderSockets = await io.in(String(message.userId)).fetchSockets();
      if (senderSockets.some(peer => peer.rooms.has(roomId))) {
        io.to(String(message.userId)).emit('fileTransferRequested', fileRequestPayload(message, roomId, recipientId, socket.id, attachment));
      }
      if (typeof callback === 'function') callback({success: true, queued: !senderSockets.some(peer => peer.rooms.has(roomId))});
    } catch (error) {
      if (typeof callback === 'function') callback({success: false, error: error.message, status: error.status});
    }
  });

  socket.on('sendFileTransferChunk', async (data = {}, callback) => {
    try {
      const roomId = String(data.roomId || '');
      const messageId = String(data.messageId || '');
      const recipientId = String(data.recipientId || '');
      const recipientSocketId = String(data.recipientSocketId || '');
      const transferId = String(data.transferId || '');
      const chunk = data.chunk;
      if (!mongoose.Types.ObjectId.isValid(roomId) || !mongoose.Types.ObjectId.isValid(messageId)
        || !senderId || !recipientId || !recipientSocketId || recipientSocketId.length > 100
        || !transferId || transferId.length > 100
        || !Number.isInteger(data.index) || data.index < 0
        || typeof chunk !== 'string' || chunk.length > MAX_CHUNK_BASE64_LENGTH
        || !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk)) {
        throw Object.assign(new Error('Dữ liệu file chuyển không hợp lệ.'), {status: 400});
      }

      const roomParticipants = recipientId === senderId
        ? {participants: senderId}
        : {participants: {$all: [senderId, recipientId]}};
      const room = await Room.findOne({_id: roomId, ...roomParticipants, deletedAt: null})
        .select('_id').lean();
      if (!room) throw Object.assign(new Error('Không có quyền chuyển file trong phòng này.'), {status: 403});
      await assertChatRoomAccess({userId: senderId, roomId, token: data.hiddenChatAccessToken});

      let message = await Message.findOne({_id: messageId, roomId, userId: senderId, pendingDeliveryTo: recipientId})
        .select('_id roomId pendingDeliveryTo fileMeta').lean();
      const onlineTransfer = message ? null : getOnlineLocalFileTransfer({messageId, roomId, senderId, recipientId, transferId});
      if (!message && onlineTransfer) message = {_id: messageId, roomId, userId: senderId};
      const attachment = findAttachment(message?.fileMeta, transferId) || onlineTransfer?.attachment;
      if (!message || !attachment) throw Object.assign(new Error('Không tìm thấy file đang chờ chuyển.'), {status: 404});

      const expectedFileSize = Number(attachment.fileSize);
      if (!Number.isSafeInteger(expectedFileSize) || expectedFileSize < 0 || expectedFileSize > MAX_FILE_BYTES) {
        throw Object.assign(new Error('Invalid file size.'), {status: 400});
      }
      const chunkCount = Math.max(1, Math.ceil(expectedFileSize / CHUNK_BYTES));
      const expectedChunkBytes = Math.min(CHUNK_BYTES, Math.max(0, expectedFileSize - data.index * CHUNK_BYTES));
      const decodedChunk = Buffer.from(chunk, 'base64');
      if (data.index >= chunkCount || decodedChunk.length !== expectedChunkBytes
        || decodedChunk.toString('base64') !== chunk) {
        throw Object.assign(new Error('Invalid chunk size or order.'), {status: 400});
      }
      const isLast = data.index === chunkCount - 1;
      if (Boolean(data.isLast) !== isLast) {
        throw Object.assign(new Error('Invalid final chunk marker.'), {status: 400});
      }
      const recipientSockets = await io.in(recipientId).fetchSockets();
      const recipientSocket = recipientSockets.find(peer => peer.id === recipientSocketId && peer.rooms.has(roomId));
      if (!recipientSocket) {
        if (typeof callback === 'function') callback({success: false, queued: true, code: 'RECIPIENT_OFFLINE'});
        return;
      }

      const packet = {
        roomId,
        messageId,
        transferId,
        fileUrl: attachment.fileUrl,
        fileName: attachment.fileName,
        fileType: attachment.fileType,
        fileSize: attachment.fileSize,
        index: data.index,
        chunk,
        isLast,
      };
      io.to(recipientSocket.id).timeout(20_000).emit('fileTransferChunk', packet, (error, responses) => {
        const result = responses?.[0];
        if (error || !result?.success) {
          if (typeof callback === 'function') callback({success: false, error: result?.error || 'Thiết bị nhận chưa lưu được phần file này.'});
          return;
        }
        if (onlineTransfer && result.complete) {
          completeOnlineLocalFileTransfer({messageId, recipientId, transferId});
        }
        if (typeof callback === 'function') callback({success: true, complete: Boolean(result.complete)});
      });
    } catch (error) {
      if (typeof callback === 'function') callback({success: false, error: error.message, status: error.status});
    }
  });
}
