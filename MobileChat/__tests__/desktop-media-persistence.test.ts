const stores = new Map<string, Map<string, unknown>>();
let objectUrlNumber = 0;

function asyncRequest(run: (request: any) => void) {
  const request: any = {result: undefined, error: undefined, onsuccess: undefined, onerror: undefined};
  queueMicrotask(() => run(request));
  return request;
}

const database: any = {
  objectStoreNames: {contains: (name: string) => stores.has(name)},
  createObjectStore(name: string) { stores.set(name, new Map()); return {}; },
  transaction(name: string) {
    const contents = stores.get(name)!;
    return {objectStore: () => ({
      get: (key: string) => asyncRequest(request => { request.result = contents.get(key); request.onsuccess?.(); }),
      put: (value: unknown, key: string) => asyncRequest(request => { contents.set(key, value); request.result = key; request.onsuccess?.(); }),
      delete: (key: string) => asyncRequest(request => { contents.delete(key); request.onsuccess?.(); }),
      getAllKeys: () => asyncRequest(request => { request.result = [...contents.keys()]; request.onsuccess?.(); }),
      getAll: () => asyncRequest(request => { request.result = [...contents.values()]; request.onsuccess?.(); }),
    })};
  },
};

const indexedDb = {
  open: () => {
    const request: any = {result: database, error: undefined, onupgradeneeded: undefined, onsuccess: undefined, onerror: undefined};
    queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.(); });
    return request;
  },
};

describe('DesktopChat local media persistence', () => {
  const originalCreateObjectURL = URL.createObjectURL;

  beforeAll(() => {
    Object.defineProperty(globalThis, 'indexedDB', {configurable: true, value: indexedDb});
    URL.createObjectURL = jest.fn(() => `blob:sofchat-test-${++objectUrlNumber}`) as any;
  });

  afterAll(() => { URL.createObjectURL = originalCreateObjectURL; });

  beforeEach(() => { stores.clear(); objectUrlNumber = 0; jest.resetModules(); });

  it('copies a picked attachment into IndexedDB and restores it after module reload', async () => {
    const firstModule = require('../../DesktopChat/src/shims/rnfs');
    const first = firstModule.default;
    const {rememberPickedFile} = require('../../DesktopChat/src/shims/mediaRegistry');
    const pickedUri = 'blob:picker-selection';
    const source = new Blob(['desktop attachment bytes'], {type: 'text/plain', lastModified: Date.now()});
    rememberPickedFile(pickedUri, source);

    await first.copyFile(pickedUri, '/sofchat-desktop-data/MobileChatMedia/outgoing/attachment.txt');
    await expect(first.stat('/sofchat-desktop-data/MobileChatMedia/outgoing/attachment.txt'))
      .resolves.toMatchObject({size: 24, isFile: expect.any(Function)});

    jest.resetModules();
    const restoredModule = require('../../DesktopChat/src/shims/rnfs');
    const restored = restoredModule.default;
    await restoredModule.warmLocalFiles();
    const blob = await restoredModule.getLocalFileBlob('/sofchat-desktop-data/MobileChatMedia/outgoing/attachment.txt');
    await expect(blob.text()).resolves.toBe('desktop attachment bytes');
    expect(restored.resolveLocalFileUri('/sofchat-desktop-data/MobileChatMedia/outgoing/attachment.txt'))
      .toMatch(/^blob:sofchat-test-/);
  });
});
