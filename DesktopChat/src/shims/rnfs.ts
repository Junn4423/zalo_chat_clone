import {getPickedFile} from './mediaRegistry';

const DB_NAME = 'sofchat-desktop-media';
const STORE = 'files';
const objectUrls = new Map<string, string>();
const pending = new Map<string, Promise<Blob | undefined>>();
let dbPromise: Promise<IDBDatabase> | null = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}
function normalizePath(value: string) {
  const stripped = value.replace(/^file:\/\//i, '');
  try { return decodeURIComponent(stripped); } catch { return stripped; }
}
async function getBlob(path: string): Promise<Blob | undefined> {
  const normalized = normalizePath(path);
  const picked = getPickedFile(path) || getPickedFile(normalized);
  if (picked) return picked;
  const active = pending.get(normalized);
  if (active) return active;
  const promise = (async () => {
    const db = await openDb();
    return new Promise<Blob | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(normalized);
      request.onsuccess = () => resolve(request.result as Blob | undefined);
      request.onerror = () => reject(request.error);
    });
  })();
  pending.set(normalized, promise);
  try { return await promise; } finally { pending.delete(normalized); }
}
async function putBlob(path: string, blob: Blob) {
  const normalized = normalizePath(path);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(blob, normalized);
    request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
  });
  const old = objectUrls.get(normalized);
  if (old) URL.revokeObjectURL(old);
  objectUrls.set(normalized, URL.createObjectURL(blob));
}
function base64ToBlob(content: string, type = 'application/octet-stream') {
  const base64 = content.replace(/^data:[^,]*;base64,/i, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], {type});
}
async function fileToBlob(uri: string): Promise<Blob> {
  if (/^data:/i.test(uri)) return await (await fetch(uri)).blob();
  if (/^blob:/i.test(uri)) {
    const picked = getPickedFile(uri);
    if (picked) return picked;
    return await (await fetch(uri)).blob();
  }
  const local = await getBlob(uri);
  if (local) return local;
  if (/^https?:/i.test(uri)) return await (await fetch(uri)).blob();
  throw new Error(`Không tìm thấy tệp cục bộ: ${uri}`);
}
export async function getLocalFileBlob(uri: string) {
  return fileToBlob(uri);
}

export async function warmLocalFiles() {
  const db = await openDb();
  const entries = await new Promise<Array<[string, Blob]>>((resolve, reject) => {
    const store = db.transaction(STORE, 'readonly').objectStore(STORE);
    const keys = store.getAllKeys(); const values = store.getAll();
    let keyResult: IDBValidKey[] = []; let valueResult: Blob[] = []; let done = 0;
    const finish = () => { done += 1; if (done !== 2) return; resolve(keyResult.map((key, index) => [String(key), valueResult[index]])); };
    keys.onsuccess = () => { keyResult = keys.result; finish(); }; keys.onerror = () => reject(keys.error);
    values.onsuccess = () => { valueResult = values.result; finish(); }; values.onerror = () => reject(values.error);
  });
  entries.forEach(([path, blob]) => { if (!objectUrls.has(path)) objectUrls.set(path, URL.createObjectURL(blob)); });
}
export function resolveLocalFileUri(uri: string) {
  if (/^(blob:|data:|https?:)/i.test(uri)) return uri;
  const path = normalizePath(uri);
  return objectUrls.get(path) || uri;
}

const RNFS = {
  DocumentDirectoryPath: '/sofchat-desktop-data',
  CachesDirectoryPath: '/sofchat-desktop-cache',
  async mkdir(_path?: string) {},
  async exists(path: string) {
    if (/^(blob:|data:)/i.test(path)) return Boolean(await getBlob(path).catch(() => undefined));
    return Boolean(await getBlob(path).catch(() => undefined));
  },
  async copyFile(source: string, destination: string) { await putBlob(destination, await fileToBlob(source)); },
  async writeFile(path: string, contents: string, encoding = 'utf8') {
    const blob = encoding === 'base64' ? base64ToBlob(contents) : new Blob([contents]);
    await putBlob(path, blob);
  },
  async appendFile(path: string, contents: string, encoding = 'utf8') {
    const old = await getBlob(path); const next = encoding === 'base64' ? base64ToBlob(contents) : new Blob([contents]);
    await putBlob(path, new Blob(old ? [old, next] : [next]));
  },
  async unlink(path: string) {
    const normalized = normalizePath(path); const db = await openDb();
    await new Promise<void>((resolve, reject) => { const request = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(normalized); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); });
    const url = objectUrls.get(normalized); if (url) URL.revokeObjectURL(url); objectUrls.delete(normalized);
  },
  async stat(path: string) { const blob = await getBlob(path); if (!blob) throw new Error('Tệp không tồn tại.'); return {size: blob.size, isFile: () => true, isDirectory: () => false}; },
  resolveLocalFileUri,
  async read(path: string, length: number, position = 0, encoding = 'base64') {
    const blob = await getBlob(path); if (!blob) throw new Error('Tệp không tồn tại.');
    const bytes = new Uint8Array(await blob.slice(position, position + length).arrayBuffer());
    if (encoding === 'utf8') return new TextDecoder().decode(bytes);
    let binary = ''; bytes.forEach(value => { binary += String.fromCharCode(value); }); return btoa(binary);
  },
  downloadFile({fromUrl, toFile, headers}: {fromUrl: string; toFile: string; headers?: Record<string, string>}) {
    const promise = (async () => {
      const response = await fetch(fromUrl, {headers});
      if (response.ok) await putBlob(toFile, await response.blob());
      return {statusCode: response.status, bytesWritten: Number(response.headers.get('content-length') || 0)};
    })();
    return {promise};
  },
};
export default RNFS;
