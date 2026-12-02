import React from 'react';
import * as Web from 'react-native-web';
import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {rememberPickedFile} from './mediaRegistry';
import callAudioBridge from './callAudio';

const browserAppState = {
  get currentState() { return document.visibilityState === 'visible' ? 'active' : 'background'; },
  addEventListener(_event: string, listener: (state: string) => void) {
    const update = () => listener(document.visibilityState === 'visible' ? 'active' : 'background');
    document.addEventListener('visibilitychange', update);
    return {remove: () => document.removeEventListener('visibilitychange', update)};
  },
};

const browserAlert = {
  alert(title: string, message?: string, buttons?: Array<{text?: string; style?: string; onPress?: () => void}>) {
    const text = [title, message].filter(Boolean).join('\n\n');
    if (!buttons?.length) { window.alert(text); return; }
    document.querySelector('dialog.sofchat-action-dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.className = 'sofchat-action-dialog';
    dialog.setAttribute('aria-label', title || 'SOF CHAT');
    dialog.style.cssText = 'width:min(400px,calc(100vw - 36px));padding:24px;border:1px solid #e5eaf0;border-radius:16px;background:#fff;color:#253448;box-shadow:0 24px 70px #10243b33;font:14px/1.45 Segoe UI,Arial,sans-serif;';
    const heading = document.createElement('h2');
    heading.textContent = title || 'SOF CHAT';
    heading.style.cssText = 'margin:0 0 8px;font-size:17px;font-weight:650;';
    dialog.appendChild(heading);
    if (message) {
      const body = document.createElement('p');
      body.textContent = message;
      body.style.cssText = 'margin:0 0 18px;color:#64748b;white-space:pre-wrap;';
      dialog.appendChild(body);
    }
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
    buttons.forEach(button => {
      const action = document.createElement('button');
      action.type = 'button';
      action.textContent = button.text || 'OK';
      action.style.cssText = button.style === 'cancel'
        ? 'min-height:40px;padding:8px 12px;border:1px solid #e5eaf0;border-radius:9px;background:#fff;color:#526174;text-align:left;'
        : 'min-height:40px;padding:8px 12px;border:0;border-radius:9px;background:#f3f7fb;color:#253448;text-align:left;';
      action.addEventListener('click', () => {
        dialog.close();
        button.onPress?.();
      });
      actions.appendChild(action);
    });
    dialog.appendChild(actions);
    dialog.addEventListener('close', () => dialog.remove(), {once: true});
    document.body.appendChild(dialog);
    dialog.showModal();
  },
};

export const Alert = browserAlert;
export const AppState = browserAppState;
export const NativeModules: Record<string, any> = {};
export const PermissionsAndroid = {
  PERMISSIONS: {POST_NOTIFICATIONS: 'notifications', RECORD_AUDIO: 'microphone', CAMERA: 'camera', ACCESS_FINE_LOCATION: 'location', ACCESS_COARSE_LOCATION: 'location'},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again', UNAVAILABLE: 'unavailable'},
  async check(_permission?: string) { return 'granted'; },
  async request(permission: string, _rationale?: any) {
    if (permission === 'microphone' || permission === 'camera') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({audio: permission === 'microphone', video: permission === 'camera'});
        stream.getTracks().forEach(track => track.stop());
        return 'granted';
      } catch (error: any) {
        if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') return 'unavailable';
        return 'denied';
      }
    }
    if (permission === 'location') return new Promise(resolve => navigator.geolocation?.getCurrentPosition(() => resolve('granted'), () => resolve('denied')));
    return 'granted';
  },
  async requestMultiple(permissions: string[]) {
    const result: Record<string, string> = {};
    for (const permission of permissions) result[permission] = await this.request(permission);
    return result;
  },
};
export const Linking = {
  async openURL(url: string, fileName?: string, headers?: Record<string, string>) {
    if (isTauri()) {
      if (fileName || /^(blob:|data:|file:)/i.test(url)) {
        const {openDesktopFile} = await import('./fileOpening');
        await openDesktopFile(url, fileName, headers);
      } else {
        const {openUrl} = await import('@tauri-apps/plugin-opener');
        await openUrl(url);
      }
      return;
    }
    if (fileName || /^(blob:|data:)/i.test(url)) {
      const {openDesktopFile} = await import('./fileOpening');
      await openDesktopFile(url, fileName);
      return;
    }
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened && !url.startsWith('mobilechat:')) throw new Error('Trình duyệt đã chặn cửa sổ mở liên kết.');
  },
  async canOpenURL(url: string) { return Boolean(url); },
  async getInitialURL() { return window.location.href; },
  addEventListener(_event: string, _listener: (event: {url: string}) => void) { return {remove() {}}; },
  async openSettings() { window.open('ms-settings:privacy-webcam', '_blank'); },
};
export const Share = {
  async share(payload: {message?: string; url?: string; title?: string}) {
    const text = [payload.message, payload.url].filter(Boolean).join('\n');
    if (navigator.share) await navigator.share({title: payload.title, text});
    else if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else window.prompt('Sao chép nội dung để chia sẻ', text);
    return {action: 'sharedAction'};
  },
};
export const Vibration = {vibrate(pattern?: number | number[]) {
  if (typeof navigator.vibrate === 'function' && navigator.vibrate(pattern || 200)) return;
  if (isTauri()) void import('@tauri-apps/api/window').then(({getCurrentWindow, UserAttentionType}) =>
    getCurrentWindow().requestUserAttention(UserAttentionType.Critical),
  ).catch(error => console.warn('Could not request desktop attention', error));
}};
export const StatusBar = Object.assign(function DesktopStatusBar(_props: any) { return null; }, {setBarStyle() {}, setBackgroundColor() {}, currentHeight: 0}) as React.ComponentType<any> & {setBarStyle: (...args: any[]) => void; setBackgroundColor: (...args: any[]) => void; currentHeight: number};
const RN: any = Web;
export const View = RN.View;
export const Text = RN.Text;
export const TextInput = RN.TextInput;
export type TextInput = any;
export const TouchableOpacity = RN.TouchableOpacity;
export const SafeAreaView = RN.SafeAreaView;
export const KeyboardAvoidingView = RN.KeyboardAvoidingView;
export const ScrollView = RN.ScrollView;
export type ScrollView = any;
export const Modal = RN.Modal;
export const Image = RN.Image;
export const FlatList = RN.FlatList;
export type FlatList<T = any> = any;
export const RefreshControl = RN.RefreshControl;
export const ActivityIndicator = RN.ActivityIndicator;
export const Switch = RN.Switch;
export const Keyboard = RN.Keyboard;
export const Dimensions = RN.Dimensions;
export const StyleSheet = RN.StyleSheet;
export const useWindowDimensions = RN.useWindowDimensions;
export const Platform = {...RN.Platform, OS: 'web', Version: 1};

