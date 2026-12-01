import express from 'express';
import {updateLiveLocation, stopLiveLocation} from '../controllers/chat.controller.js';
import { getLatestMessage, getMessages, searchMessages, getMessageContext, getSharedItems, sendMessages, uploadFile, markAsRead, markAllAsRead, getUnreadCount, editMessage, deleteMessage, toggleMessageReaction, forwardMessage, getGroupPins, pinGroupMessage, unpinGroupMessage, getGroupPoll, voteGroupPoll, addGroupPollOption, closeGroupPoll } from '../controllers/chat.controller.js';
import { protect } from '../../middleware/auth.middleware.js';
import {requireCompanyRoomAccess} from '../../middleware/companyRoomAccess.middleware.js';
import {requireHiddenRoomAccess} from '../../services/hiddenChatAccess.js';

const router = express.Router();
router.use(protect, requireCompanyRoomAccess);

router.get('/get', requireHiddenRoomAccess, getMessages);
router.get('/get-latest', requireHiddenRoomAccess, getLatestMessage);
router.get('/search', requireHiddenRoomAccess, searchMessages);
router.get('/context', requireHiddenRoomAccess, getMessageContext);
router.get('/shared', requireHiddenRoomAccess, getSharedItems);
router.post('/send', requireHiddenRoomAccess, sendMessages);
router.post('/upload', requireHiddenRoomAccess, uploadFile);
router.put('/message/:messageId', requireHiddenRoomAccess, editMessage);
router.delete('/message/:messageId', requireHiddenRoomAccess, deleteMessage);
router.post('/message/:messageId/reactions', requireHiddenRoomAccess, toggleMessageReaction);
router.post('/message/:messageId/forward', requireHiddenRoomAccess, forwardMessage);
router.get('/group/:roomId/pins', requireHiddenRoomAccess, getGroupPins);
router.post('/group/:roomId/pins/:messageId', requireHiddenRoomAccess, pinGroupMessage);
router.delete('/group/:roomId/pins/:messageId', requireHiddenRoomAccess, unpinGroupMessage);
router.get('/room/:roomId/pins', requireHiddenRoomAccess, getGroupPins);
router.post('/room/:roomId/pins/:messageId', requireHiddenRoomAccess, pinGroupMessage);
router.delete('/room/:roomId/pins/:messageId', requireHiddenRoomAccess, unpinGroupMessage);
router.get('/group/:roomId/polls/:messageId', requireHiddenRoomAccess, getGroupPoll);
router.post('/group/:roomId/polls/:messageId/votes', requireHiddenRoomAccess, voteGroupPoll);
router.post('/group/:roomId/polls/:messageId/options', requireHiddenRoomAccess, addGroupPollOption);
router.post('/group/:roomId/polls/:messageId/close', requireHiddenRoomAccess, closeGroupPoll);
router.put('/live-location/:sessionId', requireHiddenRoomAccess, updateLiveLocation);
router.post('/live-location/:sessionId/stop', requireHiddenRoomAccess, stopLiveLocation);

// Routes cho read receipt
router.put('/read/:messageId', requireHiddenRoomAccess, markAsRead); // Đánh dấu 1 tin nhắn đã đọc
router.put('/read-all/:roomId', requireHiddenRoomAccess, markAllAsRead); // Đánh dấu tất cả tin nhắn trong room đã đọc
router.get('/unread-count/:roomId', requireHiddenRoomAccess, getUnreadCount); // Lấy số tin nhắn chưa đọc

export default router;
