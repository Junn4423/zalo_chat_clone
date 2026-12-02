import test from 'node:test';
import assert from 'node:assert/strict';
import Message from '../models/Message.js';
import Room from '../models/Room.js';
import User from '../models/User.js';
import DeviceFirstMessageMetadata from '../models/DeviceFirstMessageMetadata.js';
import {deleteMessageService} from '../services/chat.service.js';

const makeRoom = id => ({_id: id, participants: ['sync-user'], deletedAt: null});
const entitledUser = {
  lv001: 'sync-user',
  companyDatabase: 'sync-company',
  chatApiDomain: process.env.CHAT_PUBLIC_API_BASE_URL || 'https://login.sof.com.vn/mobilechat-api',
};

test('delete-for-me on a persisted message does not mutate account-wide server state or broadcast', async () => {
  const saved = {
    _id: '507f1f77bcf86cd799439011',
    roomId: '507f1f77bcf86cd799439012',
    userId: 'sync-user',
    deletedFor: [],
    save: async () => { throw new Error('delete-for-me must not save'); },
  };
  const originalFindById = Message.findById;
  const originalRoomFindOne = Room.findOne;
  const originalUserFind = User.find;
  let broadcasts = 0;
  Message.findById = async () => saved;
  Room.findOne = async () => makeRoom(saved.roomId);
  User.find = () => ({select: () => ({lean: async () => [entitledUser]})});
  const io = {to: () => ({emit: () => { broadcasts += 1; }})};

  try {
    const result = await deleteMessageService({
      messageId: saved._id,
      roomId: saved.roomId,
      userId: 'sync-user',
      scope: 'me',
      io,
    });
    assert.equal(result.deviceLocalOnly, true);
    assert.deepEqual(saved.deletedFor, []);
    assert.equal(broadcasts, 0);
  } finally {
    Message.findById = originalFindById;
    Room.findOne = originalRoomFindOne;
    User.find = originalUserFind;
  }
});

test('delete-for-me on a device-first message does not mark the server relay metadata', async () => {
  const originalFindById = Message.findById;
  const originalRoomFindOne = Room.findOne;
  const originalUserFind = User.find;
  const originalMetadataFindById = DeviceFirstMessageMetadata.findById;
  let broadcasts = 0;
  Message.findById = async () => null;
  Room.findOne = async () => makeRoom('507f1f77bcf86cd799439012');
  User.find = () => ({select: () => ({lean: async () => [entitledUser]})});
  DeviceFirstMessageMetadata.findById = () => ({lean: async () => null});
  const io = {to: () => ({emit: () => { broadcasts += 1; }})};

  try {
    const result = await deleteMessageService({
      messageId: '507f1f77bcf86cd799439011',
      roomId: '507f1f77bcf86cd799439012',
      userId: 'sync-user',
      scope: 'me',
      io,
    });
    assert.equal(result.deviceLocalOnly, true);
    assert.equal(broadcasts, 0);
  } finally {
    Message.findById = originalFindById;
    Room.findOne = originalRoomFindOne;
    User.find = originalUserFind;
    DeviceFirstMessageMetadata.findById = originalMetadataFindById;
  }
});