let recorder: MediaRecorder | null = null;
let recorderStream: MediaStream | null = null;
let recorderChunks: BlobPart[] = [];
let recorderStartedAt = 0;
NativeModules.MobileChatVoiceRecorder = {
  async startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('Thiết bị không hỗ trợ ghi âm trên trình duyệt này.');
    recorderStream = await navigator.mediaDevices.getUserMedia({audio: true});
    recorderChunks = [];
    recorder = new MediaRecorder(recorderStream);
    recorder.ondataavailable = event => { if (event.data.size) recorderChunks.push(event.data); };
    recorder.start();
    recorderStartedAt = Date.now();
    return true;
  },
  async stopRecording() {
    if (!recorder) throw new Error('Chưa bắt đầu ghi âm.');
    const activeRecorder = recorder;
    await new Promise<void>(resolve => { activeRecorder.addEventListener('stop', () => resolve(), {once: true}); activeRecorder.stop(); });
    const blob = new Blob(recorderChunks, {type: activeRecorder.mimeType || 'audio/webm'});
    recorderStream?.getTracks().forEach(track => track.stop());
    recorder = null; recorderStream = null;
    const uri = URL.createObjectURL(blob);
    rememberPickedFile(uri, blob);
    return {uri, fileName: `voice-${Date.now()}.webm`, type: blob.type || 'audio/webm', duration: Math.max(1, Math.round((Date.now() - recorderStartedAt) / 1000))};
  },
  async cancelRecording() {
    if (recorder?.state === 'recording') recorder.stop();
    recorderStream?.getTracks().forEach(track => track.stop());
    recorder = null; recorderStream = null; recorderChunks = [];
    return true;
  },
};

