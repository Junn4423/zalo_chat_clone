import {keepLocalCopy} from '@react-native-documents/picker';
import {MMKV} from 'react-native-mmkv';
import RNFS from 'react-native-fs';
import {API_ORIGIN} from '../../contents/Api_URL';

const index = new MMKV({id: 'mobilechat-local-media-v1'});
const localDirectory = `${RNFS.DocumentDirectoryPath}/MobileChatMedia`;
const MAX_CACHED_FILE_BYTES = 100 * 1024 * 1024;
const retryAfterMs = 60_000;
const pendingDownloads = new Map<string, Promise<string | null>>();
const failedAt = new Map<string, number>();
const incomingTransfers = new Map<string, {path: string; nextIndex: number; accountId: string; fileUrl: string; expectedSize: number}>();
export const LOCAL_FILE_CHUNK_BYTES = 256 * 1024;

export type AttachmentMeta = {
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  fileUrl?: string;
  localUri?: string;
  images?: AttachmentMeta[];
  [key: string]: unknown;
};

export type MediaMessage = {
  _id?: string;
  type?: string;
  fileMeta?: AttachmentMeta;
  [key: string]: unknown;
};

function hash(value: string) {
  let result = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    result = Math.imul(result ^ value.charCodeAt(i), 16777619);
  }
  return (result >>> 0).toString(16).padStart(8, '0');
}

function safeFileName(value?: string) {
  const cleaned = String(value || 'attachment')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 150);
  return cleaned || 'attachment';
}

function canonicalUrl(value: string) {
  // Custom schemes such as mobilechat-file://<transferId> identify a local file.
  // URL.pathname is empty for these host-only URLs, so path-only normalization
  // would make every local attachment share the same cache key.
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^https?:/i.test(value)) return value;
  try {
    const url = new URL(value, API_ORIGIN);
    let pathname = url.pathname;
    if (pathname.startsWith('/mobilechat-api/')) pathname = pathname.slice('/mobilechat-api'.length);
    return pathname.startsWith('/') ? pathname : `/${pathname}`;
  } catch {
    return `/${value.replace(/^\/+/, '')}`;
  }
}

function downloadUrl(value: string) {
  if (/^(file:|content:|data:)/i.test(value)) return value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.port === '5070') {
        return `${API_ORIGIN}${url.pathname}${url.search}`;
      }
      return value;
    } catch {
      return value;
    }
  }
  return `${API_ORIGIN}/${value.replace(/^\/+/, '')}`;
}

function aliasKey(accountId: string, remoteUrl: string) {
  return `media:${hash(accountId)}:${hash(canonicalUrl(remoteUrl))}`;
}

