const callOutputElements = new Set<HTMLMediaElement>();
let audioContext: AudioContext | null = null;
let ringTimer: number | undefined;
let ringMode = '';
let speakerEnabled = false;

function context() {
  if (!audioContext) {
    const Constructor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Constructor) return null;
    audioContext = new Constructor();
  }
  return audioContext;
}

function tone(frequencies: number[], durationMs: number, volume = 0.11) {
  const audio = context();
  if (!audio) return;
  const play = () => {
    const start = audio.currentTime + 0.015;
    const end = start + durationMs / 1000;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.04);
    gain.gain.setValueAtTime(volume, Math.max(start + 0.04, end - 0.08));
    gain.gain.linearRampToValueAtTime(0.0001, end);
    gain.connect(audio.destination);
    frequencies.forEach(frequency => {
      const oscillator = audio.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(start);
      oscillator.stop(end + 0.02);
    });
    window.setTimeout(() => gain.disconnect(), durationMs + 100);
  };
  if (audio.state === 'suspended') void audio.resume().then(play).catch(() => undefined);
  else play();
}

function stopRinging() {
  if (ringTimer !== undefined) window.clearInterval(ringTimer);
  ringTimer = undefined;
  ringMode = '';
}

function startRinging(mode: string) {
  stopRinging();
  if (mode === 'incoming' && document.visibilityState !== 'visible') return;
  ringMode = mode;
  const play = () => {
    if (!ringMode) return;
    if (ringMode === 'outgoing_offline') tone([425], 420, 0.08);
    else tone([440, 480], mode === 'incoming' ? 1500 : 1750, 0.1);
  };
  play();
  ringTimer = window.setInterval(play, mode === 'outgoing_offline' ? 1500 : 4000);
}

function preferredSpeakerId(outputs: MediaDeviceInfo[]) {
  const speaker = outputs.find(device => /speaker|speakers|loudspeaker|realtek/i.test(device.label)
    && !/headset|headphone|earbud/i.test(device.label));
  return speaker?.deviceId || outputs.find(device => device.deviceId && device.deviceId !== 'default')?.deviceId || 'default';
}

async function applyCallOutput(element: HTMLMediaElement) {
  const setSinkId = (element as any).setSinkId;
  if (typeof setSinkId !== 'function') return false;
  try {
    const outputs = await navigator.mediaDevices?.enumerateDevices?.() || [];
    const audioOutputs = outputs.filter(device => device.kind === 'audiooutput');
    const targetId = speakerEnabled && audioOutputs.length ? preferredSpeakerId(audioOutputs) : 'default';
    await setSinkId.call(element, targetId);
    return true;
  } catch (error) {
    console.warn('Could not switch desktop call output device', error);
    return false;
  }
}

export function registerCallOutputElement(element: HTMLMediaElement) {
  callOutputElements.add(element);
  void applyCallOutput(element);
  return () => { callOutputElements.delete(element); };
}

async function setSpeakerphone(enabled: boolean) {
  speakerEnabled = enabled;
  const results = await Promise.all([...callOutputElements].map(applyCallOutput));
  return results.every(Boolean);
}

function playMessageTone() {
  tone([740], 110, 0.07);
}

const callAudioBridge = {
  start(mode: string) { if (mode === 'incoming' || mode === 'outgoing_online' || mode === 'outgoing_offline') startRinging(mode); },
  stop() { stopRinging(); void setSpeakerphone(false); },
  setSpeakerphone,
  playMessageTone,
};

export default callAudioBridge;
