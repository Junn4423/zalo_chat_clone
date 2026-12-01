import express from 'express';
import {
  getNhanVien,
  getNhanVienId,
  getOnlineUsersList,
  getAllUsersWithStatus,
  getUserOnlineStatus,
  updateUserOnlineStatus,
  cleanupOfflineUsers,
  getPrivacySettings,
  updatePrivacySettings,
  getBlockedUsers,
  blockUser,
  unblockUser,
  getHiddenChatPinStatus,
  setHiddenChatPin,
  unlockHiddenChats,
  cancelHiddenChats,
  updateUserAvatar
} from '../controllers/user.controller.js';
import { protect } from '../../middleware/auth.middleware.js';
import multer from 'multer';
import {registerPushToken, unregisterPushToken} from '../controllers/push.controller.js';

const avatarUpload = multer({storage: multer.memoryStorage(), limits: {fileSize: 1024 * 1024}});

const router = express.Router();

// Existing routes
router.get('/privacy', protect, getPrivacySettings);
router.put('/privacy', protect, updatePrivacySettings);
router.get('/privacy/blocked', protect, getBlockedUsers);
router.post('/privacy/blocked', protect, blockUser);
router.delete('/privacy/blocked/:username', protect, unblockUser);
router.get('/hidden-chat/pin', protect, getHiddenChatPinStatus);
router.put('/hidden-chat/pin', protect, setHiddenChatPin);
router.post('/hidden-chat/unlock', protect, unlockHiddenChats);
router.post('/hidden-chat/cancel', protect, cancelHiddenChats);
router.get('/nhan-vien', protect, getNhanVien);
router.post('/nhan-vien-id', protect, getNhanVienId);
router.post('/avatar', protect, avatarUpload.single('image'), updateUserAvatar);
router.post('/push-token', protect, registerPushToken);
router.delete('/push-token', protect, unregisterPushToken);

// Online status management routes
router.get('/online', protect, getOnlineUsersList);
router.get('/all-with-status', protect, getAllUsersWithStatus);
router.get('/status/:userId', protect, getUserOnlineStatus);
router.put('/status/:userId', protect, updateUserOnlineStatus);

// Cleanup management (Admin only)
router.post('/cleanup-offline', protect, cleanupOfflineUsers);

export default router;
