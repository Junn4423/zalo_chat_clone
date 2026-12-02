const values = new Map<string, string>();

jest.resetModules();
jest.doMock('react-native-mmkv', () => ({
  MMKV: class {
    getString(key: string) { return values.get(key); }
    set(key: string, value: string) { values.set(key, value); }
    delete(key: string) { values.delete(key); }
  },
}));

const {loadRoomMessages, mergeRoomMessages} = require('../src/services/ChatAPI/offlineCache');

describe('additive device message merge', () => {
  beforeEach(() => values.clear());

  it('keeps messages unique to each device and deduplicates the shared ID', () => {
    mergeRoomMessages('sync-user', 'direct-room', [
      {_id: 'from-desktop', content: 'desktop only', createdAt: '2026-12-01T10:00:00.000Z'},
      {_id: 'shared', content: 'older copy', createdAt: '2026-12-01T09:00:00.000Z'},
    ]);

    const merged = mergeRoomMessages('sync-user', 'direct-room', [
      {_id: 'from-mobile', content: 'mobile only', createdAt: '2026-12-01T11:00:00.000Z'},
      {_id: 'shared', content: 'edited copy', editedAt: '2026-12-01T12:00:00.000Z'},
    ]);

    expect(merged.map((message: any) => message._id)).toEqual(['shared', 'from-desktop', 'from-mobile']);
    expect(merged.find((message: any) => message._id === 'shared').content).toBe('edited copy');
    expect(merged).toHaveLength(3);
    expect(loadRoomMessages('sync-user', 'direct-room')).toEqual(merged);
  });

  it('preserves a local media URI when merging a server copy without one', () => {
    mergeRoomMessages('sync-user', 'direct-room', [{
      _id: 'photo',
      createdAt: '2026-12-01T10:00:00.000Z',
      fileMeta: {fileUrl: '/media/photo.jpg', localUri: 'file:///device/photo.jpg'},
    }]);

    const merged = mergeRoomMessages('sync-user', 'direct-room', [{
      _id: 'photo',
      createdAt: '2026-12-01T10:00:00.000Z',
      fileMeta: {fileUrl: '/media/photo.jpg'},
    }]);

    expect(merged).toHaveLength(1);
    expect(merged[0].fileMeta.localUri).toBe('file:///device/photo.jpg');
  });
});
