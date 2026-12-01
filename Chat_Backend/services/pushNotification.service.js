import {readFileSync} from 'node:fs';
import {cert, getApps, initializeApp} from 'firebase-admin/app';
import {getMessaging} from 'firebase-admin/messaging';
import PushDeviceToken from '../models/PushDeviceToken.js';

let firebaseApp;
let firebaseUnavailableLogged = false;

function getFirebaseMessaging() {
  if (firebaseApp) return getMessaging(firebaseApp);
  const rawJson = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const keyPath = String(process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '').trim();
  if (!rawJson && !keyPath) {
    if (!firebaseUnavailableLogged) {
      console.info('[Push] FCM disabled: Firebase service-account credentials are not configured.');
      firebaseUnavailableLogged = true;
    }
    return null;
  }
  try {
    const serviceAccount = rawJson ? JSON.parse(rawJson) : JSON.parse(readFileSync(keyPath, 'utf8'));
    firebaseApp = getApps().find(app => app.name === 'mobilechat-push') || initializeApp({
      credential: cert(serviceAccount),
    }, 'mobilechat-push');
    return getMessaging(firebaseApp);
  } catch (error) {
    console.error('[Push] Firebase initialization failed:', error?.message || 'invalid credentials');
    return null;
  }
}

export async function sendIncomingCallPush({userIds, roomId, from, signal}) {
  const messaging = getFirebaseMessaging();
  if (!messaging || !Array.isArray(userIds) || userIds.length === 0) return;

  const devices = await PushDeviceToken.find({userId: {$in: userIds}}).select('userId token').lean();
  if (!devices.length) return;
  const data = {
    type: 'incoming_call',
    roomId: String(roomId),
    from: String(from),
    callId: String(signal.callId),
    video: signal.video ? 'true' : 'false',
    group: signal.group ? 'true' : 'false',
    participants: JSON.stringify(signal.participants || []),
  };

  for (let offset = 0; offset < devices.length; offset += 500) {
    const chunk = devices.slice(offset, offset + 500);
    try {
      const result = await messaging.sendEachForMulticast({
        tokens: chunk.map(device => device.token),
        data,
        android: {
          priority: 'high',
          ttl: 32_000,
          collapseKey: 'incoming_call',
        },
      });
      const invalidTokens = [];
      result.responses.forEach((response, index) => {
        const code = response.error?.code || '';
        if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token')) {
          invalidTokens.push(chunk[index].token);
        }
      });
      if (invalidTokens.length) await PushDeviceToken.deleteMany({token: {$in: invalidTokens}});
    } catch (error) {
      console.error('[Push] Incoming call push failed:', error?.message || 'unknown error');
    }
  }
}
