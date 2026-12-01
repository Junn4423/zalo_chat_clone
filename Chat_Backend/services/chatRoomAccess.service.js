import mongoose from 'mongoose';
import Room from '../models/Room.js';
import {assertRoomInOneCompany} from './companyPolicy.service.js';
import {assertHiddenChatRoomAccess} from './hiddenChatAccess.js';

export async function assertChatRoomAccess({userId, roomId, token}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(String(roomId || ''))) {
    throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  }
  const room = await Room.findOne({_id: roomId, participants: String(userId), deletedAt: null})
    .select('_id participants')
    .lean();
  if (!room) throw Object.assign(new Error('Bạn không có quyền truy cập phòng này'), {status: 403});
  await assertRoomInOneCompany(room, userId);
  await assertHiddenChatRoomAccess({userId, roomId, token});
  return room;
}
