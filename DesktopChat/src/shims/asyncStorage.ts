const AsyncStorage = {
  async getItem(key: string) { return localStorage.getItem(`sofchat:async:${key}`); },
  async setItem(key: string, value: string) { localStorage.setItem(`sofchat:async:${key}`, value); },
  async removeItem(key: string) { localStorage.removeItem(`sofchat:async:${key}`); },
  async clear() { Object.keys(localStorage).filter(key => key.startsWith('sofchat:async:')).forEach(key => localStorage.removeItem(key)); },
  async getAllKeys() { return Object.keys(localStorage).filter(key => key.startsWith('sofchat:async:')).map(key => key.slice('sofchat:async:'.length)); },
};
export default AsyncStorage;
