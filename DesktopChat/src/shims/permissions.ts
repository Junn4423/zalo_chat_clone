export const RESULTS = {GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked', UNAVAILABLE: 'unavailable'};
export const PERMISSIONS = {ANDROID: {CAMERA: 'camera', RECORD_AUDIO: 'microphone'}, IOS: {CAMERA: 'camera', MICROPHONE: 'microphone'}, CAMERA: 'camera', MICROPHONE: 'microphone', LOCATION: 'location'};
export async function request(_permission?: any) { return RESULTS.GRANTED; }
export async function check(_permission?: any) { return RESULTS.GRANTED; }
export async function openSettings() { window.open('ms-settings:privacy-webcam', '_blank'); }
