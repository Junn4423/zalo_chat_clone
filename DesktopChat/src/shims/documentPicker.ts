import {rememberPickedFile} from './mediaRegistry';
import RNFS from './rnfs';

export const types = {allFiles: '*/*', images: 'image/*', video: 'video/*', audio: 'audio/*'};
export const errorCodes = {OPERATION_CANCELED: 'OPERATION_CANCELED'};
export function isErrorWithCode(error: any): error is {code: string} { return Boolean(error?.code); }
export async function pick(options: {allowMultiSelection?: boolean; type?: string[]}) {
  return new Promise<Array<{uri: string; name: string; type: string; size: number}>>((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = Boolean(options.allowMultiSelection); input.accept = (options.type || ['*/*']).join(',');
    input.onchange = () => {
      const files = Array.from(input.files || []);
      resolve(files.map(file => { const uri = URL.createObjectURL(file); rememberPickedFile(uri, file); return {uri, name: file.name, type: file.type || 'application/octet-stream', size: file.size}; }));
    };
    input.oncancel = () => reject({code: errorCodes.OPERATION_CANCELED});
    input.click();
  });
}
export async function keepLocalCopy({files}: {files: Array<{uri: string; fileName?: string}>; destination?: string}): Promise<any[]> {
  return Promise.all(files.map(async file => {
    const safeName = String(file.fileName || 'attachment')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .trim()
      .slice(0, 150) || 'attachment';
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const localPath = `${RNFS.DocumentDirectoryPath}/MobileChatMedia/outgoing/${id}-${safeName}`;
    try {
      await RNFS.copyFile(file.uri, localPath);
      return {status: 'success', localUri: `file://${localPath}`, fileName: safeName};
    } catch (error: any) {
      return {status: 'error', copyError: error?.message || 'Không lưu được tệp trên máy tính.', fileName: safeName};
    }
  }));
}
