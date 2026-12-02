import {isTauri} from '@tauri-apps/api/core';
import {getNotificationPreferences} from '../mobile/services/notificationPreferences';
import callAudioBridge from './callAudio';

type NotificationOptions = {title?: string; message?: string; body?: string; [key: string]: any};
let notificationHandler: ((notification: any) => void) | undefined;
let actionListener: Promise<void> | undefined;
const MESSAGE_SOUND = 'C:\\Windows\\Media\\Windows Notify System Generic.wav';
const CALL_SOUND = 'C:\\Windows\\Media\\Ring01.wav';

function requestDesktopAttention() {
  if (typeof navigator.vibrate === 'function' && navigator.vibrate(200)) return;
  if (isTauri()) void import('@tauri-apps/api/window').then(({getCurrentWindow, UserAttentionType}) =>
    getCurrentWindow().requestUserAttention(UserAttentionType.Critical),
  ).catch(error => console.warn('Could not request desktop attention', error));
}

function listenForNotificationActions() {
  if (!isTauri()) return Promise.resolve();
  actionListener ||= import('@tauri-apps/plugin-notification').then(async ({onAction}) => {
    await onAction(() => {
      void import('@tauri-apps/api/window').then(async ({getCurrentWindow}) => {
        const current = getCurrentWindow();
        await current.show();
        await current.unminimize();
        await current.setFocus();
      }).catch(error => console.warn('Không thể mở SOF CHAT từ thông báo', error));
    });
  }).catch(error => {
    actionListener = undefined;
    console.warn('Không thể đăng ký thao tác thông báo SOF CHAT', error);
  });
  return actionListener;
}

async function tauriNotifications() {
  if (!isTauri()) return null;
  return import('@tauri-apps/plugin-notification');
}

const PushNotification = {
  configure(options: {onNotification?: (notification: any) => void} = {}) { notificationHandler = options.onNotification; },
  createChannel(_options: any, callback?: (created: boolean) => void) { callback?.(true); },
  async requestPermissions() {
    try {
      const native = await tauriNotifications();
      if (native) {
        await listenForNotificationActions();
        if (await native.isPermissionGranted()) return true;
        return (await native.requestPermission()) === 'granted';
      }
      if (!('Notification' in window)) return false;
      return (await Notification.requestPermission()) === 'granted';
    } catch { return false; }
  },
  localNotification(options: NotificationOptions) {
    void (async () => {
      if (options.vibrate) requestDesktopAttention();
      if (options.playSound && !isTauri()) callAudioBridge.playMessageTone();
      const body = options.message || options.body || '';
      try {
        const native = await tauriNotifications();
        if (native) {
          await listenForNotificationActions();
          if (await native.isPermissionGranted()) {
            native.sendNotification({
              title: options.title || 'SOF CHAT',
              body,
              sound: options.playSound ? MESSAGE_SOUND : undefined,
              silent: options.playSound === false,
            });
          }
          return;
        }
        if ('Notification' in window && Notification.permission === 'granted') {
          const notification = new Notification(options.title || 'SOF CHAT', {body, icon: '/icon.png'});
          notification.onclick = () => { window.focus(); notificationHandler?.(options); notification.close(); };
        }
      } catch (error) { console.warn('Không thể hiện thông báo SOF CHAT', error); }
    })();
  },
  cancelAllLocalNotifications() {},
  setApplicationIconBadgeNumber(total: number) { document.title = total > 0 ? `(${total > 99 ? '99+' : total}) SOF CHAT` : 'SOF CHAT'; },
  async showIncomingCall(callerName: string, video: boolean, accountId?: string) {
    const preferences = getNotificationPreferences(accountId);
    if (!preferences.enabled) return;
    const title = video ? 'Cuộc gọi video đến' : 'Cuộc gọi thoại đến';
    const body = preferences.previewEnabled ? `${callerName} đang gọi cho bạn` : 'Bạn có cuộc gọi đến';
    try {
      const native = await tauriNotifications();
      if (native) {
        await listenForNotificationActions();
        if (await native.isPermissionGranted()) native.sendNotification({title, body, sound: CALL_SOUND, extra: {kind: 'incoming-call'}});
        return;
      }
      if ('Notification' in window && Notification.permission === 'granted') {
        const notification = new Notification(title, {body, icon: '/icon.png'});
        notification.onclick = () => { window.focus(); notificationHandler?.({kind: 'incoming-call'}); notification.close(); };
      }
    } catch (error) { console.warn('Không thể hiện thông báo cuộc gọi đến', error); }
  },
};

void listenForNotificationActions();

export default PushNotification;
