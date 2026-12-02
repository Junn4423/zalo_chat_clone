import {MMKV} from 'react-native-mmkv';

const storage = new MMKV({id: 'mobilechat-chat-bubbles'});
const keyFor = (accountId: string) => `enabled:${accountId}`;

export const getEnabledChatBubbles = (accountId: string): string[] => {
  if (!accountId) return [];
  try {
    const saved = storage.getString(keyFor(accountId));
    const rooms = saved ? JSON.parse(saved) : [];
    return Array.isArray(rooms) ? rooms.map(String) : [];
  } catch {
    return [];
  }
};

export const isChatBubbleEnabled = (accountId: string, roomId: string) =>
  getEnabledChatBubbles(accountId).includes(String(roomId));

export const setChatBubbleEnabled = (accountId: string, roomId: string, enabled: boolean) => {
  if (!accountId || !roomId) return [];
  const rooms = new Set(getEnabledChatBubbles(accountId));
  if (enabled) rooms.add(String(roomId)); else rooms.delete(String(roomId));
  const value = [...rooms];
  storage.set(keyFor(accountId), JSON.stringify(value));
  return value;
};
