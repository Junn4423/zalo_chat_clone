import Room from '../models/Room.js';
import User from '../models/User.js';
import ChatPreference from '../models/ChatPreference.js';
import {syncCouchAccountDirectory} from './couchAuth.service.js';
import {expectedChatApiDomain} from './chatEntitlement.service.js';

export const COMPANY_GROUP_NAME = 'Nhóm công ty';
export const COMPANY_GROUP_DESCRIPTION = 'Đây là nhóm mặc định được hệ thống tạo dành cho các tài khoản thuộc cùng công ty.';

const DIRECTORY_REFRESH_MS = 60_000;
let directorySyncedAt = 0;
let directorySyncPromise = null;
let lastDirectorySyncResult = null;

async function refreshCompanyDirectory() {
  if (directorySyncPromise) return directorySyncPromise;
  if (Date.now() - directorySyncedAt < DIRECTORY_REFRESH_MS) return lastDirectorySyncResult;

  directorySyncPromise = syncCouchAccountDirectory()
    .then(result => {
      directorySyncedAt = Date.now();
      lastDirectorySyncResult = result;
      return result;
    })
    .finally(() => { directorySyncPromise = null; });
  return directorySyncPromise;
}

export const syncCompanyAccountDirectory = refreshCompanyDirectory;

export const normalizeCompanyDatabase = value => String(value || '').trim();

export const companyGroupParticipants = (userIds, currentUserId) => [...new Set(
  [...(userIds || []).map(value => String(value || '').trim()), String(currentUserId || '').trim()]
    .filter(Boolean),
)].sort((left, right) => left.localeCompare(right));

export async function ensureCompanyGroupForUser(userId, {companyDatabase: trustedCompanyDatabase} = {}) {
  const currentId = String(userId || '').trim();
  if (!currentId) return null;

  await refreshCompanyDirectory();
  let user = await User.findOne({lv001: currentId})
    .select('lv001 couchDbDatabase companyDatabase companyDatabaseSyncedAt')
    .lean();
  if (!user) return null;

  const trustedDatabase = normalizeCompanyDatabase(trustedCompanyDatabase);
  if (trustedDatabase && trustedDatabase !== normalizeCompanyDatabase(user.companyDatabase)) {
    await User.updateOne({lv001: currentId}, {$set: {companyDatabase: trustedDatabase, companyDatabaseSyncedAt: new Date()}});
    user = {...user, companyDatabase: trustedDatabase};
  }

  const companyDatabase = normalizeCompanyDatabase(user?.companyDatabase);
  if (!companyDatabase) return null;

  const companyUsers = await User.find({companyDatabase, chatApiDomain: expectedChatApiDomain()}).select('lv001').lean();
  const participants = companyGroupParticipants(companyUsers.map(item => item.lv001), currentId);
  const update = {
    $set: {
      type: 'group',
      name: COMPANY_GROUP_NAME,
      description: COMPANY_GROUP_DESCRIPTION,
      isCompanyGroup: true,
      companyGroupKey: companyDatabase,
      companyDatabase,
      participants,
    },
    $setOnInsert: {
      createdBy: currentId,
      createdAt: new Date(),
    },
  };

  let companyGroup;
  try {
    companyGroup = await Room.findOneAndUpdate(
      {companyGroupKey: companyDatabase},
      update,
      {new: true, upsert: true, setDefaultsOnInsert: true},
    ).lean();
  } catch (error) {
    if (error?.code !== 11000) throw error;
    companyGroup = await Room.findOne({companyGroupKey: companyDatabase}).lean();
  }

  // The system-owned company room must always remain visible after legacy delete actions.
  if (companyGroup?._id) {
    await ChatPreference.updateOne(
      {userId: currentId, roomId: companyGroup._id, deletedForMe: true},
      {$unset: {deletedForMe: 1, deletedForMeAt: 1}},
    );
  }
  return companyGroup;
}
