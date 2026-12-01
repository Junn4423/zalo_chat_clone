import {MMKV} from 'react-native-mmkv';

const cache = new MMKV({id: 'mobilechat-offline-cache-v1'});

export type ConversationSnapshot = {
  users: any[];
  conversationUsers: any[];
  lastMessages: Record<string, any>;
  groupChats: any[];
  roomIds: Record<string, string>;
  unreadCounts?: Record<string, number>;
  hiddenRoomIds?: string[];
};

const userKey = (username: string) => encodeURIComponent(username);
const snapshotKey = (username: string) => `conversations:${userKey(username)}`;
const roomIndexKey = (username: string) => `rooms:${userKey(username)}`;
const roomMessagesKey = (username: string, roomId: string) =>
  `messages:${userKey(username)}:${encodeURIComponent(roomId)}`;
const localUnreadKey = (username: string) => `local-unread:${userKey(username)}`;
const localReadKey = (username: string) => `local-read:${userKey(username)}`;

export function loadConversationSnapshot(username: string): ConversationSnapshot | null {
  try {
    const value = cache.getString(snapshotKey(username));
    return value ? JSON.parse(value) as ConversationSnapshot : null;
  } catch {
    return null;
  }
}

export function saveConversationSnapshot(username: string, snapshot: ConversationSnapshot) {
  try {
    cache.set(snapshotKey(username), JSON.stringify(snapshot));
  } catch (error) {
    console.warn('Unable to save offline chat list', error);
  }
}

export function loadRoomMessages(username: string, roomId: string): any[] {
  try {
    const value = cache.getString(roomMessagesKey(username, roomId));
    const messages = value ? JSON.parse(value) : [];
    return Array.isArray(messages) ? messages : [];
  } catch {
    return [];
  }
}

