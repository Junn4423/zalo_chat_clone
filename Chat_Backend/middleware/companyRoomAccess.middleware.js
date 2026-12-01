import mongoose from 'mongoose';
import Message from '../models/Message.js';
import Room from '../models/Room.js';
import {assertRoomInOneCompany} from '../services/companyPolicy.service.js';

export const requireCompanyRoomAccess = async (req, res, next) => {
  try {
    const roomIds = new Set([
      req.params?.roomId,
      req.query?.roomId,
      req.body?.roomId,
      req.body?.targetRoomId,
      req.query?.targetRoomId,
    ].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()));

    const messageId = req.params?.messageId;
    if (typeof messageId === 'string' && mongoose.Types.ObjectId.isValid(messageId)) {
      const message = await Message.findById(messageId).select('roomId').lean();
      if (message?.roomId) roomIds.add(String(message.roomId));
    }

    for (const roomId of roomIds) {
      if (!mongoose.Types.ObjectId.isValid(roomId)) {
        return res.status(400).json({error: 'Phòng chat không hợp lệ'});
      }
      const room = await Room.findOne({_id: roomId, participants: req.userId, deletedAt: null})
        .select('_id participants')
        .lean();
      if (!room) return res.status(403).json({error: 'Bạn không có quyền truy cập phòng này'});
      await assertRoomInOneCompany(room, req.userId);
    }
    return next();
  } catch (error) {
    return res.status(error.status || 500).json({error: error.message || 'Không thể xác nhận quyền truy cập phòng chat', code: error.code});
  }
};
