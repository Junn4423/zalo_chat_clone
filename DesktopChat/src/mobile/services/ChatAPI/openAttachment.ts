import {Linking, NativeModules, Platform} from 'react-native';

export async function openAttachment(
  uri: string,
  fileName?: string,
  mimeType?: string,
  headers?: Record<string, string>,
) {
  if (!uri) throw new Error('Không tìm thấy đường dẫn tệp.');

  const fileViewer = (NativeModules as any)?.MobileChatFileViewer;
  if (Platform.OS === 'android' && /^(?:file:|mobilechat-file:|\/data\/|\/storage\/)/i.test(uri)) {
    if (typeof fileViewer?.openFile !== 'function') {
      throw new Error('Android file viewer is not available.');
    }
    let localUri = uri;
    if (/^mobilechat-file:/i.test(uri)) {
      const [{useAuthStore}, {getLocalMediaUri}] = await Promise.all([
        import('../../auth/store/login.store'),
        import('./localMedia'),
      ]);
      const accountId = String(useAuthStore.getState().auth?.user?.username || '');
      localUri = getLocalMediaUri(accountId, uri) || '';
      if (!localUri) {
        throw new Error('Attachment is not synced to this device. Open SOF CHAT on the sending device to transfer it.');
      }
    }

    if (localUri.startsWith('/')) localUri = `file://${localUri}`;
    if (/^file:/i.test(localUri)) {
      await fileViewer.openFile(localUri, mimeType || 'application/octet-stream');
      return;
    }
    throw new Error('The attachment path is not a local file.');
  }

  await (Linking as any).openURL(uri, fileName, headers);
}
