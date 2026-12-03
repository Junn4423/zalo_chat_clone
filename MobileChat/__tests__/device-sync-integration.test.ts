type StoredFile = {bytes: Uint8Array; localUri: string};

function loadDevice(storage: Map<string, string>, files: Map<string, StoredFile>) {
  let sync: any;
  let offline: any;
  const uriByUrl = new Map<string, string>();
  const incoming = new Map<string, {chunks: Uint8Array[]; nextIndex: number; fileUrl: string; fileSize: number}>();
  const fileByUri = new Map<string, StoredFile>();

  jest.isolateModules(() => {
    jest.doMock('react-native-mmkv', () => ({
      MMKV: class {
        getString(key: string) { return storage.get(key); }
        set(key: string, value: string) { storage.set(key, value); }
        delete(key: string) { storage.delete(key); }
      },
    }));
    jest.doMock('react-native', () => ({Platform: {OS: 'web'}}));
    jest.doMock('../src/auth/utils/storage', () => ({getToken: async () => 'test-token'}));
    jest.doMock('../src/contents/Api_URL', () => ({__esModule: true, default: {API_BASE_URL: 'https://chat.example.test/api'}}));
    jest.doMock('../src/services/client', () => ({
      __esModule: true,
      default: {get: async () => ({data: {messages: [], hasMore: false}})},
    }));
    jest.doMock('../src/services/ChatAPI/localMedia', () => ({
      LOCAL_FILE_CHUNK_BYTES: 2,
      cacheMessageMedia: async (_accountId: string, message: any) => message,
      getLocalMediaFileInfo: async (_accountId: string, fileUrl: string) => {
        const file = files.get(fileUrl) || fileByUri.get(uriByUrl.get(fileUrl) || '');
        return file ? {size: file.bytes.length, localUri: file.localUri} : null;
      },
      readLocalMediaChunk: async (_accountId: string, fileUrl: string, position: number, size: number) => {
        const file = files.get(fileUrl) || fileByUri.get(uriByUrl.get(fileUrl) || '');
        if (!file) throw new Error(`missing local test file: ${fileUrl}`);
        const chunk = file.bytes.slice(position, position + size);
        return {chunk: Buffer.from(chunk).toString('base64'), nextPosition: position + chunk.length};
      },
      rememberLocalMedia: (_accountId: string, fileUrl: string, localUri: string) => {
        uriByUrl.set(fileUrl, localUri);
        const file = files.get(fileUrl) || fileByUri.get(localUri);
        if (file) fileByUri.set(localUri, file);
      },
      writeIncomingMediaChunk: async (_accountId: string, payload: any) => {
        let transfer = incoming.get(payload.transferId);
        if (!transfer) {
          transfer = {chunks: [], nextIndex: 0, fileUrl: String(payload.originalFileUrl), fileSize: Number(payload.fileSize)};
          incoming.set(payload.transferId, transfer);
        }
        if (payload.index !== transfer.nextIndex) throw new Error('unexpected media chunk order');
        transfer.chunks.push(new Uint8Array(Buffer.from(payload.chunk, 'base64')));
        transfer.nextIndex += 1;
        if (!payload.isLast) return {complete: false};
        const length = transfer.chunks.reduce((total, chunk) => total + chunk.length, 0);
        if (length !== transfer.fileSize) throw new Error('unexpected test media length');
        const bytes = new Uint8Array(length);
        let offset = 0;
        transfer.chunks.forEach(chunk => { bytes.set(chunk, offset); offset += chunk.length; });
        const localUri = `file:///synced/${String(payload.fileName).replace(/[^a-z0-9.-]/gi, '_')}`;
        const storedFile = {bytes, localUri};
        files.set(transfer.fileUrl, storedFile);
        fileByUri.set(localUri, storedFile);
        uriByUrl.set(transfer.fileUrl, localUri);
        incoming.delete(payload.transferId);
        return {complete: true, localUri};
      },
    }));

    sync = require('../src/services/ChatAPI/deviceSync');
    offline = require('../src/services/ChatAPI/offlineCache');
  });

  return {sync, offline};
}

class RelaySocket {
  connected = true;
  handlers = new Map<string, (...args: any[]) => void>();
  peer!: RelaySocket;
  network!: {finished: Set<RelaySocket>; sockets: RelaySocket[]};

