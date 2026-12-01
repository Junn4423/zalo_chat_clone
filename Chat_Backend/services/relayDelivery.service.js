import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import mongoose from 'mongoose';
import Message from '../models/Message.js';
import Room from '../models/Room.js';
import User from '../models/User.js';
import ChatPreference from '../models/ChatPreference.js';
import {assertChatRoomAccess} from './chatRoomAccess.service.js';
import {serializeGroupPoll} from './groupPoll.service.js';
import {assertRoomInOneCompany} from './companyPolicy.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function uploadedFilename(value) {
  if (!value) return null;
  try {
    const pathname = /^https?:\/\//i.test(value) ? new URL(value).pathname : String(value);
    const match = pathname.match(/(?:^|\/)uploads\/([^/]+)$/i);
    if (!match) return null;
    const filename = decodeURIComponent(match[1]);
    return filename && filename !== '.' && filename !== '..' && path.basename(filename) === filename ? filename : null;
  } catch {
    return null;
  }
}

export async function deleteUnreferencedMedia(message) {
  const metas = [message.fileMeta, ...(Array.isArray(message.fileMeta?.images) ? message.fileMeta.images : [])];
  const filenames = new Set(metas.map(meta => uploadedFilename(meta?.fileUrl)).filter(Boolean));
  const uploadDirectory = path.resolve(process.env.CHAT_UPLOAD_DIR || path.join(__dirname, '../Uploads'));
  for (const filename of filenames) {
    const pathname = `/Uploads/${filename}`;
    const [messageReference, roomReference, userReference] = await Promise.all([
      Message.exists({$or: [
        {'fileMeta.fileUrl': {$in: [pathname, `/uploads/${filename}`, filename]}},
        {'fileMeta.images.fileUrl': {$in: [pathname, `/uploads/${filename}`, filename]}},
      ]}),
      Room.exists({groupImage: {$in: [pathname, `/uploads/${filename}`, filename]}}),
      User.exists({avatar: {$in: [pathname, `/uploads/${filename}`, filename]}}),
    ]);
    if (messageReference || roomReference || userReference) continue;
    const target = path.resolve(uploadDirectory, filename);
    if (target.startsWith(`${uploadDirectory}${path.sep}`)) await fs.unlink(target).catch(() => undefined);
  }
}

export async function deliverPendingMessages(socket, {roomId, hiddenChatAccessToken} = {}) {
  const userId = String(socket.context?.userId || '');
  if (!userId) throw Object.assign(new Error('Thiếu thông tin người dùng'), {status: 401});

  const filter = {pendingDeliveryTo: userId};
  if (roomId) {
    if (!mongoose.Types.ObjectId.isValid(String(roomId))) throw Object.assign(new Error('roomId không hợp lệ'), {status: 400});
    const room = await Room.findOne({_id: roomId, participants: userId, deletedAt: null}).select('_id participants').lean();
    if (!room) throw Object.assign(new Error('Không có quyền truy cập phòng này'), {status: 403});
    await assertRoomInOneCompany(room, userId);
    await assertChatRoomAccess({userId, roomId, token: hiddenChatAccessToken});
    if (!socket.rooms.has(String(roomId))) throw Object.assign(new Error('Hãy tham gia phòng chat trước'), {status: 403});
    filter.roomId = roomId;
  } else {
    const hiddenRoomIds = await ChatPreference.find({userId, hidden: true}).distinct('roomId');
    const visibleRooms = await Room.find({participants: userId, deletedAt: null, _id: {$nin: hiddenRoomIds}}).distinct('_id');
    const currentUser = await User.findOne({lv001: userId}).select('companyDatabase').lean();
    const companyUserIds = currentUser?.companyDatabase
      ? await User.find({companyDatabase: currentUser.companyDatabase}).distinct('lv001')
      : [];
    const companyIdSet = new Set(companyUserIds.map(String));
    const internalRooms = await Room.find({_id: {$in: visibleRooms}}).select('_id participants').lean();
    filter.roomId = {$in: internalRooms
      .filter(room => (room.participants || []).every(id => companyIdSet.has(String(id))))
      .map(room => room._id)};
  }

  const queued = await Message.find(filter).sort({timestamp: 1, _id: 1}).limit(500).select('+poll.ballots').lean();
  const queuedRooms = [...new Set(queued.map(message => String(message.roomId)))];
  const rooms = await Room.find({_id: {$in: queuedRooms}}).select('_id type participants').lean();
  const eligibleRoomIds = new Set();
  for (const room of rooms) {
    try {
      await assertRoomInOneCompany(room, userId);
      eligibleRoomIds.add(String(room._id));
    } catch {
      // Do not deliver queued messages from a room outside the recipient's company.
    }
  }
  const roomTypeById = new Map(rooms.map(room => [String(room._id), room.type]));
  for (const message of queued) {
    const roomIdString = String(message.roomId);
    if (!eligibleRoomIds.has(roomIdString)) continue;
    const recipientMessage = message.type === 'poll' && message.poll
      ? {...message, poll: serializeGroupPoll(message.poll, userId)}
      : message;
    socket.emit('receiveMessage', {
      ...recipientMessage,
      _id: String(message._id),
      roomId: roomIdString,
      roomType: roomTypeById.get(roomIdString),
      from: String(message.userId),
      to: [userId],
      createdAt: message.timestamp,
      pendingDeliveryTo: [userId],
      relayPending: true,
      offlineQueued: true,
      serverBacked: false,
      lastMessage: {content: message.content, type: message.type, createdAt: message.timestamp},
    });
  }
  return {success: true, count: queued.length};
}

export async function acknowledgeMessageDelivery({userId, roomId, messageId, hiddenChatAccessToken}) {
  const normalizedUserId = String(userId || '');
  if (!normalizedUserId || !roomId || !mongoose.Types.ObjectId.isValid(String(messageId))) {
    throw Object.assign(new Error('Thông tin xác nhận giao nhận không hợp lệ'), {status: 400});
  }
  const room = await Room.findOne({_id: roomId, participants: normalizedUserId, deletedAt: null}).select('_id participants').lean();
  if (!room) throw Object.assign(new Error('Không có quyền truy cập phòng này'), {status: 403});
  await assertRoomInOneCompany(room, normalizedUserId);
  await assertChatRoomAccess({userId: normalizedUserId, roomId, token: hiddenChatAccessToken});

  const updated = await Message.findOneAndUpdate(
    {_id: messageId, roomId, pendingDeliveryTo: normalizedUserId},
    {$pull: {pendingDeliveryTo: normalizedUserId}},
    {new: true},
  ).select('+poll.ballots').lean();
  if (!updated) return {success: true, alreadyAcknowledged: true};
  if (updated.pendingDeliveryTo?.length) return {success: true, remainingRecipients: updated.pendingDeliveryTo.length};

  const deleted = await Message.deleteOne({_id: updated._id, pendingDeliveryTo: {$size: 0}});
  if (deleted.deletedCount) {
    await Room.updateMany({pinnedMessageIds: updated._id}, {$pull: {pinnedMessageIds: updated._id}});
    await deleteUnreferencedMedia(updated);
  }
  return {success: true, removedFromServer: Boolean(deleted.deletedCount)};
}
