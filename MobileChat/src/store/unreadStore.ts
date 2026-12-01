import { create } from 'zustand';

interface UnreadStore {
  unreadCounts: Record<string, number>;
  setUnreadCount: (roomId: string, count: number) => void;
  replaceUnreadCounts: (counts: Record<string, number>) => void;
  incrementUnreadCount: (roomId: string) => void;
  resetUnreadCount: (roomId: string) => void;
  clearUnreadCounts: () => void;
  getTotalUnreadCount: () => number;
}

export const useUnreadStore = create<UnreadStore>((set, get) => ({
  unreadCounts: {},
  
  setUnreadCount: (roomId: string, count: number) => set((state) => {
    const normalizedRoomId = String(roomId || '');
    const normalizedCount = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : 0;
    if (!normalizedRoomId) return state;
    const unreadCounts = {...state.unreadCounts};
    if (normalizedCount === 0) delete unreadCounts[normalizedRoomId];
    else unreadCounts[normalizedRoomId] = normalizedCount;
    return {unreadCounts};
  }),

  replaceUnreadCounts: (counts: Record<string, number>) => set({unreadCounts: Object.fromEntries(
    Object.entries(counts || {}).flatMap(([roomId, count]) => {
      const normalizedCount = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : 0;
      return roomId && normalizedCount > 0 ? [[String(roomId), normalizedCount]] : [];
    }),
  )}),
    
  incrementUnreadCount: (roomId: string) => set((state) => {
    const normalizedRoomId = String(roomId || '');
    if (!normalizedRoomId) return state;
    return {unreadCounts: {...state.unreadCounts, [normalizedRoomId]: (state.unreadCounts[normalizedRoomId] || 0) + 1}};
  }),
    
  resetUnreadCount: (roomId: string) => set((state) => {
    const unreadCounts = {...state.unreadCounts};
    delete unreadCounts[String(roomId || '')];
    return {unreadCounts};
  }),

  clearUnreadCounts: () => set({unreadCounts: {}}),
    
  getTotalUnreadCount: () => {
    const { unreadCounts } = get();
    return Object.values(unreadCounts).reduce((total, count) => total + (Number.isFinite(Number(count)) ? Math.max(0, Number(count)) : 0), 0);
  }
}));
