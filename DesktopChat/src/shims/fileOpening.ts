import {isTauri} from '@tauri-apps/api/core';

function safeFileName(value: string) {
  const cleaned = String(value || 'attachment').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 140);
  return cleaned || 'attachment';
}

function downloadInBrowser(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeFileName(fileName);
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function openDesktopFile(uri: string, fileName = 'attachment', headers?: Record<string, string>) {
  let source = uri;
  let blob: Blob;
  if (/^mobilechat-file:/i.test(source)) {
    const [{useAuthStore}, {getLocalMediaUri}] = await Promise.all([
      import('../mobile/auth/store/login.store'),
      import('../mobile/services/ChatAPI/localMedia'),
    ]);
    const accountId = String(useAuthStore.getState().auth?.user?.username || '');
    const localUri = getLocalMediaUri(accountId, source);
    if (!localUri) {
      throw new Error('Tệp chưa được đồng bộ về thiết bị này. Hãy mở SOF CHAT trên thiết bị đã gửi để truyền tệp.');
    }
    source = localUri;
  }
  if (/^file:/i.test(source)) {
    const RNFS = await import('./rnfs');
    blob = await RNFS.getLocalFileBlob(source);
  } else {
    const response = await fetch(source, {headers});
    if (!response.ok) throw new Error(`Không tải được tệp (${response.status}).`);
    blob = await response.blob();
  }

  if (!isTauri()) {
    downloadInBrowser(blob, fileName);
    return;
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const uniqueName = `${crypto.randomUUID()}-${safeFileName(fileName)}`;
  const relativePath = `attachments/${uniqueName}`;
  const {BaseDirectory, mkdir, writeFile} = await import('@tauri-apps/plugin-fs');
  const {appDataDir, join} = await import('@tauri-apps/api/path');
  const {openPath} = await import('@tauri-apps/plugin-opener');

  await mkdir('attachments', {baseDir: BaseDirectory.AppData, recursive: true});
  await writeFile(relativePath, bytes, {baseDir: BaseDirectory.AppData});
  const filePath = await join(await appDataDir(), relativePath);
  await openPath(filePath);
}
