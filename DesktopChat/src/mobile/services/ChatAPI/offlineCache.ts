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
  /** Conversations dismissed from this device's list. Never replicated to peers. */
  locallyDeletedRoomIds?: string[];
};

const userKey = (username: string) => encodeURIComponent(username);
const snapshotKey = (username: string) => `conversations:${userKey(username)}`;
const roomIndexKey = (username: string) => `rooms:${userKey(username)}`;
const roomMessagesKey = (username: string, roomId: string) =>
  `messages:${userKey(username)}:${encodeURIComponent(roomId)}`;
const localUnreadKey = (username: string) => `local-unread:${userKey(username)}`;
const localReadKey = (username: string) => `local-read:${userKey(username)}`;
const locallyHiddenMessagesKey = (username: string, roomId: string) =>
  `locally-hidden-messages:${userKey(username)}:${encodeURIComponent(roomId)}`;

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

export function dismissConversationOnThisDevice(username: string, roomId: string) {
  if (!username || !roomId) return;
  const snapshot = loadConversationSnapshot(username) || {
    users: [], conversationUsers: [], lastMessages: {}, groupChats: [], roomIds: {}, unreadCounts: {}, hiddenRoomIds: [],
  };
  snapshot.locallyDeletedRoomIds = [...new Set([...(snapshot.locallyDeletedRoomIds || []), String(roomId)])];
  saveConversationSnapshot(username, snapshot);
}

