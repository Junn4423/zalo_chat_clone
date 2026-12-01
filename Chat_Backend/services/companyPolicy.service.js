import User from '../models/User.js';
import {CHAT_ACCESS_DENIED_MESSAGE, hasChatEntitlement} from './chatEntitlement.service.js';

export const normalizeCompanyDatabase = value => String(value || '').trim();

export async function assertUsersInOneCompany(userIds) {
  const ids = [...new Set((userIds || []).map(value => String(value || '').trim()).filter(Boolean))];
  if (!ids.length) throw Object.assign(new Error('Company membership is required.'), {status: 403, code: 'COMPANY_ONLY'});

  const users = await User.find({lv001: {$in: ids}}).select('lv001 companyDatabase chatApiDomain').lean();
  if (users.length !== ids.length) throw Object.assign(new Error('A company account could not be found.'), {status: 404});

  if (users.some(user => !hasChatEntitlement(user.chatApiDomain))) {
    throw Object.assign(new Error(CHAT_ACCESS_DENIED_MESSAGE), {status: 403, code: 'CHAT_ACCESS_DENIED'});
  }

  const companyDatabase = normalizeCompanyDatabase(users[0].companyDatabase);
  if (!companyDatabase || users.some(user => normalizeCompanyDatabase(user.companyDatabase) !== companyDatabase)) {
    throw Object.assign(new Error('Bạn chỉ có thể sử dụng SOF CHAT với tài khoản trong cùng công ty.'), {
      status: 403,
      code: 'COMPANY_ONLY',
    });
  }
  return companyDatabase;
}

export async function assertRoomInOneCompany(room, userId) {
  const participants = Array.isArray(room?.participants) ? room.participants.map(String) : [];
  const normalizedUserId = String(userId || '').trim();
  if (!participants.includes(normalizedUserId)) {
    throw Object.assign(new Error('Bạn không có quyền truy cập phòng này.'), {status: 403, code: 'COMPANY_ONLY'});
  }
  return assertUsersInOneCompany([...participants, normalizedUserId]);
}
