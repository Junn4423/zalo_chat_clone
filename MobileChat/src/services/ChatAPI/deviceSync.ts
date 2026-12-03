import {MMKV} from 'react-native-mmkv';
import {Platform} from 'react-native';
import type {Socket} from 'socket.io-client';
import {getToken} from '../../auth/utils/storage';
import constants from '../../contents/Api_URL';
import client from '../client';
import {
  loadCachedRoomIds,
  loadConversationSnapshot,
  loadRoomMessages,
  mergeRoomMessages,
  restoreMessageFromPeerSync,
  saveConversationSnapshot,
  updateCachedMediaLocalUri,
} from './offlineCache';
import {
  cacheMessageMedia,
  getLocalMediaFileInfo,
  LOCAL_FILE_CHUNK_BYTES,
  readLocalMediaChunk,
  rememberLocalMedia,
  writeIncomingMediaChunk,
} from './localMedia';

export type SyncDevice = {socketId: string; deviceId: string; label: string; platform: string; connectedAt: number};
export type IncomingDeviceSync = {sessionId: string; from: SyncDevice; expiresAt: number};
export type DeviceSyncState = {
  visible: boolean;
  devices: SyncDevice[];
  incoming: IncomingDeviceSync | null;
  status: string;
  progress: number;
  sentMessages: number;
  receivedMessages: number;
  error: string;
  activeSessionId: string;
};

const storage = new MMKV({id: 'mobilechat-device-sync-v1'});
const listeners = new Set<(state: DeviceSyncState) => void>();
const runningSessions = new Set<string>();
const state: DeviceSyncState = {visible: false, devices: [], incoming: null, status: '', progress: 0, sentMessages: 0, receivedMessages: 0, error: '', activeSessionId: ''};
const MAX_MESSAGES_PER_BATCH = 40;
const MAX_SYNC_FILE_BYTES = 100 * 1024 * 1024;
const HISTORY_PAGE_SIZE = 100;

function updateState(patch: Partial<DeviceSyncState>) {
  Object.assign(state, patch);
  listeners.forEach(listener => listener({...state, devices: [...state.devices]}));
}

export function subscribeDeviceSync(listener: (state: DeviceSyncState) => void) {
  listeners.add(listener);
  listener({...state, devices: [...state.devices]});
  return () => { listeners.delete(listener); };
}

export function openDeviceSync() {
  updateState({visible: true, error: '', status: 'Đang tìm thiết bị đã đăng nhập...', progress: 0});
  void refreshDeviceList();
}

export function closeDeviceSync() {
  if (state.activeSessionId) return;
  updateState({visible: false, incoming: null, status: '', error: ''});
}

function getLocalDeviceId() {
  let id = storage.getString('device-id');
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
    storage.set('device-id', id);
  }
  return id;
}

let activeSocket: Socket | null = null;
let activeAccountId = '';
let importMessage: ((roomId: string, message: any) => void) | undefined;

function emitWithAck<T = any>(socket: Socket, event: string, payload?: any, timeoutMs = 30_000): Promise<T> {
  return new Promise(resolve => {
    socket.timeout(timeoutMs).emit(event, payload, (error: Error | null, result: T) => {
      resolve(error ? ({success: false, error: error.message} as T) : result);
    });
  });
}

export async function refreshDeviceList() {
  const socket = activeSocket;
  if (!socket?.connected) {
    updateState({devices: [], status: 'Thiết bị cần kết nối mạng để đồng bộ.', error: ''});
    return [];
  }
  const result: any = await new Promise(resolve => {
    socket.timeout(8000).emit('deviceSync:list', (error: Error | null, value: any) => {
      resolve(error ? {success: false, error: error.message} : value);
    });
  });
  if (!result?.success) {
    updateState({
      devices: [],
      status: 'Không lấy được danh sách thiết bị đang trực tuyến.',
      error: result?.error || 'Máy chủ không phản hồi yêu cầu tìm thiết bị.',
    });
    return [];
  }
  const devices = Array.isArray(result.devices) ? result.devices as SyncDevice[] : [];
  updateState({error: ''});
  updateState({devices, status: devices.length ? 'Chọn thiết bị đang mở SOF CHAT để đồng bộ.' : 'Chưa thấy thiết bị SOF CHAT nào khác đang trực tuyến.'});
  return devices;
}

