import Message from '../models/Message.js';
import Room from '../models/Room.js';
import User from '../models/User.js';
import Friendship from '../models/Friendship.js';
import ChatPreference from '../models/ChatPreference.js';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import {createHash, randomBytes} from 'node:crypto';
import { fileURLToPath } from 'url';
import GroupInvite from '../models/GroupInvite.js';
import {ensureCompanyGroupForUser} from './companyGroup.service.js';
import {assertRoomInOneCompany, assertUsersInOneCompany} from './companyPolicy.service.js';
import {expectedChatApiDomain} from './chatEntitlement.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const friendPairKey = (left, right) => JSON.stringify([String(left), String(right)].sort());

export const validateGroupParticipantIds = ({memberIds, createdBy, acceptedPairKeys = []}) => {
  if (typeof createdBy !== 'string' || !createdBy.trim() || !Array.isArray(memberIds)
    || memberIds.length < 1 || memberIds.length > 50
    || memberIds.some(id => typeof id !== 'string' || !id.trim() || id.trim().length > 120)) {
    throw Object.assign(new Error('Danh sách thành viên nhóm không hợp lệ'), {status: 400});
  }

  const normalized = memberIds.map(id => id.trim());
  if (new Set(normalized).size !== normalized.length) {
    throw Object.assign(new Error('Danh sách thành viên không được có tài khoản trùng lặp'), {status: 400});
  }
  const friendIds = normalized.filter(id => id !== createdBy.trim());
  if (friendIds.length < 2 || friendIds.length > 49) {
    throw Object.assign(new Error('Cần chọn ít nhất 2 người bạn để tạo nhóm'), {status: 400});
  }

  const accepted = new Set(Array.isArray(acceptedPairKeys) ? acceptedPairKeys : []);
  if (friendIds.some(id => !accepted.has(friendPairKey(createdBy.trim(), id)))) {
    throw Object.assign(new Error('Chỉ có thể tạo nhóm với bạn bè đã kết bạn'), {status: 403});
  }
  return [...friendIds, createdBy.trim()];
};

// Tạo phòng 1-1
export const getOrCreateOneToOneRoomService = async (userId1, userId2) => {
  try {
    await assertUsersInOneCompany([userId1, userId2]);
    // Kiểm tra user tồn tại
    const [user1, user2] = await Promise.all([
      User.findOne({ lv001: userId1 }),
      User.findOne({ lv001: userId2 }),
    ]);
    if (!user1 || !user2) {
      throw new Error('Một hoặc cả hai người dùng không tồn tại');
    }

    const sortedUserIds = [userId1, userId2].sort();
    const uniquePair = sortedUserIds.join('_');
    const existingRoom = await Room.findOne({
      uniquePair,
      type: 'one-to-one',
    });
    if (existingRoom) {
      return existingRoom.toObject();
    }

    const room = new Room({
      participants: sortedUserIds,
      uniquePair,
      type: 'one-to-one',
      createdAt: new Date(),
    });

    await room.save();
    return room.toObject();
  } catch (error) {
    console.error(`Room Service: Error creating room for users ${userId1}, ${userId2}`, { error: error.message });
    throw Object.assign(new Error(`Unable to open conversation: ${error.message}`), {status: error.status || 500, code: error.code});
  }
};

export const createGroupService = async ({tenNhom, thanhVien, groupImage}, createdBy) => {
  try {
    const creatorId = String(createdBy || '').trim();
    if (typeof tenNhom !== 'string' || !tenNhom.trim() || tenNhom.trim().length > 80) {
      throw Object.assign(new Error('T\u00ean nh\u00f3m ph\u1ea3i t\u1eeb 1 \u0111\u1ebfn 80 k\u00fd t\u1ef1'), {status: 400});
    }
    if (!Array.isArray(thanhVien) || thanhVien.some(id => typeof id !== 'string' || !id.trim())) {
      throw Object.assign(new Error('Danh s\u00e1ch th\u00e0nh vi\u00ean nh\u00f3m kh\u00f4ng h\u1ee3p l\u1ec7'), {status: 400});
    }

    const requestedFriends = [...new Set(thanhVien.map(id => id.trim()))].filter(id => id !== creatorId);
    const pairKeys = requestedFriends.map(id => friendPairKey(creatorId, id));
    const acceptedFriendships = pairKeys.length
      ? await Friendship.find({pairKey: {$in: pairKeys}, status: 'accepted'}).select('pairKey').lean()
      : [];
    const participants = validateGroupParticipantIds({
      memberIds: thanhVien,
      createdBy: creatorId,
      acceptedPairKeys: acceptedFriendships.map(item => item.pairKey),
    });

    const users = await User.find({lv001: {$in: participants}}).select('lv001').lean();
    if (users.length !== participants.length) {
      throw Object.assign(new Error('M\u1ed9t ho\u1eb7c nhi\u1ec1u th\u00e0nh vi\u00ean kh\u00f4ng t\u1ed3n t\u1ea1i'), {status: 404});
    }
    const companyDatabase = await assertUsersInOneCompany(participants);

    let groupImagePath = null;
    if (groupImage) {
      const matches = groupImage.match(/^data:image\/([a-zA-Z]+);base64,(.+)$/);
      if (!matches) throw Object.assign(new Error('H\u00ecnh \u1ea3nh kh\u00f4ng h\u1ee3p l\u1ec7'), {status: 400});
      const extension = matches[1];
      const buffer = Buffer.from(matches[2], 'base64');
      const filename = `${Date.now()}_group.${extension}`;
      const uploadDirectory = process.env.CHAT_UPLOAD_DIR || path.join(__dirname, '../Uploads');
      fs.mkdirSync(uploadDirectory, {recursive: true});
      fs.writeFileSync(path.join(uploadDirectory, filename), buffer);
      groupImagePath = filename;
    }

    const room = new Room({
      name: tenNhom.trim(),
      participants,
      type: 'group',
      createdBy: creatorId,
      companyDatabase,
      groupImage: groupImagePath,
      createdAt: new Date(),
    });
    await room.save();
    return room.toObject();
  } catch (error) {
    console.error(`Room Service: Error creating group ${tenNhom}`, {error: error.message});
    throw Object.assign(new Error(`L\u1ed7i t\u1ea1o ph\u00f2ng nh\u00f3m: ${error.message}`), {status: error.status || 500, code: error.code});
  }
};

