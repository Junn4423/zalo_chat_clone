
import express from 'express';
import { getOrCreateOneToOneRoom, createGroup, getMyRooms, getMyGroups, getAllRooms, deleteRoom, getGroupMembers, addGroupMembers, removeGroupMember, renameGroup, setGroupImage, setGroupAdmin, transferGroupOwnership, leaveGroup, getRoomPreference, deleteConversationForMe, setRoomMute, setRoomPin, setRoomHidden, getMyHiddenRooms, getMyHiddenRoomIds, createGroupInvite, joinGroupByInvite } from '../controllers/room.controller.js';
import { protect, requireRole, requireHiddenChatAccess } from '../../middleware/auth.middleware.js';
import {requireHiddenRoomAccess} from '../../services/hiddenChatAccess.js';
import {requireCompanyRoomAccess} from '../../middleware/companyRoomAccess.middleware.js';
const router = express.Router();
router.use(protect, requireCompanyRoomAccess);

router.post('/create-one-to-one', getOrCreateOneToOneRoom);
router.post('/create-group', createGroup);
router.post('/join-by-invite', joinGroupByInvite);
router.get('/my-rooms', getMyRooms);
router.get('/my-groups', getMyGroups);
router.get('/hidden-ids', getMyHiddenRoomIds);
router.get('/hidden', requireHiddenChatAccess, getMyHiddenRooms);
router.patch('/:roomId', requireHiddenRoomAccess, renameGroup);
router.put('/:roomId/image', requireHiddenRoomAccess, setGroupImage);
router.put('/:roomId/admins/:memberId', requireHiddenRoomAccess, setGroupAdmin);
router.get('/:roomId/preference', requireHiddenRoomAccess, getRoomPreference);
router.delete('/:roomId/delete-for-me', requireHiddenRoomAccess, deleteConversationForMe);
router.put('/:roomId/mute', requireHiddenRoomAccess, setRoomMute);
router.put('/:roomId/pin', requireHiddenRoomAccess, setRoomPin);
router.put('/:roomId/hidden', requireHiddenRoomAccess, setRoomHidden);
router.get('/:roomId/members', requireHiddenRoomAccess, getGroupMembers);
router.post('/:roomId/invites', requireHiddenRoomAccess, createGroupInvite);
router.post('/:roomId/members', requireHiddenRoomAccess, addGroupMembers);
router.delete('/:roomId/members/:memberId', requireHiddenRoomAccess, removeGroupMember);
router.post('/:roomId/transfer-ownership', requireHiddenRoomAccess, transferGroupOwnership);
router.delete('/:roomId/leave', requireHiddenRoomAccess, leaveGroup);
router.get('/all-rooms', requireRole('admin'), getAllRooms);
router.delete('/delete-room/:roomId', requireHiddenRoomAccess, deleteRoom);

export default router;
