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
  timeout() { return this; }
  on(event: string, handler: (...args: any[]) => void) { this.handlers.set(event, handler); return this; }
  emit(event: string, ...args: any[]) {
    if (event === 'deviceSync:list') {
      const callback = args.find(value => typeof value === 'function');
      callback?.(null, {success: true, devices: [{socketId: 'peer', deviceId: 'peer-device', label: 'Desktop', platform: 'web', connectedAt: 1}]});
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
    expect(latest.devices.map((device: any) => device.socketId)).toEqual(['peer']);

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
});

export {};