function localPath(localUri: string) {
  const path = localUri.startsWith('file://') ? localUri.slice('file://'.length) : localUri;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function getLocalMediaUri(accountId: string, remoteUrl?: string) {
  if (!remoteUrl) return undefined;
  return index.getString(aliasKey(accountId, remoteUrl)) || undefined;
}

export function rememberLocalMedia(accountId: string, remoteUrl: string, localUri: string) {
  if (!accountId || !remoteUrl || !localUri) return;
  index.set(aliasKey(accountId, remoteUrl), localUri);
}

export async function keepPickedAttachmentLocal(
  accountId: string,
  uri: string,
  fileName: string,
) {
  if (!uri || /^https?:/i.test(uri)) return uri;

  const owner = accountId || 'anonymous';
  const uniqueName = `${hash(`${owner}:${Date.now()}:${Math.random()}`)}-${safeFileName(fileName)}`;
  const accountDirectory = `${localDirectory}/${hash(owner)}/outgoing`;
  await RNFS.mkdir(accountDirectory);

  if (/^data:/i.test(uri) || /^blob:/i.test(uri)) {
    const destination = `${accountDirectory}/${uniqueName}`;
    if (/^data:/i.test(uri)) {
      const response = await fetch(uri);
      const blob = await response.blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      bytes.forEach(value => { binary += String.fromCharCode(value); });
      await RNFS.writeFile(destination, btoa(binary), 'base64');
    } else {
      await RNFS.copyFile(uri, destination);
    }
    if (!await RNFS.exists(destination)) throw new Error(`Không lưu được tệp đính kèm: ${fileName}`);
    return `file://${destination}`;
  }

  if (/^file:/i.test(uri) || uri.startsWith('/')) {
    const sourcePath = localPath(uri);
    if (sourcePath.startsWith(`${RNFS.DocumentDirectoryPath}/`)
      && await RNFS.exists(sourcePath)) {
      return `file://${sourcePath}`;
    }
    if (!await RNFS.exists(sourcePath)) {
      throw new Error(`Tệp đính kèm không còn tồn tại: ${fileName}`);
    }

    const destination = `${accountDirectory}/${uniqueName}`;
    await RNFS.copyFile(sourcePath, destination);
    if (!await RNFS.exists(destination)) {
      throw new Error(`Không lưu được tệp đính kèm: ${fileName}`);
    }
    return `file://${destination}`;
  }

  const [copy] = await keepLocalCopy({
    files: [{uri, fileName: uniqueName}],
    destination: 'documentDirectory',
  });
  if (copy?.status !== 'success') {
    throw new Error(copy?.status === 'error' ? copy.copyError : `Không lưu được tệp đính kèm: ${fileName}`);
  }
  if (!await RNFS.exists(localPath(copy.localUri))) {
    throw new Error(`Tệp đính kèm đã chọn không còn truy cập được: ${fileName}`);
  }
  return copy.localUri;
}

async function cacheRemoteAttachment(
  accountId: string,
  attachment: AttachmentMeta,
  token?: string,
): Promise<AttachmentMeta> {
  const remoteUrl = String(attachment.fileUrl || '');
  if (!remoteUrl || attachment.localUri || /^(file:|content:|data:)/i.test(remoteUrl)) return attachment;
  if (remoteUrl.startsWith('mobilechat-file://')) {
    const existing = index.getString(aliasKey(accountId, remoteUrl));
    if (existing && await RNFS.exists(localPath(existing))) return {...attachment, localUri: existing};
    return attachment;
  }
  const fileSize = Number(attachment.fileSize || 0);
  if (fileSize > MAX_CACHED_FILE_BYTES) return attachment;

  const key = aliasKey(accountId, remoteUrl);
  const existing = index.getString(key);
  if (existing && await RNFS.exists(localPath(existing))) {
    return {...attachment, localUri: existing};
  }

  const now = Date.now();
  if (now - (failedAt.get(key) || 0) < retryAfterMs) return attachment;
  const inFlight = pendingDownloads.get(key);
  if (inFlight) {
    const localUri = await inFlight;
    return localUri ? {...attachment, localUri} : attachment;
  }

  const download = (async () => {
    try {
      await RNFS.mkdir(localDirectory);
      const accountDirectory = `${localDirectory}/${hash(accountId)}`;
      await RNFS.mkdir(accountDirectory);
      const suffix = safeFileName(attachment.fileName).match(/\.[A-Za-z0-9]{1,10}$/)?.[0] || '.bin';
      const destination = `${accountDirectory}/${hash(`${accountId}:${canonicalUrl(remoteUrl)}`)}${suffix}`;
      if (!await RNFS.exists(destination)) {
        const task = RNFS.downloadFile({
          fromUrl: downloadUrl(remoteUrl),
          toFile: destination,
          headers: token ? {Authorization: `Bearer ${token}`} : undefined,
        });
        const result = await task.promise;
        if (result.statusCode < 200 || result.statusCode >= 300) {
          await RNFS.unlink(destination).catch(() => undefined);
          failedAt.set(key, Date.now());
          return null;
        }
      }
      const localUri = `file://${destination}`;
      index.set(key, localUri);
      failedAt.delete(key);
      return localUri;
    } catch {
      failedAt.set(key, Date.now());
      return null;
    } finally {
      pendingDownloads.delete(key);
    }
  })();

  pendingDownloads.set(key, download);
  const localUri = await download;
  return localUri ? {...attachment, localUri} : attachment;
}

export async function cacheMessageMedia(accountId: string, message: MediaMessage, token?: string) {
  const meta = message.fileMeta;
  if (!accountId || !meta) return message;
  const grouped = Array.isArray(meta.images) && meta.images.length > 0;
  if (grouped) {
    const images = await Promise.all(meta.images!.map(item => cacheRemoteAttachment(accountId, item, token)));
    return {...message, fileMeta: {...meta, images}};
  }
  return {...message, fileMeta: await cacheRemoteAttachment(accountId, meta, token)};
}

export function hasUncachedMedia(message: MediaMessage) {
  const meta = message.fileMeta;
  if (!meta) return false;
  if (Array.isArray(meta.images) && meta.images.length > 0) {
    return meta.images.some(item => Boolean(item.fileUrl && !item.localUri));
  }
  return Boolean(meta.fileUrl && !meta.localUri);
}

export function getServerMediaUrl(value: string) {
  return downloadUrl(value);
}

export function createLocalFileTransferUrl(transferId: string) {
  return `mobilechat-file://${transferId}`;
}

export function getLocalFileTransferId(fileUrl?: string) {
  const value = String(fileUrl || '');
  return value.startsWith('mobilechat-file://') ? value.slice('mobilechat-file://'.length) : '';
}

export async function getLocalMediaFileInfo(accountId: string, fileUrl: string) {
  const localUri = getLocalMediaUri(accountId, fileUrl);
  if (!localUri) return null;
  const filePath = localPath(localUri);
  if (!await RNFS.exists(filePath)) return null;
  const stat = await RNFS.stat(filePath);
  return {localUri, filePath, size: Number(stat.size || 0)};
}

export async function readLocalMediaChunk(accountId: string, fileUrl: string, position: number, length: number) {
  const info = await getLocalMediaFileInfo(accountId, fileUrl);
  if (!info) throw new Error('Không tìm thấy file gốc trên thiết bị gửi.');
  if (!Number.isInteger(position) || position < 0 || position > info.size) throw new Error('Vị trí đọc file không hợp lệ.');
  const chunkLength = Math.max(0, Math.min(length, info.size - position));
  const chunk = chunkLength ? await RNFS.read(info.filePath, chunkLength, position, 'base64') : '';
  return {chunk, size: info.size};
}

export async function writeIncomingMediaChunk(accountId: string, payload: {
  transferId: string;
  fileUrl: string;
  fileName?: string;
  fileSize?: number;
  index: number;
  chunk: string;
  isLast?: boolean;
}) {
  const transferId = String(payload.transferId || '');
  const fileUrl = String(payload.fileUrl || '');
  const key = `${accountId}:${transferId}`;
  if (!accountId || !transferId || getLocalFileTransferId(fileUrl) !== transferId
    || !Number.isInteger(payload.index) || payload.index < 0
    || typeof payload.chunk !== 'string' || payload.chunk.length > 360_000) {
    throw new Error('Dữ liệu file nhận không hợp lệ.');
  }

  const existingLocalUri = getLocalMediaUri(accountId, fileUrl);
  if (existingLocalUri && await RNFS.exists(localPath(existingLocalUri))) {
    return {complete: true, localUri: existingLocalUri};
  }

  const directory = `${localDirectory}/${hash(accountId)}/incoming`;
  await RNFS.mkdir(directory);
  let transfer = incomingTransfers.get(key);
  if (!transfer || payload.index === 0) {
    const suffix = safeFileName(payload.fileName).match(/\.[A-Za-z0-9]{1,10}$/)?.[0] || '.bin';
    const destination = `${directory}/${hash(`${accountId}:${transferId}`)}${suffix}`;
    await RNFS.unlink(destination).catch(() => undefined);
    transfer = {path: destination, nextIndex: 0, accountId, fileUrl, expectedSize: Number(payload.fileSize || 0)};
    incomingTransfers.set(key, transfer);
  }

  if (payload.index < transfer.nextIndex) return {complete: false, duplicate: true};
  if (payload.index !== transfer.nextIndex) throw new Error('Các phần của file chưa đến đúng thứ tự.');
  if (payload.index === 0) await RNFS.writeFile(transfer.path, payload.chunk, 'base64');
  else await RNFS.appendFile(transfer.path, payload.chunk, 'base64');
  transfer.nextIndex += 1;

  if (!payload.isLast) return {complete: false};
  const stat = await RNFS.stat(transfer.path);
  const actualSize = Number(stat.size || 0);
  if (transfer.expectedSize > 0 && actualSize !== transfer.expectedSize) {
    incomingTransfers.delete(key);
    throw new Error('Kích thước file nhận không khớp.');
  }
  const localUri = `file://${transfer.path}`;
  rememberLocalMedia(accountId, fileUrl, localUri);
  incomingTransfers.delete(key);
  return {complete: true, localUri};
}