export async function requestDeviceSync(device: SyncDevice) {
  const socket = activeSocket;
  if (!socket?.connected) return updateState({error: 'Thiết bị hiện chưa kết nối mạng.'});
  updateState({status: `Đang gửi yêu cầu tới ${device.label}...`, progress: 0, sentMessages: 0, receivedMessages: 0, error: ''});
  let target = device;
  let result: any = await emitWithAck(socket, 'deviceSync:request', {targetSocketId: target.socketId}, 10_000);
  const normalizedError = String(result?.error || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!result?.success && /khong con truc tuyen|khong con online|not online|offline/.test(normalizedError)) {
    // Socket.IO IDs change on reconnect. Refresh once and retry against the
    // same physical device using its persistent deviceId.
    const devices = await refreshDeviceList();
    const refreshed = devices.find(item => item.deviceId && item.deviceId === device.deviceId);
    if (refreshed) {
      target = refreshed;
      updateState({status: `Thiết bị đã kết nối lại, đang gửi lại yêu cầu tới ${target.label}...`, error: ''});
      result = await emitWithAck(socket, 'deviceSync:request', {targetSocketId: target.socketId}, 10_000);
    }
  }
  if (!result?.success) updateState({error: result?.error || 'Không gửi được yêu cầu đồng bộ.'});
  else updateState({status: `Đã gửi yêu cầu tới ${target.label}. Chấp nhận trên thiết bị đó để tiếp tục.`});
}

export async function respondToDeviceSync(accept: boolean) {
  const socket = activeSocket;
  const incoming = state.incoming;
  if (!socket?.connected || !incoming) return;
  const result: any = await emitWithAck(socket, 'deviceSync:respond', {sessionId: incoming.sessionId, accept}, 10_000);
  if (!result?.success) updateState({error: result?.error || 'Yêu cầu đồng bộ đã hết hạn.', incoming: null});
  else if (!accept) updateState({incoming: null, status: 'Đã từ chối yêu cầu đồng bộ.'});
}

function attachments(message: any) {
  const meta = message?.fileMeta;
  if (!meta) return [];
  return Array.isArray(meta.images) && meta.images.length ? meta.images : [meta];
}

function stripLocalUris(message: any) {
  const fileMeta = message?.fileMeta;
  if (!fileMeta) return {...message};
  const strip = (item: any) => {
    const {localUri: _localUri, ...copy} = item || {};
    return copy;
  };
  return {...message, fileMeta: {
    ...strip(fileMeta),
    ...(Array.isArray(fileMeta.images) ? {images: fileMeta.images.map(strip)} : {}),
  }};
}

function stripLocalUrisDeep(value: any): any {
  if (Array.isArray(value)) return value.map(stripLocalUrisDeep);
  if (!value || typeof value !== 'object') return value;
  const result: Record<string, any> = {};
  Object.entries(value).forEach(([key, item]) => {
    if (key === 'localUri') return;
    result[key] = stripLocalUrisDeep(item);
  });
  return result;
}

function stableRows(accountId: string) {
  const rows: Array<{roomId: string; message: any}> = [];
  for (const roomId of loadCachedRoomIds(accountId)) {
    for (const message of loadRoomMessages(accountId, roomId)) {
      const id = String(message?._id || message?.clientMessageId || '');
      if (!id) continue;
      // Keep local URIs while preparing the sender's media index. They are
      // stripped only from the message payload sent to the other device.
      rows.push({roomId, message: {...message, roomId}});
    }
  }
  return rows;
}

function knownRoomIds(accountId: string) {
  const snapshot = loadConversationSnapshot(accountId);
  const values = [
    ...loadCachedRoomIds(accountId),
    ...Object.values(snapshot?.roomIds || {}).map(String),
    ...(snapshot?.hiddenRoomIds || []).map(String),
    ...(snapshot?.conversationUsers || []).map((room: any) => String(room?.roomId || room?._id || '')),
    ...(snapshot?.groupChats || []).map((room: any) => String(room?._id || room?.roomId || '')),
  ];
  return [...new Set(values.map(String).filter(Boolean))];
}

