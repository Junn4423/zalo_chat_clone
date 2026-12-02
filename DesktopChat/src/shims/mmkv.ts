type Options = {id?: string};

export class MMKV {
  private prefix: string;
  constructor(options: Options = {}) { this.prefix = `sofchat:${options.id || 'default'}:`; }
  private key(key: string) { return `${this.prefix}${key}`; }
  getString(key: string) { return localStorage.getItem(this.key(key)) ?? undefined; }
  getNumber(key: string) { const value = localStorage.getItem(this.key(key)); return value === null ? undefined : Number(value); }
  getBoolean(key: string) { const value = localStorage.getItem(this.key(key)); return value === null ? undefined : value === 'true'; }
  set(key: string, value: string | number | boolean) { localStorage.setItem(this.key(key), String(value)); }
  delete(key: string) { localStorage.removeItem(this.key(key)); }
  remove(key: string) { this.delete(key); }
  contains(key: string) { return localStorage.getItem(this.key(key)) !== null; }
  getAllKeys() {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(this.prefix)) keys.push(key.slice(this.prefix.length));
    }
    return keys;
  }
  clearAll() { this.getAllKeys().forEach(key => this.delete(key)); }
}
