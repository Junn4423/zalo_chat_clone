const values = new Map<string, string>();

jest.resetModules();
jest.doMock('react-native-mmkv', () => ({
  MMKV: class {
    getString(key: string) { return values.get(key); }
    set(key: string, value: string) { values.set(key, value); }
    delete(key: string) { values.delete(key); }
  },
}));

const sync = require('../src/services/ChatAPI/deviceSync');

class FakeSocket {
  connected = true;
  handlers = new Map<string, (...args: any[]) => void>();
  listCalls = 0;
  requestedSocketIds: string[] = [];
  timeout() { return this; }
  on(event: string, handler: (...args: any[]) => void) { this.handlers.set(event, handler); return this; }
  emit(event: string, ...args: any[]) {
    if (event === 'deviceSync:list') {
      const callback = args.find(value => typeof value === 'function');
      this.listCalls += 1;
      const socketId = this.listCalls === 1 ? 'peer-old' : 'peer-reconnected';
      callback?.(null, {success: true, devices: [{socketId, deviceId: 'peer-device', label: 'Desktop', platform: 'web', connectedAt: this.listCalls}]});
    } else if (event === 'deviceSync:request') {
      const callback = args.find(value => typeof value === 'function');
      const targetSocketId = args[0]?.targetSocketId;
      this.requestedSocketIds.push(String(targetSocketId || ''));
      if (targetSocketId === 'peer-old') callback?.(null, {success: false, error: 'Thiết bị đó không còn trực tuyến.'});
      else callback?.(null, {success: true, sessionId: 'fresh-session'});
    }
    return this;
  }
}

describe('device sync socket lifecycle', () => {
  it('clears peer and pending-request state when the authenticated socket disconnects', async () => {
    const socket = new FakeSocket();
    let latest: any;
    const unsubscribe = sync.subscribeDeviceSync((state: any) => { latest = state; });

    sync.attachDeviceSyncSocket(socket, 'account-a');
    await sync.refreshDeviceList();
    expect(latest.devices.map((device: any) => device.socketId)).toEqual(['peer-old']);

    socket.handlers.get('deviceSync:incoming')?.({
      sessionId: 'pending-session',
      from: {socketId: 'peer', deviceId: 'peer-device', label: 'Desktop', platform: 'web', connectedAt: 1},
      expiresAt: Date.now() + 30_000,
    });
    expect(latest.incoming.sessionId).toBe('pending-session');

    sync.detachDeviceSyncSocket(socket);
    expect(latest).toMatchObject({
      visible: false,
      devices: [],
      incoming: null,
      status: '',
      progress: 0,
      error: '',
      activeSessionId: '',
    });

    unsubscribe();
  });

  it('refreshes a stale socket ID and retries the request on the same device', async () => {
    const socket = new FakeSocket();
    let latest: any;
    const unsubscribe = sync.subscribeDeviceSync((state: any) => { latest = state; });
    sync.attachDeviceSyncSocket(socket, 'account-a');
    await sync.refreshDeviceList();

    await sync.requestDeviceSync({socketId: 'peer-old', deviceId: 'peer-device', label: 'Desktop', platform: 'web', connectedAt: 1});

    expect(socket.requestedSocketIds).toEqual(['peer-old', 'peer-reconnected']);
    expect(latest.error).toBe('');
    expect(latest.status).toContain('Đã gửi yêu cầu tới Desktop');
    unsubscribe();
  });
});

export {};