async function loadFullRoomHistory(accountId: string, roomId: string) {
  const localMessages = loadRoomMessages(accountId, roomId);
  const merged = new Map<string, any>();
  localMessages.forEach(message => {
    const id = String(message?._id || message?.clientMessageId || '');
    if (id) merged.set(id, message);
  });

  let before = '';
  for (let page = 0; page < 10_000; page += 1) {
    const response = await client.get(`${constants.API_BASE_URL}/chat/get`, {
      params: {roomId, limit: HISTORY_PAGE_SIZE, page: 1, ...(before ? {before} : {})},
    });
    const data = response.data;
    const messages = Array.isArray(data?.messages) ? data.messages : [];
    messages.forEach((message: any) => {
      const id = String(message?._id || message?.clientMessageId || '');
      if (id) merged.set(id, {...merged.get(id), ...message, roomId});
    });
    mergeRoomMessages(accountId, roomId, messages.map((message: any) => ({...message, roomId})));

    if (!data?.hasMore) return merged.size;
    const nextBefore = String(messages[0]?._id || '');
    if (!nextBefore || nextBefore === before) {
      throw new Error(`Không lấy tiếp được lịch sử đầy đủ của cuộc trò chuyện ${roomId}.`);
    }
    before = nextBefore;
  }
  throw new Error(`Lịch sử cuộc trò chuyện ${roomId} vượt quá giới hạn đồng bộ an toàn.`);
}

function rememberEmbeddedMedia(accountId: string, message: any) {
  attachments(message).forEach((item: any) => {
    const url = String(item?.fileUrl || '');
    const localUri = String(item?.localUri || '');
    if (url && localUri) rememberLocalMedia(accountId, url, localUri);
  });
}

function mergeSnapshot(accountId: string, incoming: any) {
  if (!incoming || typeof incoming !== 'object') return;
  const current = loadConversationSnapshot(accountId) || {
    users: [], conversationUsers: [], lastMessages: {}, groupChats: [], roomIds: {}, unreadCounts: {}, hiddenRoomIds: [],
  };
  const union = (left: any[], right: any[], keyOf: (item: any) => string) => {
    const map = new Map<string, any>();
    [...left, ...right].forEach(item => {
      const key = keyOf(item);
      if (key) map.set(key, {...map.get(key), ...item});
    });
    return [...map.values()];
  };
  const mergeLastMessages = (left: Record<string, any>, right: Record<string, any>) => {
    const keys = new Set([...Object.keys(left || {}), ...Object.keys(right || {})]);
    return Object.fromEntries([...keys].map(key => {
      const local = left?.[key];
      const remote = right?.[key];
      if (!local) return [key, remote];
      if (!remote) return [key, local];
      const localTime = new Date(local.updatedAt || local.editedAt || local.createdAt || local.timestamp || 0).getTime() || 0;
      const remoteTime = new Date(remote.updatedAt || remote.editedAt || remote.createdAt || remote.timestamp || 0).getTime() || 0;
      const winner = remoteTime >= localTime ? remote : local;
      const other = winner === local ? remote : local;
      const merged = {...other, ...winner};
      const tombstone = [local, remote].filter(item => item?.deletedAt)
        .sort((a, b) => (new Date(b.deletedAt).getTime() || 0) - (new Date(a.deletedAt).getTime() || 0))[0];
      if (tombstone) {
        merged.content = '';
        merged.fileMeta = undefined;
        merged.location = undefined;
        merged.poll = undefined;
        merged.reactions = [];
        merged.deletedAt = tombstone.deletedAt;
        merged.deletedBy = tombstone.deletedBy || merged.deletedBy;
      }
      return [key, merged];
    }));
  };
  saveConversationSnapshot(accountId, {
    ...current,
    ...incoming,
    users: union(current.users || [], incoming.users || [], item => String(item.userId || item.username || item.lv001 || item._id || '')),
    conversationUsers: union(current.conversationUsers || [], incoming.conversationUsers || [], item => String(item.roomId || item._id || item.userId || '')),
    groupChats: union(current.groupChats || [], incoming.groupChats || [], item => String(item._id || item.roomId || '')),
    lastMessages: mergeLastMessages(current.lastMessages || {}, incoming.lastMessages || {}),
    roomIds: {...(current.roomIds || {}), ...(incoming.roomIds || {})},
    unreadCounts: Object.fromEntries(Object.entries({...(current.unreadCounts || {}), ...(incoming.unreadCounts || {})})
      .map(([roomId, count]) => [roomId, Math.max(Number((current.unreadCounts || {})[roomId] || 0), Number((incoming.unreadCounts || {})[roomId] || 0))])),
    hiddenRoomIds: [...new Set([...(current.hiddenRoomIds || []), ...(incoming.hiddenRoomIds || [])].map(String))],
    // A dismissed conversation is a per-device UI preference. Never replace
    // or merge it from the peer's snapshot during account device sync.
    locallyDeletedRoomIds: [...new Set((current.locallyDeletedRoomIds || []).map(String))],
  });
}

