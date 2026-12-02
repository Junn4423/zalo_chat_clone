const storage = new Map<string, string>();
const files = new Map<string, Buffer>();

jest.resetModules();
jest.doMock('react-native-mmkv', () => ({
  MMKV: class {
    getString(key: string) { return storage.get(key); }
    set(key: string, value: string) { storage.set(key, value); }
    delete(key: string) { storage.delete(key); }
  },
}));
jest.doMock('react-native-fs', () => ({
  DocumentDirectoryPath: '/mock-documents',
  async mkdir() {},
  async exists(path: string) { return files.has(path); },
  async unlink(path: string) { files.delete(path); },
  async writeFile(path: string, content: string, encoding: string) {
    files.set(path, Buffer.from(content, encoding === 'base64' ? 'base64' : 'utf8'));
  },
  async appendFile(path: string, content: string, encoding: string) {
    files.set(path, Buffer.concat([files.get(path) || Buffer.alloc(0), Buffer.from(content, encoding === 'base64' ? 'base64' : 'utf8')]));
  },
  async stat(path: string) { return {size: files.get(path)?.length || 0}; },
  async read(path: string, length: number, position: number, encoding: string) {
    const value = (files.get(path) || Buffer.alloc(0)).subarray(position, position + length);
    return encoding === 'utf8' ? value.toString('utf8') : value.toString('base64');
  },
}));

const {getLocalMediaFileInfo, readLocalMediaChunk, writeIncomingMediaChunk} = require('../src/services/ChatAPI/localMedia');

describe('device sync media chunk receive', () => {
  beforeEach(() => { storage.clear(); files.clear(); });

  it('assembles ordered chunks into a durable local media entry', async () => {
    const accountId = 'sync-user';
    const fileUrl = 'mobilechat-file://sync-transfer-1';
    const common = {accountId, transferId: 'sync-transfer-1', fileUrl, fileName: 'note.txt', fileSize: 6};

    await expect(writeIncomingMediaChunk(accountId, {...common, index: 0, chunk: 'YWJj', isLast: false}))
      .resolves.toEqual({complete: false});
    await expect(writeIncomingMediaChunk(accountId, {...common, index: 1, chunk: 'ZGVm', isLast: true}))
      .resolves.toMatchObject({complete: true, localUri: expect.stringMatching(/^file:\/\//)});

    const info = await getLocalMediaFileInfo(accountId, fileUrl);
    expect(info?.size).toBe(6);
    await expect(readLocalMediaChunk(accountId, fileUrl, 3, 3)).resolves.toMatchObject({chunk: 'ZGVm', size: 6});
  });

  it('rejects out-of-order chunks instead of producing a corrupt attachment', async () => {
    const accountId = 'sync-user';
    const fileUrl = 'mobilechat-file://sync-transfer-2';
    const common = {accountId, transferId: 'sync-transfer-2', fileUrl, fileName: 'note.txt', fileSize: 6};
    await writeIncomingMediaChunk(accountId, {...common, index: 0, chunk: 'YWJj', isLast: false});

    await expect(writeIncomingMediaChunk(accountId, {...common, index: 2, chunk: 'Z2hp', isLast: true}))
      .rejects.toThrow('Các phần của file chưa đến đúng thứ tự.');
  });
});
