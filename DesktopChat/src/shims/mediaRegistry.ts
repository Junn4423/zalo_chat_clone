const files = new Map<string, File | Blob>();
export function rememberPickedFile(uri: string, file: File | Blob) { files.set(uri, file); }
export function getPickedFile(uri: string) { return files.get(uri); }