async function sendPayload(socket: Socket, event: string, payload: any) {
  const result: any = await emitWithAck(socket, event, payload);
  if (!result?.success) throw new Error(result?.error || 'Thiết bị nhận chưa phản hồi.');
  return result;
}

async function transferLocalMedia(socket: Socket, sessionId: string, accountId: string, requestedUrls: Set<string>, filesByUrl: Map<string, any>, report: (value: number, status: string) => void) {
  const files = [...requestedUrls].map(url => filesByUrl.get(url)).filter(Boolean);
  let completed = 0;
  let skipped = Math.max(0, requestedUrls.size - files.length);
  for (const attachment of files) {
    const originalUrl = String(attachment.fileUrl || '');
    const info = await getLocalMediaFileInfo(accountId, originalUrl);
    if (!info) { skipped += 1; continue; }
    if (!Number.isSafeInteger(info.size) || info.size < 0) throw new Error(`Không xác định được kích thước file ${attachment.fileName || ''}.`);
    if (info.size > MAX_SYNC_FILE_BYTES) throw new Error(`File ${attachment.fileName || ''} vượt giới hạn chat hiện tại 100 MB.`);
    const transferId = `sync-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const syncFileUrl = `mobilechat-file://${transferId}`;
    const chunkCount = Math.max(1, Math.ceil(info.size / LOCAL_FILE_CHUNK_BYTES));
    for (let index = 0, position = 0; index < chunkCount; index += 1, position += LOCAL_FILE_CHUNK_BYTES) {
      const {chunk} = await readLocalMediaChunk(accountId, originalUrl, position, LOCAL_FILE_CHUNK_BYTES);
      await sendPayload(socket, 'deviceSync:mediaChunk', {
        sessionId,
        transferId,
        fileUrl: syncFileUrl,
        originalFileUrl: originalUrl,
        fileName: String(attachment.fileName || 'attachment'),
        fileType: String(attachment.fileType || 'application/octet-stream'),
        fileSize: info.size,
        index,
        chunk,
        isLast: index === chunkCount - 1,
      });
    }
    completed += 1;
    report(Math.round((completed / Math.max(1, files.length)) * 100), `Đã chuyển ${completed}/${files.length} file`);
  }
  return {completed, skipped};
}

