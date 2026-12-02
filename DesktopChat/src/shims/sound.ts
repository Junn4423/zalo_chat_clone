export default class Sound {
  static setCategory(_category?: string) {}
  static MAIN_BUNDLE = '';
  private audio: HTMLAudioElement;
  constructor(url: string, _bundle: string, callback?: (error?: Error | null) => void) {
    this.audio = new Audio(url);
    this.audio.addEventListener('canplay', () => callback?.(null), {once: true});
    this.audio.addEventListener('error', () => callback?.(new Error('Không phát được âm thanh.')), {once: true});
  }
  play(callback?: (success: boolean) => void) { void this.audio.play().then(() => callback?.(true)).catch(() => callback?.(false)); }
  stop(callback?: () => void) { this.audio.pause(); this.audio.currentTime = 0; callback?.(); }
  release() { this.audio.pause(); this.audio.src = ''; }
  getCurrentTime(callback: (seconds: number) => void) { callback(this.audio.currentTime); }
  getDuration() { return this.audio.duration || 0; }
  setVolume(value: number) { this.audio.volume = value; }
}