const getPosition = (options: PositionOptions = {}) => new Promise<GeolocationPosition>((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('Vị trí không được trình duyệt hỗ trợ.')); return; }
  navigator.geolocation.getCurrentPosition(resolve, reject, {enableHighAccuracy: true, timeout: 15000, maximumAge: 0, ...options});
});
const locationWatches = new Map<string, number>();
NativeModules.MobileChatLocation = {
  async getCurrentLocation() { const value = await getPosition({maximumAge: 30000}); return {latitude: value.coords.latitude, longitude: value.coords.longitude, accuracy: value.coords.accuracy, timestamp: value.timestamp}; },
  async getFreshLocation() { const value = await getPosition(); return {latitude: value.coords.latitude, longitude: value.coords.longitude, accuracy: value.coords.accuracy, timestamp: value.timestamp}; },
  async startLiveLocationService(roomId: string, sessionId: string) {
    if (locationWatches.has(sessionId) || !navigator.geolocation) return true;
    const watchId = navigator.geolocation.watchPosition(position => {
      window.dispatchEvent(new CustomEvent('sofchat:location', {detail: {roomId, sessionId, latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy}}));
    }, () => undefined, {enableHighAccuracy: true, maximumAge: 5000});
    locationWatches.set(sessionId, watchId);
    return true;
  },
  async stopLiveLocationService(sessionId: string) { const id = locationWatches.get(sessionId); if (id !== undefined) navigator.geolocation?.clearWatch(id); locationWatches.delete(sessionId); return true; },
};
NativeModules.MobileChatCallAudio = {
  ...callAudioBridge,
  showIncomingCall(callerName: string, video: boolean, _useFullScreen: boolean, accountId?: string) {
    if (_useFullScreen) {
      void import('./pushNotifications').then(({default: notifications}) => notifications.showIncomingCall(callerName, video, accountId));
    }
  },
  dismissIncomingCall() {},
};
NativeModules.MobileChatCallKeepAlive = {async shouldRestoreCallSession() { return false; }, async getSession() { return null; }, async start() { return true; }, stop() {}, setAppActive() {}, async consumePendingIncomingCall() { return null; }, dismissIncomingCall() {}, async getFirebaseToken() { return null; }, async requestBackgroundCallExemption() { return true; }};
let activeBubbleRoomId = '';
NativeModules.MobileChatBubble = {
  async showBubble(roomId: string, title: string, preview: string, chatType: string) {
    if (!isTauri()) return false;
    const {invoke} = await import('@tauri-apps/api/core');
    activeBubbleRoomId = String(roomId || '');
    return invoke<boolean>('show_chat_bubble', {roomId, title, preview, chatType});
  },
  dismissBubble(roomId?: string) {
    if (roomId && activeBubbleRoomId && String(roomId) !== activeBubbleRoomId) return;
    activeBubbleRoomId = '';
    if (isTauri()) void import('@tauri-apps/api/core').then(({invoke}) => invoke('dismiss_chat_bubble')).catch(() => undefined);
  },
  dismissAllBubbles() {
    activeBubbleRoomId = '';
    if (isTauri()) void import('@tauri-apps/api/core').then(({invoke}) => invoke('dismiss_chat_bubble')).catch(() => undefined);
  },
};
NativeModules.MobileChatUnreadBadge = {setUnreadCount(total: number) {
  const title = total > 0 ? `(${total > 99 ? '99+' : total}) SOF CHAT` : 'SOF CHAT';
  document.title = title;
  if (isTauri()) void getCurrentWindow().setTitle(title).catch(() => undefined);
}};
async function resizeImageBlob(source: Blob, maxSide = 1024, maxBytes = 512 * 1024) {
  const bitmap = await createImageBitmap(source);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  let width = Math.max(1, Math.round(bitmap.width * scale));
  let height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close(); throw new Error('Không thể nén ảnh.'); }
  let result: Blob | null = null;
  for (let round = 0; round < 6; round += 1) {
    canvas.width = width; canvas.height = height;
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    for (let quality = 0.86; quality >= 0.3; quality -= 0.12) {
      result = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (result && result.size <= maxBytes) { bitmap.close(); return result; }
    }
    width = Math.max(256, Math.round(width * 0.78));
    height = Math.max(256, Math.round(height * 0.78));
  }
  bitmap.close();
  if (!result) throw new Error('Không thể nén ảnh.');
  return result;
}
NativeModules.MobileChatAvatarImage = {
  async compress(base64: string) {
    const value = base64.startsWith('data:') ? base64 : `data:image/jpeg;base64,${base64}`;
    const blob = await resizeImageBlob(await (await fetch(value)).blob(), 1024, 512 * 1024);
    return await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.readAsDataURL(blob); });
  },
  async compressForAvatar(uri: string, maxBytes = 512 * 1024) {
    const blob = await resizeImageBlob(await (await fetch(uri)).blob(), 768, maxBytes);
    const file = new File([blob], `avatar-${Date.now()}.jpg`, {type: 'image/jpeg'});
    const localUri = URL.createObjectURL(file);
    rememberPickedFile(localUri, file);
    return {uri: localUri, name: file.name, type: file.type, size: file.size};
  },
};