export function restoreConversationOnThisDevice(username: string, roomId: string) {
  if (!username || !roomId) return;
  const snapshot = loadConversationSnapshot(username);
  if (!snapshot) return;
  snapshot.locallyDeletedRoomIds = (snapshot.locallyDeletedRoomIds || []).filter(id => String(id) !== String(roomId));
  saveConversationSnapshot(username, snapshot);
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

export function hideMessageOnThisDevice(username: string, roomId: string, messageId: string) {
  if (!username || !roomId || !messageId) return;
  try {
    const key = locallyHiddenMessagesKey(username, roomId);
    const raw = cache.getString(key);
    const hiddenIds: string[] = raw ? JSON.parse(raw) : [];
    cache.set(key, JSON.stringify([...new Set([...hiddenIds.map(String), String(messageId)])]));
  } catch (error) {
    console.warn('Unable to hide message on this device', error);
  }
}

/** Restore a message hidden on this device when a peer replica supplies it during sync. */
export function restoreMessageFromPeerSync(username: string, roomId: string, messageId: string) {
  if (!username || !roomId || !messageId) return false;
  try {
    const key = locallyHiddenMessagesKey(username, roomId);
    const raw = cache.getString(key);
    const hiddenIds: string[] = raw ? JSON.parse(raw) : [];
    const next = hiddenIds.map(String).filter(id => id !== String(messageId));
    if (next.length === hiddenIds.length) return false;
    if (next.length) cache.set(key, JSON.stringify(next));
    else cache.delete(key);
    return true;
  } catch (error) {
    console.warn('Unable to restore a peer-synced message on this device', error);
    return false;
  }
}

export function isMessageHiddenOnThisDevice(username: string, roomId: string, messageId: string) {
  if (!username || !roomId || !messageId) return false;
  try {
    const raw = cache.getString(locallyHiddenMessagesKey(username, roomId));
    const hiddenIds: string[] = raw ? JSON.parse(raw) : [];
    return hiddenIds.some(id => String(id) === String(messageId));
  } catch {
    return false;
  }
}

export function filterMessagesHiddenOnThisDevice(username: string, roomId: string, messages: any[]) {
  if (!username || !roomId || !Array.isArray(messages)) return Array.isArray(messages) ? messages : [];
  try {
    const raw = cache.getString(locallyHiddenMessagesKey(username, roomId));
    const hiddenIds = new Set<string>(raw ? JSON.parse(raw).map(String) : []);
    return messages.filter(message => !hiddenIds.has(String(message?._id || message?.clientMessageId || '')));
  } catch {
    return messages;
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

const stableMessageId = (message: any) => String(message?._id || message?.clientMessageId || '');

function mergeAttachment(local: any, remote: any): any {
  if (!local) return remote;
  if (!remote) return local;
  const localWins = (new Date(local.updatedAt || local.editedAt || 0).getTime() || 0)
    >= (new Date(remote.updatedAt || remote.editedAt || 0).getTime() || 0);
  const winner = localWins ? local : remote;
  const other = localWins ? remote : local;
  const merged = {...other, ...winner};
  if (!merged.localUri && (local.localUri || remote.localUri)) merged.localUri = local.localUri || remote.localUri;
  if (Array.isArray(local.images) || Array.isArray(remote.images)) {
    const byUrl = new Map<string, any>();
    for (const image of [...(local.images || []), ...(remote.images || [])]) {
      const key = String(image?.fileUrl || image?.transferId || image?.fileName || '');
      if (!key) continue;
      byUrl.set(key, mergeAttachment(byUrl.get(key), image));
    }
    merged.images = [...byUrl.values()];
  }
  return merged;
}

function mergeMessage(local: any, remote: any): any {
  if (!local) return remote;
  if (!remote) return local;
  const localTime = new Date(local.updatedAt || local.editedAt || local.createdAt || local.timestamp || 0).getTime() || 0;
  const remoteTime = new Date(remote.updatedAt || remote.editedAt || remote.createdAt || remote.timestamp || 0).getTime() || 0;
  const winner = remoteTime > localTime ? remote : local;
  const other = winner === local ? remote : local;
  const merged = {...other, ...winner};
  merged._id = String(local._id || remote._id || stableMessageId(local) || stableMessageId(remote));
  if (local.fileMeta || remote.fileMeta) merged.fileMeta = mergeAttachment(local.fileMeta, remote.fileMeta);
  // Preserve deletion and delivery metadata from either replica while keeping the newest content.
  if (local.deletedAt || remote.deletedAt) {
    const deleted = [local, remote].filter(item => item.deletedAt)
      .sort((a, b) => (new Date(b.deletedAt).getTime() || 0) - (new Date(a.deletedAt).getTime() || 0))[0];
    merged.deletedAt = deleted.deletedAt;
    merged.deletedBy = deleted.deletedBy || merged.deletedBy;
    // A recall is a permanent tombstone. Never let an older replica restore
    // text, poll data, location, reactions, or attachment content.
    merged.content = '';
    merged.fileMeta = undefined;
    merged.location = undefined;
    merged.poll = undefined;
    merged.reactions = [];
  }
  merged.pendingDeliveryTo = [...new Set([...(local.pendingDeliveryTo || []), ...(remote.pendingDeliveryTo || [])].map(String))];
  return merged;
}

/** Add messages from another device without deleting messages already cached here. */
export function mergeRoomMessages(username: string, roomId: string, incoming: any[]) {
  const merged = new Map<string, any>();
  for (const message of [...loadRoomMessages(username, roomId), ...(Array.isArray(incoming) ? incoming : [])]) {
    const id = stableMessageId(message);
    if (!id) continue;
    const normalized = message?._id ? message : {...message, _id: id};
    merged.set(id, mergeMessage(merged.get(id), normalized));
  }
  saveRoomMessages(username, roomId, [...merged.values()]);
  return loadRoomMessages(username, roomId);
}

export function updateCachedMediaLocalUri(username: string, fileUrl: string, localUri: string) {
  if (!username || !fileUrl || !localUri) return;
  for (const roomId of loadCachedRoomIds(username)) {
    const messages = loadRoomMessages(username, roomId);
    let changed = false;
    const next = messages.map(message => {
      const meta = message?.fileMeta;
      if (!meta) return message;
      let nextMeta = meta;
      if (String(meta.fileUrl || '') === fileUrl && meta.localUri !== localUri) {
        nextMeta = {...nextMeta, localUri};
        changed = true;
      }
      if (Array.isArray(meta.images)) {
        const images = meta.images.map((image: any) => {
          if (String(image?.fileUrl || '') !== fileUrl || image.localUri === localUri) return image;
          changed = true;
          return {...image, localUri};
        });
        if (images !== meta.images) nextMeta = {...nextMeta, images};
      }
      return changed ? {...message, fileMeta: nextMeta} : message;
    });
    if (changed) saveRoomMessages(username, roomId, next);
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

export function removeCachedRoomMessage(username: string, roomId: string, messageId: string) {
  if (!username || !roomId || !messageId) return;
  try {
    const messages = loadRoomMessages(username, roomId).filter(message => String(message?._id || '') !== String(messageId));
    cache.set(roomMessagesKey(username, roomId), JSON.stringify(messages));
  } catch (error) {
    console.warn('Unable to remove deleted message from local cache', error);
  }
}

export function clearRoomFromOfflineCache(username: string, roomId: string) {
  if (!username || !roomId) return;
  try {
    cache.delete(roomMessagesKey(username, roomId));
    cache.delete(locallyHiddenMessagesKey(username, roomId));
    const rawIndex = cache.getString(roomIndexKey(username));
    const roomIds: string[] = rawIndex ? JSON.parse(rawIndex) : [];
    cache.set(roomIndexKey(username), JSON.stringify(roomIds.filter(id => String(id) !== String(roomId))));

    const unreadKey = localUnreadKey(username);
    const unreadRaw = cache.getString(unreadKey);
    const unread: Record<string, string[]> = unreadRaw ? JSON.parse(unreadRaw) : {};
    delete unread[roomId];
    cache.set(unreadKey, JSON.stringify(unread));

    const readKey = localReadKey(username);
    const readRaw = cache.getString(readKey);
    const read: Record<string, string[]> = readRaw ? JSON.parse(readRaw) : {};
    delete read[roomId];
    cache.set(readKey, JSON.stringify(read));

    const snapshot = loadConversationSnapshot(username);
    if (!snapshot) return;
    const directUserIds = new Set(snapshot.conversationUsers
      .filter(room => String(room.roomId || room._id) === String(roomId))
      .map(room => String(room.userId || '')));
    snapshot.conversationUsers = snapshot.conversationUsers.filter(room => String(room.roomId || room._id) !== String(roomId));
    snapshot.groupChats = snapshot.groupChats.filter(room => String(room._id) !== String(roomId));
    snapshot.roomIds = Object.fromEntries(Object.entries(snapshot.roomIds).filter(([, id]) => String(id) !== String(roomId)));
    snapshot.lastMessages = Object.fromEntries(Object.entries(snapshot.lastMessages).filter(([userId]) => !directUserIds.has(String(userId))));
    snapshot.unreadCounts = Object.fromEntries(Object.entries(snapshot.unreadCounts || {}).filter(([id]) => String(id) !== String(roomId)));
    snapshot.hiddenRoomIds = (snapshot.hiddenRoomIds || []).filter(id => String(id) !== String(roomId));
    saveConversationSnapshot(username, snapshot);
  } catch (error) {
    console.warn('Unable to clear deleted conversation cache', error);
  }
}

export function clearUserOfflineCache(username: string) {
  try {
    const rawIndex = cache.getString(roomIndexKey(username));
    const roomIds: string[] = rawIndex ? JSON.parse(rawIndex) : [];
    roomIds.forEach(roomId => {
      cache.delete(roomMessagesKey(username, roomId));
      cache.delete(locallyHiddenMessagesKey(username, roomId));
    });
    cache.delete(roomIndexKey(username));
    cache.delete(snapshotKey(username));
    cache.delete(localUnreadKey(username));
    cache.delete(localReadKey(username));
  } catch (error) {
    console.warn('Unable to clear offline chat cache', error);
  }
}