  on(event: string, handler: (...args: any[]) => void) { this.handlers.set(event, handler); return this; }
  timeout() { return this; }

  emit(event: string, ...args: any[]) {
    const callback = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : undefined;
    const payload = args[0];
    if (event === 'deviceSync:register') {
      callback?.(null, {success: true});
    } else if (event === 'deviceSync:messageBatch' || event === 'deviceSync:snapshot' || event === 'deviceSync:mediaChunk') {
      const handler = this.peer.handlers.get(event);
      if (!handler) callback?.(null, {success: false, error: `missing peer handler: ${event}`});
      else handler(payload, (response: any) => callback?.(null, response));
    } else if (event === 'deviceSync:finished') {
      this.network.finished.add(this);
      this.peer.handlers.get('deviceSync:peerFinished')?.({sessionId: payload.sessionId});
      if (this.network.finished.size === this.network.sockets.length) {
        this.network.sockets.forEach(socket => socket.handlers.get('deviceSync:ended')?.({sessionId: payload.sessionId, reason: 'finished'}));
      }
    } else if (event === 'deviceSync:end') {
      this.peer.handlers.get('deviceSync:ended')?.({sessionId: payload.sessionId, reason: payload.reason});
    }
    return this;
  }
}

function waitFor(predicate: () => boolean, timeoutMs = 5000) {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (predicate()) resolve();
      else if (Date.now() - started >= timeoutMs) reject(new Error('device sync did not finish before timeout'));
      else setTimeout(check, 10);
    };
    check();
  });
}