const requireGroupManager = async (room, userId) => {
  const user = await User.findOne({lv001: userId}).select('role').lean();
  const isGroupAdmin = Array.isArray(room.admins) && room.admins.some(id => String(id) === String(userId));
  if (String(room.createdBy) !== String(userId) && !isGroupAdmin && user?.role !== 'admin') {
    throw Object.assign(new Error('Bạn không có quyền quản lý nhóm'), {status: 403});
  }
};

const GROUP_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const createGroupInviteService = async ({roomId, userId}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  await requireGroupManager(room, userId);

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + GROUP_INVITE_TTL_MS);
  await GroupInvite.create({
    roomId: room._id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    createdBy: String(userId),
    expiresAt,
  });
  return {roomId: String(room._id), name: room.name || 'Nhóm', groupImage: room.groupImage || null, token, expiresAt};
};

export const joinGroupByInviteService = async ({token, userId, io}) => {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,120}$/.test(token)) {
    throw Object.assign(new Error('Liên kết mời không hợp lệ'), {status: 400});
  }
  const invite = await GroupInvite.findOne({
    tokenHash: createHash('sha256').update(token).digest('hex'),
    revokedAt: null,
    expiresAt: {$gt: new Date()},
  }).lean();
  if (!invite) throw Object.assign(new Error('Liên kết mời đã hết hạn hoặc bị thu hồi'), {status: 404});

  const currentRoom = await Room.findOne({_id: invite.roomId, type: 'group', deletedAt: null}).select('_id participants').lean();
  if (!currentRoom) throw Object.assign(new Error('Nhóm này không còn tồn tại'), {status: 404});
  await assertUsersInOneCompany([...(currentRoom.participants || []).map(String), String(userId)]);
  const wasMember = (currentRoom.participants || []).some(id => String(id) === String(userId));
  const room = wasMember
    ? await Room.findById(invite.roomId)
    : await Room.findOneAndUpdate(
      {_id: invite.roomId, type: 'group', deletedAt: null},
      {$addToSet: {participants: String(userId)}},
      {new: true},
    );
  if (!room) throw Object.assign(new Error('Nhóm này không còn tồn tại'), {status: 404});

  const joined = !wasMember;
  const roomId = String(room._id);
  for (const socket of io?.sockets?.sockets?.values?.() || []) {
    if (String(socket.userId || '') !== String(userId)) continue;
    const hidden = await ChatPreference.exists({userId: String(userId), roomId, hidden: true});
    if (!hidden) socket.join(roomId);
  }
  if (joined) {
    io?.to(roomId).emit('groupMembersUpdated', {roomId, participants: room.participants.map(String), added: [String(userId)]});
    io?.to(String(userId)).emit('groupCreated', room.toObject());
  }
  return {roomId, name: room.name || 'Nhóm', groupImage: room.groupImage || null, type: 'group', joined};
};

export const getGroupMembersService = async (roomId, userId) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null}).lean();
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  const users = await User.find({lv001: {$in: room.participants}}).select('lv001 name avatar onlineStatus role').lean();
  const byId = new Map(users.map(user => [String(user.lv001), user]));
  return {
    roomId: String(room._id),
    name: room.name,
    groupImage: room.groupImage || null,
    createdBy: room.createdBy,
    canManage: String(room.createdBy) === String(userId)
      || (Array.isArray(room.admins) && room.admins.some(id => String(id) === String(userId)))
      || users.some(user => String(user.lv001) === String(userId) && user.role === 'admin'),
    members: room.participants.map(id => {
      const user = byId.get(String(id));
      return {username: String(id), name: user?.name || String(id), avatar: user?.avatar || null, online: !!user?.onlineStatus, isOwner: String(id) === String(room.createdBy), isAdmin: Array.isArray(room.admins) && room.admins.some(adminId => String(adminId) === String(id))};
    }),
  };
};