async function runSyncSession(socket: Socket, sessionId: string, accountId: string) {
  if (runningSessions.has(sessionId)) return;
  runningSessions.add(sessionId);
  updateState({activeSessionId: sessionId, visible: true, progress: 0, sentMessages: 0, receivedMessages: 0, error: '', status: 'Đang gộp danh sách hội thoại...'});
  try {
    const snapshot = loadConversationSnapshot(accountId);
    if (snapshot) {
      const sharedSnapshot = {...snapshot};
      delete sharedSnapshot.locallyDeletedRoomIds;
      await sendPayload(socket, 'deviceSync:snapshot', {sessionId, snapshot: stripLocalUrisDeep(sharedSnapshot)});
    }

    const rooms = knownRoomIds(accountId);
    for (let index = 0; index < rooms.length; index += 1) {
      const roomId = rooms[index];
      updateState({
        progress: rooms.length ? Math.round((index / rooms.length) * 18) : 18,
        status: `Đang tải lịch sử ${index + 1}/${rooms.length} cuộc trò chuyện...`,
      });
      await loadFullRoomHistory(accountId, roomId);
    }

    const token = await getToken() || undefined;
    const cachedRows = stableRows(accountId);
    const rows: Array<{roomId: string; message: any}> = [];
    let prepared = 0;
    const prepareRow = async (row: {roomId: string; message: any}) => {
      const local = await cacheMessageMedia(accountId, row.message, token);
      rememberEmbeddedMedia(accountId, local);
      mergeRoomMessages(accountId, row.roomId, [local]);
      return {roomId: row.roomId, message: stripLocalUris({...local, roomId: row.roomId})};
    };
    const workers = Array.from({length: Math.min(4, cachedRows.length)}, async () => {
      while (prepared < cachedRows.length) {
        const index = prepared++;
        rows[index] = await prepareRow(cachedRows[index]);
      }
    });
    await Promise.all(workers);

    const filesByUrl = new Map<string, any>();
    rows.forEach(({message}) => attachments(message).forEach((item: any) => {
      const url = String(item?.fileUrl || '');
      if (url) filesByUrl.set(url, item);
    }));
    const requestedMedia = new Set<string>();
    const batchCount = Math.ceil(rows.length / MAX_MESSAGES_PER_BATCH);
    for (let start = 0; start < rows.length; start += MAX_MESSAGES_PER_BATCH) {
      const batch = rows.slice(start, start + MAX_MESSAGES_PER_BATCH);
      updateState({progress: 18 + (batchCount ? Math.round((start / rows.length) * 47) : 47), status: `Đang đồng bộ tin nhắn ${start + 1}–${Math.min(rows.length, start + batch.length)} trên ${rows.length}...`});
      const result: any = await sendPayload(socket, 'deviceSync:messageBatch', {sessionId, messages: batch});
      updateState({sentMessages: state.sentMessages + batch.length});
      (Array.isArray(result.missingMedia) ? result.missingMedia : []).forEach((url: string) => requestedMedia.add(String(url)));
    }

    const mediaResult = await transferLocalMedia(socket, sessionId, accountId, requestedMedia, filesByUrl, (progress, status) => {
      updateState({progress: 65 + Math.round(progress * 0.34), status});
    });
    if (mediaResult.skipped) throw new Error(`Đồng bộ chưa hoàn tất: ${mediaResult.skipped} file không có bản cục bộ trên thiết bị gửi.`);
    updateState({progress: 100, status: `Thiết bị này đã gửi xong ${rows.length} tin nhắn, ${mediaResult.completed} file${mediaResult.skipped ? `; ${mediaResult.skipped} file không có bản cục bộ hoặc vượt giới hạn` : ''}. Đang chờ thiết bị kia hoàn tất...`});
    socket.emit('deviceSync:finished', {sessionId});
  } catch (error: any) {
    const message = error?.message || 'Đồng bộ bị gián đoạn.';
    updateState({error: message, status: 'Đồng bộ chưa hoàn tất.'});
    socket.emit('deviceSync:end', {sessionId, reason: 'error'});
    updateState({activeSessionId: ''});
  } finally {
    runningSessions.delete(sessionId);
  }
}