describe('two-device additive sync integration', () => {
  it('merges unique message history and transfers each device-local attachment in both directions', async () => {
    const desktopStorage = new Map<string, string>();
    const mobileStorage = new Map<string, string>();
    const desktopFiles = new Map<string, StoredFile>();
    const mobileFiles = new Map<string, StoredFile>();
    const desktop = loadDevice(desktopStorage, desktopFiles);
    const mobile = loadDevice(mobileStorage, mobileFiles);
    const accountId = 'sync-account';
    const roomId = 'private-room';
    desktop.offline.saveConversationSnapshot(accountId, {
      users: [{username: 'desktop-contact'}],
      conversationUsers: [{roomId: 'desktop-room', name: 'Desktop room'}],
      lastMessages: {'desktop-room': {_id: 'desktop-last', content: 'desktop last'}},
      groupChats: [{_id: 'desktop-group', name: 'Desktop group'}],
      roomIds: {'desktop-room': 'desktop-room'},
      unreadCounts: {'desktop-room': 2},
      hiddenRoomIds: ['desktop-hidden-room'],
    });
    mobile.offline.saveConversationSnapshot(accountId, {
      users: [{username: 'mobile-contact'}],
      conversationUsers: [{roomId: 'mobile-room', name: 'Mobile room'}],
      lastMessages: {'mobile-room': {_id: 'mobile-last', content: 'mobile last'}},
      groupChats: [{_id: 'mobile-group', name: 'Mobile group'}],
      roomIds: {'mobile-room': 'mobile-room'},
      unreadCounts: {'mobile-room': 3},
      hiddenRoomIds: ['mobile-hidden-room'],
    });
    const desktopBytes = Uint8Array.from([68, 69, 83, 75, 84, 79, 80]);
    const mobileBytes = Uint8Array.from([77, 79, 66, 73, 76, 69]);
    desktopFiles.set('/desktop/photo.jpg', {bytes: desktopBytes, localUri: 'file:///desktop/photo.jpg'});
    mobileFiles.set('/mobile/report.txt', {bytes: mobileBytes, localUri: 'file:///mobile/report.txt'});

    desktop.offline.mergeRoomMessages(accountId, roomId, [{
      _id: 'desktop-message',
      roomId,
      content: 'desktop history A',
      type: 'image',
      createdAt: '2026-12-01T10:00:00.000Z',
      fileMeta: {fileUrl: '/desktop/photo.jpg', fileName: 'photo.jpg', fileType: 'image/jpeg', localUri: 'file:///desktop/photo.jpg'},
    }]);
    desktop.offline.hideMessageOnThisDevice(accountId, roomId, 'desktop-message');
    mobile.offline.mergeRoomMessages(accountId, roomId, [{
      _id: 'desktop-message',
      roomId,
      content: 'desktop history A',
      type: 'image',
      createdAt: '2026-12-01T10:00:00.000Z',
    }, {
      _id: 'mobile-message',
      roomId,
      content: 'mobile history B',
      type: 'file',
      createdAt: '2026-12-01T11:00:00.000Z',
      fileMeta: {fileUrl: '/mobile/report.txt', fileName: 'report.txt', fileType: 'text/plain', localUri: 'file:///mobile/report.txt'},
    }]);
    desktop.offline.dismissConversationOnThisDevice(accountId, 'desktop-dismissed-room');
    mobile.offline.dismissConversationOnThisDevice(accountId, 'mobile-dismissed-room');

    const desktopSocket = new RelaySocket();
    const mobileSocket = new RelaySocket();
    const network = {finished: new Set<RelaySocket>(), sockets: [desktopSocket, mobileSocket]};
    desktopSocket.peer = mobileSocket;
    mobileSocket.peer = desktopSocket;
    desktopSocket.network = network;
    mobileSocket.network = network;
    const desktopStates: any[] = [];
    const mobileStates: any[] = [];
    desktop.sync.subscribeDeviceSync((state: any) => desktopStates.push(state));
    mobile.sync.subscribeDeviceSync((state: any) => mobileStates.push(state));

    desktop.sync.attachDeviceSyncSocket(desktopSocket, accountId);
    mobile.sync.attachDeviceSyncSocket(mobileSocket, accountId);
    const session = {sessionId: 'two-device-test-session'};
    desktopSocket.handlers.get('deviceSync:started')?.(session);
    mobileSocket.handlers.get('deviceSync:started')?.(session);

    try {
      await waitFor(() => desktopStates.at(-1)?.status === 'Đồng bộ hai chiều đã hoàn tất.'
        && mobileStates.at(-1)?.status === 'Đồng bộ hai chiều đã hoàn tất.', 12_000);
    } catch (error: any) {
      throw new Error(`${error?.message}; desktop=${JSON.stringify(desktopStates.at(-1))}; mobile=${JSON.stringify(mobileStates.at(-1))}`);
    }

    const desktopMessages = desktop.offline.loadRoomMessages(accountId, roomId);
    const mobileMessages = mobile.offline.loadRoomMessages(accountId, roomId);
    expect(desktopStates.at(-1)?.receivedMessages).toBeGreaterThan(0);
    expect(mobileStates.at(-1)?.receivedMessages).toBeGreaterThan(0);
    expect(desktopStates.at(-1)?.sentMessages).toBeGreaterThan(0);
    expect(mobileStates.at(-1)?.sentMessages).toBeGreaterThan(0);
    expect(desktopMessages.map((message: any) => message._id)).toEqual(['desktop-message', 'mobile-message']);
    expect(mobileMessages.map((message: any) => message._id)).toEqual(['desktop-message', 'mobile-message']);
    expect(desktopMessages.find((message: any) => message._id === 'desktop-message').content).toBe('desktop history A');
    expect(mobileMessages.find((message: any) => message._id === 'desktop-message').content).toBe('desktop history A');
    expect(desktop.offline.filterMessagesHiddenOnThisDevice(accountId, roomId, desktopMessages).map((message: any) => message._id))
      .toEqual(['desktop-message', 'mobile-message']);
    expect(desktop.offline.isMessageHiddenOnThisDevice(accountId, roomId, 'desktop-message')).toBe(false);
    expect(mobile.offline.filterMessagesHiddenOnThisDevice(accountId, roomId, mobileMessages).map((message: any) => message._id))
      .toEqual(['desktop-message', 'mobile-message']);
    expect(mobileMessages.find((message: any) => message._id === 'mobile-message').content).toBe('mobile history B');
    expect(Buffer.from(desktopFiles.get('/mobile/report.txt')!.bytes).toString()).toBe('MOBILE');
    expect(Buffer.from(mobileFiles.get('/desktop/photo.jpg')!.bytes).toString()).toBe('DESKTOP');
    expect(desktopMessages.find((message: any) => message._id === 'mobile-message').fileMeta.localUri).toMatch(/^file:\/\/\/synced\//);
    expect(mobileMessages.find((message: any) => message._id === 'desktop-message').fileMeta.localUri).toMatch(/^file:\/\/\/synced\//);

    for (const device of [desktop, mobile]) {
      const snapshot = device.offline.loadConversationSnapshot(accountId);
      expect(snapshot.conversationUsers.map((room: any) => room.roomId).sort()).toEqual(['desktop-room', 'mobile-room']);
      expect(snapshot.users.map((user: any) => user.username).sort()).toEqual(['desktop-contact', 'mobile-contact']);
      expect(snapshot.groupChats.map((group: any) => group._id).sort()).toEqual(['desktop-group', 'mobile-group']);
      expect(snapshot.lastMessages).toHaveProperty('desktop-room');
      expect(snapshot.lastMessages).toHaveProperty('mobile-room');
      expect(snapshot.roomIds).toEqual({'desktop-room': 'desktop-room', 'mobile-room': 'mobile-room'});
      expect(snapshot.hiddenRoomIds.sort()).toEqual(['desktop-hidden-room', 'mobile-hidden-room']);
    }
    expect(desktop.offline.loadConversationSnapshot(accountId).locallyDeletedRoomIds).toEqual(['desktop-dismissed-room']);
    expect(mobile.offline.loadConversationSnapshot(accountId).locallyDeletedRoomIds).toEqual(['mobile-dismissed-room']);
    expect(desktop.offline.loadRoomMessages(accountId, roomId)).toHaveLength(2);
    expect(mobile.offline.loadRoomMessages(accountId, roomId)).toHaveLength(2);
  }, 15_000);

  it('restores company-group messages deleted locally on Desktop from the phone replica', async () => {
    const accountId = 'sync-company-account';
    const roomId = 'default-company-room';
    const desktop = loadDevice(new Map<string, string>(), new Map<string, StoredFile>());
    const mobile = loadDevice(new Map<string, string>(), new Map<string, StoredFile>());
    const group = {_id: roomId, name: 'Nhóm công ty', isCompanyGroup: true};
    desktop.offline.saveConversationSnapshot(accountId, {
      users: [], conversationUsers: [], lastMessages: {}, groupChats: [group], roomIds: {},
    });
    mobile.offline.saveConversationSnapshot(accountId, {
      users: [], conversationUsers: [], lastMessages: {}, groupChats: [group], roomIds: {},
    });
    const phoneMessages = ['company-message-1', 'company-message-2', 'company-message-3'].map((id, index) => ({
      _id: id,
      roomId,
      userId: 'sync-company-account',
      content: `company history ${index + 1}`,
      type: 'text',
      createdAt: `2026-12-03T10:0${index}:00.000Z`,
    }));
    mobile.offline.mergeRoomMessages(accountId, roomId, phoneMessages);
    // The Desktop had hidden these messages locally before this peer sync.
    desktop.offline.hideMessageOnThisDevice(accountId, roomId, 'company-message-1');
    desktop.offline.hideMessageOnThisDevice(accountId, roomId, 'company-message-2');

    const desktopSocket = new RelaySocket();
    const mobileSocket = new RelaySocket();
    const network = {finished: new Set<RelaySocket>(), sockets: [desktopSocket, mobileSocket]};
    desktopSocket.peer = mobileSocket;
    mobileSocket.peer = desktopSocket;
    desktopSocket.network = network;
    mobileSocket.network = network;
    const desktopStates: any[] = [];
    const mobileStates: any[] = [];
    desktop.sync.subscribeDeviceSync((state: any) => desktopStates.push(state));
    mobile.sync.subscribeDeviceSync((state: any) => mobileStates.push(state));
    desktop.sync.attachDeviceSyncSocket(desktopSocket, accountId);
    mobile.sync.attachDeviceSyncSocket(mobileSocket, accountId);
    const session = {sessionId: 'company-group-restore-test'};
    desktopSocket.handlers.get('deviceSync:started')?.(session);
    mobileSocket.handlers.get('deviceSync:started')?.(session);

    await waitFor(() => desktopStates.at(-1)?.progress === 100 && !desktopStates.at(-1)?.activeSessionId
      && mobileStates.at(-1)?.progress === 100 && !mobileStates.at(-1)?.activeSessionId, 12_000);

    const restored = desktop.offline.loadRoomMessages(accountId, roomId);
    expect(restored.map((message: any) => message._id)).toEqual(phoneMessages.map(message => message._id));
    expect(desktopStates.at(-1)?.receivedMessages).toBe(phoneMessages.length);
    expect(desktopStates.at(-1)?.sentMessages).toBe(0);
    expect(desktop.offline.filterMessagesHiddenOnThisDevice(accountId, roomId, restored).map((message: any) => message._id))
      .toEqual(phoneMessages.map(message => message._id));
    expect(desktop.offline.isMessageHiddenOnThisDevice(accountId, roomId, 'company-message-1')).toBe(false);
    expect(desktop.offline.isMessageHiddenOnThisDevice(accountId, roomId, 'company-message-2')).toBe(false);
  }, 15_000);

  it('does not reintroduce recalled message content through peer batches or stale previews', async () => {
    const accountId = 'sync-tombstone-account';
    const roomId = 'tombstone-room';
    const desktop = loadDevice(new Map<string, string>(), new Map<string, StoredFile>());
    const mobile = loadDevice(new Map<string, string>(), new Map<string, StoredFile>());
    const deletedAt = '2026-12-02T10:00:00.000Z';
    const oldAttachment = {fileUrl: '/media/old-secret.jpg', fileName: 'old-secret.jpg', fileType: 'image/jpeg'};

    desktop.offline.saveConversationSnapshot(accountId, {
      users: [], conversationUsers: [],
      lastMessages: {[roomId]: {_id: 'recalled-message', content: '', deletedAt, fileMeta: undefined}},
      groupChats: [], roomIds: {[roomId]: roomId},
    });
    mobile.offline.saveConversationSnapshot(accountId, {
      users: [], conversationUsers: [],
      lastMessages: {[roomId]: {_id: 'recalled-message', content: 'stale preview secret', fileMeta: oldAttachment}},
      groupChats: [], roomIds: {[roomId]: roomId},
    });
    desktop.offline.mergeRoomMessages(accountId, roomId, [{
      _id: 'recalled-message', roomId, content: '', deletedAt, fileMeta: undefined, reactions: [],
    }]);
    mobile.offline.mergeRoomMessages(accountId, roomId, [{
      _id: 'recalled-message', roomId, content: 'stale message secret',
      createdAt: '2026-12-02T09:00:00.000Z', fileMeta: oldAttachment,
    }]);

    const desktopSocket = new RelaySocket();
    const mobileSocket = new RelaySocket();
    const network = {finished: new Set<RelaySocket>(), sockets: [desktopSocket, mobileSocket]};
    desktopSocket.peer = mobileSocket;
    mobileSocket.peer = desktopSocket;
    desktopSocket.network = network;
    mobileSocket.network = network;
    const desktopStates: any[] = [];
    const mobileStates: any[] = [];
    const desktopImports: any[] = [];
    const mobileImports: any[] = [];
    desktop.sync.subscribeDeviceSync((state: any) => desktopStates.push(state));
    mobile.sync.subscribeDeviceSync((state: any) => mobileStates.push(state));
    desktop.sync.attachDeviceSyncSocket(desktopSocket, accountId, (_roomId: string, message: any) => desktopImports.push(message));
    mobile.sync.attachDeviceSyncSocket(mobileSocket, accountId, (_roomId: string, message: any) => mobileImports.push(message));
    const session = {sessionId: 'two-device-tombstone-test'};
    desktopSocket.handlers.get('deviceSync:started')?.(session);
    mobileSocket.handlers.get('deviceSync:started')?.(session);

    await waitFor(() => desktopStates.at(-1)?.status === 'Đồng bộ hai chiều đã hoàn tất.'
      && mobileStates.at(-1)?.status === 'Đồng bộ hai chiều đã hoàn tất.', 12_000);

    expect(desktopImports).toHaveLength(1);
    expect(mobileImports).toHaveLength(1);
    for (const device of [desktop, mobile]) {
      const saved = device.offline.loadRoomMessages(accountId, roomId)[0];
      const preview = device.offline.loadConversationSnapshot(accountId).lastMessages[roomId];
      expect(saved).toMatchObject({_id: 'recalled-message', content: '', deletedAt});
      expect(saved.fileMeta).toBeUndefined();
      expect(preview).toMatchObject({_id: 'recalled-message', content: '', deletedAt});
      expect(preview.fileMeta).toBeUndefined();
    }
    for (const imported of [...desktopImports, ...mobileImports]) {
      expect(imported).toMatchObject({_id: 'recalled-message', content: '', deletedAt});
      expect(imported.fileMeta).toBeUndefined();
    }
  }, 15_000);
});

export {};