export function loadCachedRoomIds(username: string): string[] {
  if (!username) return [];
  try {
    const raw = cache.getString(roomIndexKey(username));
    const roomIds = raw ? JSON.parse(raw) : [];
    return Array.isArray(roomIds) ? roomIds.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function saveRoomMessages(username: string, roomId: string, incoming: any[]) {
  try {
    const cachedRaw = cache.getString(roomMessagesKey(username, roomId));
    const cached: any[] = cachedRaw ? JSON.parse(cachedRaw) : [];
    const previousById = new Map<string, any>();
    cached.forEach(message => { if (message?._id) previousById.set(String(message._id), message); });
    const byId = new Map<string, any>();
    incoming.forEach(message => {
      if (!message?._id) return;
      const previous = previousById.get(String(message._id));
      const next = {...message};
      if (previous?.fileMeta && next.fileMeta) {
        const sameFile = previous.fileMeta.fileUrl && previous.fileMeta.fileUrl === next.fileMeta.fileUrl;
        if (sameFile && previous.fileMeta.localUri && !next.fileMeta.localUri) {
          next.fileMeta = {...next.fileMeta, localUri: previous.fileMeta.localUri};
        }
        if (Array.isArray(previous.fileMeta.images) && Array.isArray(next.fileMeta.images)) {
          const localByUrl = new Map(previous.fileMeta.images.map((image: any) => [String(image.fileUrl || ''), image.localUri]));
          next.fileMeta = {...next.fileMeta, images: next.fileMeta.images.map((image: any) => ({
            ...image,
            ...(!image.localUri && image.fileUrl && localByUrl.get(String(image.fileUrl)) ? {localUri: localByUrl.get(String(image.fileUrl))} : {}),
          }))};
        }
      }
      byId.set(String(message._id), next);
    });
    const messages = [...byId.values()]
      .sort((left, right) => {
        const leftTime = new Date(left.createdAt ?? left.timestamp ?? 0).getTime() || 0;
        const rightTime = new Date(right.createdAt ?? right.timestamp ?? 0).getTime() || 0;
        return leftTime - rightTime || String(left._id).localeCompare(String(right._id));
      });
    cache.set(roomMessagesKey(username, roomId), JSON.stringify(messages));

    const indexKey = roomIndexKey(username);
    const rawIndex = cache.getString(indexKey);
    const index: string[] = rawIndex ? JSON.parse(rawIndex) : [];
    const nextIndex = [...index.filter(id => id !== roomId), roomId];
    cache.set(indexKey, JSON.stringify(nextIndex));
  } catch (error) {
    console.warn('Unable to save offline chat messages', error);
  }
}

export function addLocalUnreadMessage(username: string, roomId: string, messageId: string) {
  if (!username || !roomId || !messageId) return false;
  try {
    const key = localUnreadKey(username);
    const raw = cache.getString(key);
    const unread: Record<string, string[]> = raw ? JSON.parse(raw) : {};
    const readRaw = cache.getString(localReadKey(username));
    const read: Record<string, string[]> = readRaw ? JSON.parse(readRaw) : {};
    if (Array.isArray(read[roomId]) && read[roomId].includes(messageId)) return false;
    const current = Array.isArray(unread[roomId]) ? unread[roomId] : [];
    if (current.includes(messageId)) return false;
    unread[roomId] = [...current, messageId];
    cache.set(key, JSON.stringify(unread));
    return true;
  } catch (error) {
    console.warn('Unable to save local unread message', error);
    return false;
  }
}

export function countLocalUnreadMessages(username: string, roomId: string) {
  if (!username || !roomId) return 0;
  try {
    const raw = cache.getString(localUnreadKey(username));
    const unread: Record<string, string[]> = raw ? JSON.parse(raw) : {};
    return Array.isArray(unread[roomId]) ? unread[roomId].length : 0;
  } catch {
    return 0;
  }
}

export function markLocalRoomRead(username: string, roomId: string) {
  if (!username || !roomId) return;
  try {
    const key = localUnreadKey(username);
    const raw = cache.getString(key);
    const unread: Record<string, string[]> = raw ? JSON.parse(raw) : {};
    const messageIds = Array.isArray(unread[roomId]) ? unread[roomId] : [];
    if (messageIds.length) {
      const readKey = localReadKey(username);
      const readRaw = cache.getString(readKey);
      const read: Record<string, string[]> = readRaw ? JSON.parse(readRaw) : {};
      read[roomId] = [...new Set([...(read[roomId] || []), ...messageIds])].slice(-500);
      cache.set(readKey, JSON.stringify(read));
    }
    if (!(roomId in unread)) return;
    delete unread[roomId];
    cache.set(key, JSON.stringify(unread));
  } catch (error) {
    console.warn('Unable to clear local unread messages', error);
  }
}

export function markLocalMessageRead(username: string, roomId: string, messageId: string) {
  if (!username || !roomId || !messageId) return;
  try {
    const readKey = localReadKey(username);
    const readRaw = cache.getString(readKey);
    const read: Record<string, string[]> = readRaw ? JSON.parse(readRaw) : {};
    read[roomId] = [...new Set([...(read[roomId] || []), messageId])].slice(-500);
    cache.set(readKey, JSON.stringify(read));

    const unreadKey = localUnreadKey(username);
    const unreadRaw = cache.getString(unreadKey);
    const unread: Record<string, string[]> = unreadRaw ? JSON.parse(unreadRaw) : {};
    if (Array.isArray(unread[roomId])) {
      unread[roomId] = unread[roomId].filter(id => id !== messageId);
      if (!unread[roomId].length) delete unread[roomId];
      cache.set(unreadKey, JSON.stringify(unread));
    }
  } catch (error) {
    console.warn('Unable to mark local message as read', error);
  }
}

export function clearUserOfflineCache(username: string) {
  try {
    const rawIndex = cache.getString(roomIndexKey(username));
    const roomIds: string[] = rawIndex ? JSON.parse(rawIndex) : [];
    roomIds.forEach(roomId => cache.delete(roomMessagesKey(username, roomId)));
    cache.delete(roomIndexKey(username));
    cache.delete(snapshotKey(username));
    cache.delete(localUnreadKey(username));
    cache.delete(localReadKey(username));
  } catch (error) {
    console.warn('Unable to clear offline chat cache', error);
  }
}