export function attachDeviceSyncSocket(
  socket: Socket,
  accountId: string,
  onImportedMessage?: (roomId: string, message: any) => void,
  onImportedMediaReady?: (roomId: string, messageId: string) => void,
) {
  activeSocket = socket;
  activeAccountId = accountId;
  importMessage = onImportedMessage;
  const register = () => {
    socket.emit('deviceSync:register', {
      deviceId: getLocalDeviceId(),
      label: Platform.OS === 'web' ? 'SOF CHAT Desktop' : 'SOF CHAT Mobile',
      platform: Platform.OS,
    });
  };
  socket.on('connect', register);
  if (socket.connected) register();
  socket.on('deviceSync:incoming', (request: IncomingDeviceSync) => {
    updateState({visible: true, incoming: request, status: `${request.from.label} muốn đồng bộ dữ liệu chat với thiết bị này.`, error: ''});
  });
  socket.on('deviceSync:declined', () => updateState({status: 'Thiết bị kia đã từ chối yêu cầu đồng bộ.', activeSessionId: ''}));
  socket.on('deviceSync:started', (data: any) => {
    updateState({incoming: null, visible: true, activeSessionId: String(data.sessionId), status: 'Hai thiết bị đã kết nối. Đang bắt đầu đồng bộ...'});
    void runSyncSession(socket, String(data.sessionId), accountId);
  });
  socket.on('deviceSync:ended', (data: any) => {
    if (String(data?.sessionId || '') !== state.activeSessionId) return;
    updateState({activeSessionId: '', incoming: null, status: data.reason === 'finished' ? 'Đồng bộ hai chiều đã hoàn tất.' : 'Kết nối đồng bộ đã kết thúc.'});
  });
  socket.on('deviceSync:snapshot', (payload: any, acknowledge: (result: any) => void) => {
    try { mergeSnapshot(accountId, payload?.snapshot); acknowledge?.({success: true}); }
    catch (error: any) { acknowledge?.({success: false, error: error?.message || 'Không gộp được danh sách hội thoại.'}); }
  });
  socket.on('deviceSync:messageBatch', async (payload: any, acknowledge: (result: any) => void) => {
    try {
      const byRoom = new Map<string, any[]>();
      for (const row of Array.isArray(payload?.messages) ? payload.messages : []) {
        const roomId = String(row?.roomId || row?.message?.roomId || '');
        const message = row?.message;
        const stableId = String(message?._id || message?.clientMessageId || '');
        if (!roomId || !stableId) continue;
        const list = byRoom.get(roomId) || [];
        list.push({...message, _id: message._id || stableId, roomId});
        byRoom.set(roomId, list);
      }
      const missingMedia = new Set<string>();
      for (const [roomId, messages] of byRoom) {
        mergeRoomMessages(accountId, roomId, messages);
        const savedById = new Map(loadRoomMessages(accountId, roomId).map(message => [String(message?._id || message?.clientMessageId || ''), message]));
        const savedIds = new Set(savedById.keys());
        if (messages.some(message => !savedIds.has(String(message._id || message.clientMessageId || '')))) {
          throw new Error('Không đủ dung lượng cục bộ để lưu tin nhắn đã đồng bộ.');
        }
        for (const message of messages) {
          const canonicalMessage = savedById.get(String(message._id || message.clientMessageId || '')) || message;
          // A peer copy supersedes this device's local hide marker. This makes
          // "delete for me" recoverable from another signed-in device.
          restoreMessageFromPeerSync(accountId, roomId, String(canonicalMessage._id || canonicalMessage.clientMessageId || ''));
          importMessage?.(roomId, canonicalMessage);
          for (const attachment of attachments(canonicalMessage)) {
            const url = String(attachment?.fileUrl || '');
            if (!url) continue;
            const existing = await getLocalMediaFileInfo(accountId, url);
            if (!existing) missingMedia.add(url);
          }
        }
      }
      const receivedCount = [...byRoom.values()].reduce((total, messages) => total + messages.length, 0);
      if (receivedCount) updateState({receivedMessages: state.receivedMessages + receivedCount});
      acknowledge?.({success: true, missingMedia: [...missingMedia]});
    } catch (error: any) { acknowledge?.({success: false, error: error?.message || 'Không gộp được tin nhắn.'}); }
  });
  socket.on('deviceSync:mediaChunk', async (payload: any, acknowledge: (result: any) => void) => {
    try {
      const transfer = await writeIncomingMediaChunk(accountId, payload);
      if (transfer.complete && transfer.localUri) {
        const originalUrl = String(payload.originalFileUrl || '');
        rememberLocalMedia(accountId, originalUrl, transfer.localUri);
        updateCachedMediaLocalUri(accountId, originalUrl, transfer.localUri);
        for (const roomId of loadCachedRoomIds(accountId)) {
          for (const message of loadRoomMessages(accountId, roomId)) {
            if (attachments(message).some((item: any) => String(item?.fileUrl || '') === originalUrl)) {
              const messageId = String(message?._id || message?.clientMessageId || '');
              if (messageId) onImportedMediaReady?.(roomId, messageId);
            }
          }
        }
      }
      acknowledge?.({success: true, complete: transfer.complete});
    } catch (error: any) { acknowledge?.({success: false, error: error?.message || 'Không lưu được file trên thiết bị.'}); }
  });
  socket.on('deviceSync:peerFinished', () => updateState({status: 'Thiết bị còn lại đã hoàn tất đồng bộ.'}));
}

export function detachDeviceSyncSocket(socket?: Socket) {
  if (socket && activeSocket !== socket) return;
  activeSocket = null;
  activeAccountId = '';
  importMessage = undefined;
  runningSessions.clear();
  updateState({visible: false, devices: [], incoming: null, status: '', progress: 0, sentMessages: 0, receivedMessages: 0, error: '', activeSessionId: ''});
}