export const addGroupMembersService = async ({roomId, userId, userIds, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  if (!Array.isArray(userIds) || userIds.length < 1 || userIds.length > 50 || userIds.some(id => typeof id !== 'string' || !id.trim())) {
    throw Object.assign(new Error('Danh sách thành viên không hợp lệ'), {status: 400});
  }
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  await requireGroupManager(room, userId);

  const addIds = [...new Set(userIds.map(id => id.trim()))].filter(id => !room.participants.includes(id));
  if (!addIds.length) return {room: room.toObject(), added: []};
  await assertUsersInOneCompany([...room.participants.map(String), ...addIds, String(userId)]);
  const users = await User.find({lv001: {$in: addIds}}).select('lv001').lean();
  if (users.length !== addIds.length) throw Object.assign(new Error('Một hoặc nhiều tài khoản không tồn tại'), {status: 404});

  const pairKeys = addIds.map(id => JSON.stringify([userId, id].sort()));
  const friendships = await Friendship.find({pairKey: {$in: pairKeys}, status: 'accepted'}).select('pairKey').lean();
  if (friendships.length !== addIds.length) throw Object.assign(new Error('Chỉ có thể thêm bạn bè đã kết bạn'), {status: 403});

  room.participants.push(...addIds);
  await room.save();
  const payload = {roomId: String(room._id), participants: room.participants.map(String), added: addIds};
  io?.to(room._id.toString()).emit('groupMembersUpdated', payload);
  for (const socket of io?.sockets?.sockets?.values?.() || []) {
    const socketUserId = String(socket.userId || '');
    if (!addIds.includes(socketUserId)) continue;
    const hiddenForSocketUser = await ChatPreference.exists({userId: socketUserId, roomId: room._id, hidden: true});
    if (!hiddenForSocketUser) socket.join(room._id.toString());
  }
  for (const id of addIds) io?.to(id).emit('groupCreated', room.toObject());
  return {room: room.toObject(), added: addIds};
};

export const removeGroupMemberService = async ({roomId, userId, memberId, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  if (typeof memberId !== 'string' || !memberId.trim()) throw Object.assign(new Error('Tài khoản thành viên không hợp lệ'), {status: 400});
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  await requireGroupManager(room, userId);
  if (String(memberId) === String(room.createdBy)) throw Object.assign(new Error('Không thể xóa trưởng nhóm khỏi nhóm'), {status: 409});
  if (!room.participants.includes(memberId)) throw Object.assign(new Error('Tài khoản này không thuộc nhóm'), {status: 404});
  if (String(room.createdBy) !== String(userId) && (room.admins || []).some(id => String(id) === String(memberId))) {
    throw Object.assign(new Error('Chỉ trưởng nhóm mới có thể xóa quản trị viên khác'), {status: 403});
  }

  room.participants = room.participants.filter(id => String(id) !== String(memberId));
  room.admins = (room.admins || []).filter(id => String(id) !== String(memberId));
  await room.save();
  const payload = {roomId: String(room._id), participants: room.participants.map(String), removed: memberId};
  io?.to(room._id.toString()).emit('groupMembersUpdated', payload);
  for (const socket of io?.sockets?.sockets?.values?.() || []) {
    if (String(socket.userId) === String(memberId)) socket.leave(room._id.toString());
  }
  io?.to(String(memberId)).emit('groupRemoved', {roomId: String(room._id), roomName: room.name});
  return {room: room.toObject(), removed: memberId};
};

export const renameGroupService = async ({roomId, userId, name, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  const normalizedName = typeof name === 'string' ? name.trim() : '';
  if (!normalizedName || normalizedName.length > 80) throw Object.assign(new Error('Tên nhóm phải từ 1 đến 80 ký tự'), {status: 400});
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  await requireGroupManager(room, userId);
  room.name = normalizedName;
  await room.save();
  const payload = {roomId: String(room._id), name: room.name};
  for (const memberId of room.participants) io?.to(String(memberId)).emit('groupRenamed', payload);
  return payload;
};

export const setGroupImageService = async ({roomId, userId, image, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  if (image !== null && (typeof image !== 'string' || image.length > 7_000_000)) {
    throw Object.assign(new Error('Ảnh nhóm vượt quá giới hạn cho phép'), {status: 413});
  }
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  await requireGroupManager(room, userId);

  let nextImage = null;
  let nextFilePath = null;
  if (image !== null) {
    const match = image.match(/^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match) throw Object.assign(new Error('Ảnh phải là PNG, JPEG hoặc WebP hợp lệ'), {status: 400});
    const extension = match[1].toLowerCase().replace('jpeg', 'jpg');
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw Object.assign(new Error('Ảnh nhóm tối đa 5 MB'), {status: 413});
    const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}_group.${extension}`;
    const uploadDirectory = process.env.CHAT_UPLOAD_DIR || path.join(__dirname, '../Uploads');
    fs.mkdirSync(uploadDirectory, {recursive: true});
    nextFilePath = path.join(uploadDirectory, filename);
    fs.writeFileSync(nextFilePath, bytes);
    nextImage = filename;
  }

  room.groupImage = nextImage;
  try {
    await room.save();
  } catch (error) {
    if (nextFilePath) fs.promises.unlink(nextFilePath).catch(() => {});
    throw error;
  }

  const payload = {roomId: String(room._id), groupImage: nextImage};
  for (const memberId of room.participants) io?.to(String(memberId)).emit('groupImageChanged', payload);
  return payload;
};

export const setGroupAdminService = async ({roomId, userId, memberId, isAdmin, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  if (typeof memberId !== 'string' || !memberId.trim() || typeof isAdmin !== 'boolean') {
    throw Object.assign(new Error('Thành viên hoặc quyền quản trị không hợp lệ'), {status: 400});
  }
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  if (String(room.createdBy) !== String(userId)) {
    throw Object.assign(new Error('Chỉ trưởng nhóm mới có thể cấp hoặc thu hồi quyền quản trị'), {status: 403});
  }
  if (!room.participants.some(id => String(id) === String(memberId))) {
    throw Object.assign(new Error('Tài khoản này không thuộc nhóm'), {status: 404});
  }
  if (String(memberId) === String(room.createdBy)) {
    throw Object.assign(new Error('Trưởng nhóm không cần cấp quyền quản trị riêng'), {status: 409});
  }

  const admins = new Set((room.admins || []).map(String));
  if (isAdmin) admins.add(String(memberId));
  else admins.delete(String(memberId));
  room.admins = [...admins];
  await room.save();

  const payload = {roomId: String(room._id), memberId: String(memberId), isAdmin, admins: room.admins.map(String)};
  for (const participantId of room.participants) io?.to(String(participantId)).emit('groupAdminChanged', payload);
  return payload;
};

export const transferGroupOwnershipService = async ({roomId, userId, newOwnerId, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  if (typeof newOwnerId !== 'string' || !newOwnerId.trim()) throw Object.assign(new Error('Tài khoản trưởng nhóm mới không hợp lệ'), {status: 400});
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});
  if (String(room.createdBy) !== String(userId)) throw Object.assign(new Error('Chỉ trưởng nhóm hiện tại mới có thể chuyển quyền'), {status: 403});
  if (String(room.createdBy) === String(newOwnerId) || !room.participants.some(id => String(id) === String(newOwnerId))) {
    throw Object.assign(new Error('Trưởng nhóm mới phải là thành viên khác trong nhóm'), {status: 400});
  }

  room.createdBy = newOwnerId;
  room.admins = (room.admins || []).filter(id => String(id) !== String(newOwnerId) && String(id) !== String(userId));
  await room.save();
  const payload = {roomId: String(room._id), createdBy: String(room.createdBy), previousOwner: String(userId)};
  for (const memberId of room.participants) io?.to(String(memberId)).emit('groupOwnerChanged', payload);
  for (const memberId of room.participants) io?.to(String(memberId)).emit('groupAdminChanged', {roomId: String(room._id), memberId: String(newOwnerId), isAdmin: false, admins: room.admins.map(String)});
  return payload;
};

export const leaveGroupService = async ({roomId, userId, newOwnerId, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  const room = await Room.findOne({_id: roomId, type: 'group', participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy nhóm hoặc bạn không phải thành viên'), {status: 404});

  const wasOwner = String(room.createdBy) === String(userId);
  if (wasOwner) {
    const successorId = typeof newOwnerId === 'string' ? newOwnerId.trim() : '';
    if (!successorId || successorId === String(userId) || !room.participants.some(id => String(id) === successorId)) {
      throw Object.assign(new Error('Hãy chọn một thành viên khác trong nhóm làm trưởng nhóm mới'), {status: 400});
    }
    room.createdBy = successorId;
    room.admins = (room.admins || []).filter(id => String(id) !== successorId && String(id) !== String(userId));
  }

  room.participants = room.participants.filter(id => String(id) !== String(userId));
  room.admins = (room.admins || []).filter(id => String(id) !== String(userId));
  await room.save();
  for (const socket of io?.sockets?.sockets?.values?.() || []) {
    if (String(socket.userId) === String(userId)) socket.leave(room._id.toString());
  }
  const payload = {
    roomId: String(room._id),
    participants: room.participants.map(String),
    removed: String(userId),
    ...(wasOwner ? {createdBy: String(room.createdBy), previousOwner: String(userId)} : {}),
  };
  if (wasOwner) io?.to(room._id.toString()).emit('groupOwnerChanged', payload);
  io?.to(room._id.toString()).emit('groupMembersUpdated', payload);
  io?.to(String(userId)).emit('groupRemoved', {roomId: String(room._id), roomName: room.name});
  return {roomId: String(room._id), name: room.name, ...(wasOwner ? {createdBy: String(room.createdBy)} : {})};
};

export const getRoomPreferenceService = async (roomId, userId) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  const room = await Room.exists({_id: roomId, participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy phòng chat hoặc bạn không phải thành viên'), {status: 404});
  const preference = await ChatPreference.findOne({userId, roomId}).lean();
  const isMuted = Boolean(preference?.muted && (!preference.mutedUntil || preference.mutedUntil > new Date()));
  return {roomId: String(roomId), isMuted, mutedUntil: isMuted ? preference?.mutedUntil ?? null : null, isPinned: Boolean(preference?.pinned), isHidden: Boolean(preference?.hidden)};
};

export const deleteConversationForMeService = async ({roomId, userId, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Cuộc trò chuyện không hợp lệ'), {status: 400});
  const room = await Room.findOne({_id: roomId, participants: userId, deletedAt: null}).select('_id participants isCompanyGroup companyGroupKey').lean();
  if (!room) throw Object.assign(new Error('Không tìm thấy cuộc trò chuyện'), {status: 404});
  await assertRoomInOneCompany(room, userId);
  if (room.isCompanyGroup || room.companyGroupKey) {
    throw Object.assign(new Error('Nhóm công ty mặc định luôn được giữ trong danh sách.'), {status: 409});
  }
  const deletedForMeAt = new Date();
  await ChatPreference.findOneAndUpdate(
    {userId, roomId},
    {$set: {deletedForMe: true, deletedForMeAt}},
    {new: true, upsert: true, setDefaultsOnInsert: true},
  );
  const payload = {roomId: String(roomId), userId: String(userId), deletedForMeAt};
  io?.to(String(userId)).emit('chatConversationDeleted', payload);
  return {success: true, roomId: String(roomId), deletedForMeAt};
};

export const setRoomHiddenService = async ({roomId, userId, hidden, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId) || typeof hidden !== 'boolean') throw Object.assign(new Error('Dữ liệu ẩn trò chuyện không hợp lệ'), {status: 400});
  if (!await Room.exists({_id: roomId, participants: userId, deletedAt: null})) throw Object.assign(new Error('Không tìm thấy cuộc trò chuyện'), {status: 404});
  if (hidden && !await User.exists({lv001: userId, hiddenChatPinHash: {$exists: true, $ne: null}})) {
    throw Object.assign(new Error('Hãy tạo mã khóa trò chuyện ẩn trước'), {status: 409});
  }
  const preference = await ChatPreference.findOneAndUpdate(
    {userId, roomId},
    {$set: {hidden}},
    {new: true, upsert: true, setDefaultsOnInsert: true},
  ).lean();
  const isMuted = Boolean(preference.muted && (!preference.mutedUntil || preference.mutedUntil > new Date()));
  const payload = {roomId: String(roomId), isHidden: Boolean(preference.hidden), isPinned: Boolean(preference.pinned), isMuted, mutedUntil: isMuted ? preference.mutedUntil ?? null : null};
  if (hidden && io?.sockets?.sockets) {
    for (const socket of io.sockets.sockets.values()) {
      if (String(socket.userId || socket.context?.userId || '') !== String(userId)) continue;
      await socket.leave(String(roomId));
      const timers = socket.data?.hiddenRoomExpiryTimers;
      const timer = timers?.get(String(roomId));
      if (timer) clearTimeout(timer);
      timers?.delete(String(roomId));
      socket.emit('hiddenChatAccessRevoked', {roomId: String(roomId)});
    }
  }
  io?.to(String(userId)).emit('chatPreferenceChanged', payload);
  return payload;
};

export const getMyHiddenRoomIdsService = async userId => {
  const roomIds = await ChatPreference.find({userId, hidden: true}).distinct('roomId');
  const currentUser = await User.findOne({lv001: userId}).select('companyDatabase').lean();
  if (!currentUser?.companyDatabase) return [];
  const companyUserIds = await User.find({companyDatabase: currentUser.companyDatabase, chatApiDomain: expectedChatApiDomain()}).distinct('lv001');
  const companyIdSet = new Set(companyUserIds.map(String));
  const rooms = await Room.find({_id: {$in: roomIds}, participants: userId, deletedAt: null}).select('_id participants').lean();
  return rooms.filter(room => (room.participants || []).every(id => companyIdSet.has(String(id)))).map(room => String(room._id));
};

export const setRoomMuteService = async ({roomId, userId, muted, mutedUntil, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) throw Object.assign(new Error('Phòng chat không hợp lệ'), {status: 400});
  if (typeof muted !== 'boolean') throw Object.assign(new Error('Trạng thái thông báo không hợp lệ'), {status: 400});
  const room = await Room.exists({_id: roomId, participants: userId, deletedAt: null});
  if (!room) throw Object.assign(new Error('Không tìm thấy phòng chat hoặc bạn không phải thành viên'), {status: 404});

  let normalizedUntil = null;
  if (muted && mutedUntil !== undefined && mutedUntil !== null) {
    normalizedUntil = new Date(mutedUntil);
    if (Number.isNaN(normalizedUntil.getTime()) || normalizedUntil <= new Date()) {
      throw Object.assign(new Error('Thời hạn tắt thông báo không hợp lệ'), {status: 400});
    }
  }
  const preference = await ChatPreference.findOneAndUpdate(
    {userId, roomId},
    {$set: {muted, mutedUntil: muted ? normalizedUntil : null}},
    {new: true, upsert: true, setDefaultsOnInsert: true},
  ).lean();
  const isMuted = Boolean(preference.muted && (!preference.mutedUntil || preference.mutedUntil > new Date()));
  const payload = {roomId: String(roomId), isMuted, mutedUntil: isMuted ? preference.mutedUntil ?? null : null, isPinned: Boolean(preference.pinned), isHidden: Boolean(preference.hidden)};
  io?.to(String(userId)).emit('chatPreferenceChanged', payload);
  return payload;
};

export const setRoomPinService = async ({roomId, userId, pinned, io}) => {
  if (!mongoose.Types.ObjectId.isValid(roomId) || typeof pinned !== 'boolean') throw Object.assign(new Error('Dữ liệu ghim không hợp lệ'), {status: 400});
  if (!await Room.exists({_id: roomId, participants: userId, deletedAt: null})) throw Object.assign(new Error('Không tìm thấy cuộc trò chuyện'), {status: 404});
  const preference = await ChatPreference.findOneAndUpdate({userId, roomId}, {$set: {pinned}}, {new: true, upsert: true, setDefaultsOnInsert: true}).lean();
  const isMuted = Boolean(preference.muted && (!preference.mutedUntil || preference.mutedUntil > new Date()));
  const payload = {roomId: String(roomId), isPinned: Boolean(preference.pinned), isMuted, mutedUntil: isMuted ? preference.mutedUntil ?? null : null, isHidden: Boolean(preference.hidden)};
  io?.to(String(userId)).emit('chatPreferenceChanged', payload);
  return payload;
};

export const getMyRoomsService = async (userId, {hiddenOnly = false} = {}) => {
  try {
    if (!userId) throw new Error("userId là bắt buộc");
    if (!hiddenOnly) {
      try {
        await ensureCompanyGroupForUser(userId);
      } catch (error) {
        console.warn('Room Service: could not refresh the default company group', {error: error.message});
      }
    }
    const [hiddenRoomIds, deletedForMeRoomIds] = await Promise.all([
      ChatPreference.find({userId, hidden: true}).distinct('roomId'),
      ChatPreference.find({userId, deletedForMe: true}).distinct('roomId'),
    ]);
    let rooms = await Room.aggregate([
      {
        $match: {
          participants: userId,
          ...(hiddenOnly ? {_id: {$in: hiddenRoomIds}} : {_id: {$nin: [...hiddenRoomIds, ...deletedForMeRoomIds]}}),
        }
      },
      // Lọc bỏ các phòng có deletedAt chứa giá trị
      {
        $match: { deletedAt: { $eq: null } }
      },
      // Lookup tin nhắn mới nhất cho mỗi room
      {
        $lookup: {
          from: "messages",
          let: { roomId: "$_id" },
          pipeline: [
            { $match: { $expr: { $and: [
              { $eq: ["$roomId", "$$roomId"] },
              { $not: [{ $in: [userId, { $ifNull: ["$deletedFor", []] }] }] },
            ] } } },
            { $sort: { timestamp: -1 } },
            { $limit: 1 }
          ],
          as: "lastMessage"
        }
      },
      // Rã mảng lastMessage và thêm trường hasLastMessage
      {
        $unwind: {
          path: "$lastMessage",
          preserveNullAndEmptyArrays: true // Giữ các phòng không có tin nhắn
        }
      },
      // Lookup user gửi tin nhắn cuối cùng
      {
        $lookup: {
          from: "users",
          localField: "lastMessage.userId",
          foreignField: "lv001",
          pipeline: [
            { $project: { name: 1, _id: 0 } }
          ],
          as: "lastMessageSender"
        }
      },
      {
        $addFields: {
          "lastMessage.name": {
            $arrayElemAt: ["$lastMessageSender.name", 0]
          },
          hasLastMessage: {
            $cond: [{ $ifNull: ["$lastMessage", false] }, 1, 0]
          },
          lastMessageTime: {
            $ifNull: ["$lastMessage.timestamp", {$ifNull: ["$lastActivityAt", "$createdAt"]}]
          }
        }
      },
      // Sắp xếp: ưu tiên phòng có lastMessage, sau đó theo lastMessageTime
      {
        $sort: { hasLastMessage: -1, lastMessageTime: -1 }
      }
    ]);

    const currentUser = await User.findOne({lv001: userId}).select('companyDatabase').lean();
    const companyIds = currentUser?.companyDatabase
      ? await User.find({companyDatabase: currentUser.companyDatabase, chatApiDomain: expectedChatApiDomain()}).distinct('lv001')
      : [userId];
    const companyIdSet = new Set([...companyIds.map(String), String(userId)]);
    rooms = rooms.filter(room => (room.participants || []).every(id => companyIdSet.has(String(id))));

    // Fetch preferences, unread counts, and direct-chat profiles in parallel.
    const roomIds = rooms.map(room => room._id);
    const directUserIds = [...new Set(rooms
      .filter(room => room.type === 'one-to-one')
      .flatMap(room => room.participants.filter(id => id !== userId)))];
    const [preferences, unreadRows, directUsers] = await Promise.all([
      ChatPreference.find({userId, roomId: {$in: roomIds}}).lean(),
      Message.aggregate([
        {
          $match: {
            roomId: {$in: roomIds},
            deletedAt: null,
            deletedFor: {$ne: userId},
            readBy: {$ne: userId},
            userId: {$ne: userId},
            $or: [
              {pendingDeliveryTo: {$exists: false}},
              {pendingDeliveryTo: {$size: 0}},
            ],
          },
        },
        {$group: {_id: '$roomId', count: {$sum: 1}}},
      ]),
      directUserIds.length
        ? User.find({lv001: {$in: directUserIds}}).select('avatar name lv001').lean()
        : Promise.resolve([]),
    ]);
    const preferenceByRoom = new Map(preferences.map(item => [String(item.roomId), item]));
    const unreadCountByRoom = new Map(unreadRows.map(item => [String(item._id), item.count]));
    const directUserById = new Map(directUsers.map(user => [user.lv001, user]));

    for (const room of rooms) {
      const preference = preferenceByRoom.get(String(room._id));
      room.isMuted = Boolean(preference?.muted && (!preference.mutedUntil || preference.mutedUntil > new Date()));
      room.mutedUntil = room.isMuted ? preference?.mutedUntil ?? null : null;
      room.isPinned = Boolean(preference?.pinned);
      room.isHidden = Boolean(preference?.hidden);
      room.unreadCount = unreadCountByRoom.get(String(room._id)) || 0;

      if (room.type === 'one-to-one') {
        const otherUserId = room.participants.find(id => id !== userId);
        if (otherUserId) {
          const otherUser = directUserById.get(otherUserId);
          room.user = otherUser ? {
            lv001: otherUser.lv001,
            name: otherUser.name,
            avatar: otherUser.avatar
          } : null;
        } else {
          room.user = null;
        }
      } else if (room.type === 'group') {
        room.groupImage = room.groupImage || null;
      }
    }

    return rooms;
  } catch (error) {
    console.error(
      `Room Service: Error fetching rooms for user ${userId}`,
      { error: error.message }
    );
    throw new Error(`Lỗi lấy danh sách phòng: ${error.message}`);
  }
};

export const getMyGroupsService = async (userId) => {
  try {
    if (!userId) throw new Error("userId là bắt buộc");
    try {
      await ensureCompanyGroupForUser(userId);
    } catch (error) {
      console.warn('Room Service: could not refresh the default company group', {error: error.message});
    }
    const [hiddenRoomIds, deletedForMeRoomIds] = await Promise.all([
      ChatPreference.find({userId, hidden: true}).distinct('roomId'),
      ChatPreference.find({userId, deletedForMe: true}).distinct('roomId'),
    ]);

    const rooms = await Room.find({
      participants: userId,
      type: "group",
      _id: {$nin: [...hiddenRoomIds, ...deletedForMeRoomIds]},
      deletedAt: null,
    });

    const currentUser = await User.findOne({lv001: userId}).select('companyDatabase').lean();
    const companyIds = currentUser?.companyDatabase
      ? await User.find({companyDatabase: currentUser.companyDatabase, chatApiDomain: expectedChatApiDomain()}).distinct('lv001')
      : [userId];
    const companyIdSet = new Set([...companyIds.map(String), String(userId)]);
    const internalRooms = rooms.filter(room => (room.participants || []).every(id => companyIdSet.has(String(id))));

    if (internalRooms.length === 0) return [];

    const roomIds = internalRooms.map(r => r._id);

    // Lấy tin nhắn cuối cùng cho mỗi room
    const messages = await Message.aggregate([
      { $match: { roomId: { $in: roomIds } } },
      { $sort: { timestamp: -1 } },
      {
        $group: {
          _id: "$roomId",
          lastMessage: { $first: "$$ROOT" }
        }
      }
    ]);

    // Lấy thông tin user gửi tin nhắn
    const userIds = messages.map(m => m.lastMessage.userId);
    const users = await User.find({ lv001: { $in: userIds } }).select("lv001 name avatar");
    const userMap = new Map(users.map(u => [u.lv001, u]));

    // Ghép dữ liệu
    const result = internalRooms.map(r => {
      const msg = messages.find(m => m._id.toString() === r._id.toString());
      let lastMessage = null;

      if (msg) {
        const sender = userMap.get(msg.lastMessage.userId);
        lastMessage = {
          content: msg.lastMessage.content,
          type: msg.lastMessage.type,
          createdAt: msg.lastMessage.timestamp,
          userId: msg.lastMessage.userId,
          senderName: sender?.name || msg.lastMessage.userId,
        };
      }

      return {
        ...r.toObject(),
        lastMessageTime: msg?.lastMessage?.timestamp || r.createdAt,
        lastMessage
      };
    });

    // Sort mới nhất lên đầu
    result.sort((a, b) => new Date(b.lastMessageTime) - new Date(a.lastMessageTime));

    return result;
  } catch (error) {
    console.error(`Room Service: Error fetching groups for user ${userId}`, { error: error.message });
    throw new Error(`Lỗi lấy danh sách nhóm: ${error.message}`);
  }
};

export const getAllRoomsService = async () => {
  try {
    const rooms = await Room.aggregate([
      // Lọc bỏ các phòng có deletedAt chứa giá trị
      {
        $match: { deletedAt: { $eq: null } }
      },
      // Lookup tin nhắn mới nhất cho mỗi room
      {
        $lookup: {
          from: "messages",
          let: { roomId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$roomId", "$$roomId"] } } },
            { $sort: { timestamp: -1 } },
            { $limit: 1 }
          ],
          as: "lastMessage"
        }
      },
      // Rã mảng lastMessage và thêm trường hasLastMessage
      {
        $unwind: {
          path: "$lastMessage",
          preserveNullAndEmptyArrays: true // Giữ các phòng không có tin nhắn
        }
      },
      // Chỉ lấy phòng có ít nhất 1 tin nhắn hoặc type là group
      {
        $match: {
          $or: [
            { lastMessage: { $ne: null } },
            { type: "group" }
          ]
        }
      },
      // Lookup user gửi tin nhắn cuối cùng
      {
        $lookup: {
          from: "users",
          localField: "lastMessage.userId",
          foreignField: "lv001",
          pipeline: [
            { $project: { name: 1, _id: 0 } }
          ],
          as: "lastMessageSender"
        }
      },
      {
        $addFields: {
          "lastMessage.name": {
            $arrayElemAt: ["$lastMessageSender.name", 0]
          },
          hasLastMessage: {
            $cond: [{ $ifNull: ["$lastMessage", false] }, 1, 0]
          },
          lastMessageTime: {
            $ifNull: ["$lastMessage.timestamp", "$createdAt"]
          }
        }
      },
      // Sắp xếp: ưu tiên phòng có lastMessage, sau đó theo lastMessageTime
      {
        $sort: { hasLastMessage: -1, lastMessageTime: -1 }
      }
    ]);

    // Thêm thông tin user/group cho từng phòng
    for (const room of rooms) {
      if (room.type === 'one-to-one') {
        const users = await User.find({ lv001: { $in: room.participants } }).select('avatar name lv001');
        room.users = users.map(u => ({
          lv001: u.lv001,
          name: u.name,
          avatar: u.avatar
        }));
      } else if (room.type === 'group') {
        room.groupImage = room.groupImage || null;
      }
    }

    return rooms;
  } catch (error) {
    console.error(
      `Room Service: Error fetching all rooms`,
      { error: error.message }
    );
    throw new Error(`Lỗi lấy danh sách phòng: ${error.message}`);
  }
};

export const deleteRoomService = async (roomId, userId) => {
  try {
    if (!roomId) throw new Error("roomId là bắt buộc");
    const room = await Room.findById(roomId);
    if (!room) throw new Error("Phòng không tồn tại");
    if (room.isCompanyGroup || room.companyGroupKey) {
      throw Object.assign(new Error('Nhóm công ty mặc định không thể bị xóa.'), {status: 409});
    }

    const byUser = await User.findOne({ lv001: userId });

    // Nếu người dùng không phải admin và không phải người tạo nhóm thì không được xoá
    if (room.type === 'group' && byUser.lv001 !== room.createdBy && !(byUser.role === 'admin')) {
      throw new Error("Bạn không có quyền xoá phòng này");
    }

    // Update room thêm thuộc tính deletedAt
    room.deletedAt = new Date();
    // Lưu id người xoá
    room.deletedBy = byUser.lv001;
    await room.save();
    return { message: "Xóa phòng thành công", room: room.toObject() };
  } catch (error) {
    console.error(
      `Room Service: Error deleting room ${roomId}`,
      { error: error.message }
    );
    throw new Error(`Lỗi xóa phòng: ${error.message}`);
  }
};
