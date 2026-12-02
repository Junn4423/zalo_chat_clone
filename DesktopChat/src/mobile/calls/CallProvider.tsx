import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {AppState, Alert, Image, Modal, NativeModules, PermissionsAndroid, Platform, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {mediaDevices, MediaStream, RTCIceCandidate, RTCPeerConnection, RTCSessionDescription, RTCView} from 'react-native-webrtc';
import Icon from 'react-native-vector-icons/FontAwesome';
import {useAuthStore} from '../auth/store/login.store';
import {connectSocket} from '../utils/socket';
import {getHiddenChatAccessToken} from '../services/hiddenChatAccess';
import {resolveAvatarUri} from '../utils/avatar';
import constants from '../contents/Api_URL';
import {canStartPeerOffer, hasPendingPeerNegotiation, recordPeerOffer, requestPeerNegotiation} from './peerNegotiation';

type Phase = 'incoming' | 'ringing' | 'connecting' | 'connected';
type Participant = {id: string; name: string; avatar?: string; muted?: boolean};
type Call = {id: string; roomId: string; peer: string; video: boolean; localVideoIntent?: boolean; group: boolean; joined: boolean; phase: Phase; peerOnline?: boolean; participants: Participant[]};
type Signal = {
  kind: 'invite' | 'accept' | 'decline' | 'busy' | 'end' | 'member-left' | 'offer' | 'answer' | 'candidate' | 'camera' | 'microphone';
  callId: string; video?: boolean; muted?: boolean; group?: boolean; sdp?: any; candidate?: any; to?: string; participants?: Participant[];
};
type SignalEvent = {roomId: string; from: string; signal: Signal};
type PeerState = {
  connection: any;
  remoteReady: boolean;
  pendingCandidates: any[];
  makingOffer?: boolean;
  isSettingRemoteAnswerPending?: boolean;
  ignoreOffer?: boolean;
  polite?: boolean;
  negotiationRevision?: number;
  negotiatedRevision?: number;
};
type RemoteStream = {id: string; stream: MediaStream};
type StartCall = (roomId: string, peer: string, video: boolean, roomType: string) => void;
const CallContext = createContext<StartCall>(() => {});
export const useStartCall = () => useContext(CallContext);
const iceServers = [{urls: 'stun:stun.l.google.com:19302'}];

async function createPeerOffer(
  call: Call,
  participantId: string,
  peer: PeerState,
  isCurrentCall: (callId: string) => boolean,
  emit: (activeCall: Call, payload: Omit<Signal, 'callId'>) => void,
  requestNegotiation = true,
) {
  const connection = peer.connection;
  if (!isCurrentCall(call.id)) return;
  if (requestNegotiation) requestPeerNegotiation(peer);
  const revision = peer.negotiationRevision || 0;
  if (!canStartPeerOffer(peer, connection.signalingState)) return;
  peer.makingOffer = true;
  try {
    const offer = await connection.createOffer();
    if (!isCurrentCall(call.id) || connection.signalingState !== 'stable') return;
    await connection.setLocalDescription(offer);
    recordPeerOffer(peer, revision);
    if (isCurrentCall(call.id)) {
      emit(call, {kind: 'offer', to: participantId, sdp: connection.localDescription || offer});
    }
  } catch (error) {
    console.warn('Unable to negotiate media with participant', participantId, error);
  } finally {
    peer.makingOffer = false;
  }
}

const callAudio = NativeModules.MobileChatCallAudio as {
  start: (mode: string) => void;
  stop: () => void;
  setSpeakerphone?: (enabled: boolean) => void | boolean | Promise<boolean>;
  showIncomingCall?: (callerName: string, video: boolean, useFullScreen: boolean, accountId?: string) => void;
  dismissIncomingCall?: () => void;
} | undefined;
const callKeepAlive = NativeModules.MobileChatCallKeepAlive as {
  start: (token: string, userId: string, sessionJson: string) => Promise<boolean>;
  stop: () => void;
  setAppActive: (active: boolean) => void;
  consumePendingIncomingCall: () => Promise<string | null>;
  dismissIncomingCall: (callId: string) => void;
  getFirebaseToken: () => Promise<string | null>;
  requestBackgroundCallExemption: () => Promise<boolean>;
} | undefined;

const normalizeParticipants = (items?: Participant[]) => {
  if (!Array.isArray(items)) return [];
  const unique = new Map<string, Participant>();
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id) {
      unique.set(item.id, {id: item.id, name: item.name || 'Thành viên', avatar: item.avatar || '', muted: item.muted === true});
    }
  }
  return Array.from(unique.values());
};

export function CallProvider({children}: {children: React.ReactNode}) {
  const auth = useAuthStore(state => state.auth);
  const [call, setCall] = useState<Call | null>(null);
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<RemoteStream[]>([]);
  const [muted, setMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [remoteCameraEnabled, setRemoteCameraEnabled] = useState<Record<string, boolean>>({});
  const [remoteMuted, setRemoteMuted] = useState<Record<string, boolean>>({});
  const current = useRef<Call | null>(null);
  const peerConnections = useRef<Map<string, PeerState>>(new Map());
  const localRef = useRef<MediaStream | null>(null);
  const localPromise = useRef<Promise<MediaStream> | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const update = useCallback((next: Call | null) => { current.current = next; if (mounted.current) setCall(next); }, []);
  const closePeer = useCallback((participantId: string) => {
    const peer = peerConnections.current.get(participantId);
    if (peer) {
      peer.connection.onicecandidate = null;
      peer.connection.ontrack = null;
      peer.connection.oniceconnectionstatechange = null;
      peer.connection.close();
      peerConnections.current.delete(participantId);
    }
    if (mounted.current) setRemoteStreams(items => items.filter(item => item.id !== participantId));
  }, []);
  const release = useCallback(() => {
    current.current = null;
    callAudio?.stop();
    callAudio?.dismissIncomingCall?.();
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = null;
    for (const peerId of Array.from(peerConnections.current.keys())) closePeer(peerId);
    peerConnections.current.clear();
    localRef.current?.getTracks().forEach(track => track.stop());
    localRef.current = null;
    localPromise.current = null;
    if (mounted.current) { setCall(null); setLocal(null); setRemoteStreams([]); setMuted(false); setCameraEnabled(true); setSpeakerOn(false); setRemoteCameraEnabled({}); setRemoteMuted({}); }
  }, [closePeer]);
  const emitSignal = useCallback((c: Call, payload: Omit<Signal, 'callId'>, callback?: (error: Error | null, result?: any) => void) => {
    if (!auth?.user?.username || !auth.token) return;
    const s = connectSocket(auth.user.username, auth.token);
    if (!s.connected) { callback?.(new Error('Socket disconnected')); return; }
    const outgoing = {roomId: c.roomId, signal: {...payload, callId: c.id}, hiddenChatAccessToken: getHiddenChatAccessToken() || undefined};
    if (callback) s.timeout(5000).emit('webrtc-signal', outgoing, callback);
    else s.emit('webrtc-signal', outgoing);
  }, [auth?.user?.username, auth?.token]);
  const finish = useCallback((kind: 'end' | 'decline' = 'end') => {
    const c = current.current;
    if (c) emitSignal(c, {kind});
    release();
  }, [emitSignal, release]);
  const expire = useCallback((c: Call) => {
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = setTimeout(() => {
      if (current.current?.id === c.id) {
        finish(c.phase === 'incoming' ? 'decline' : 'end');
        Alert.alert('Cuộc gọi kết thúc', 'Không kết nối được cuộc gọi.');
      }
    }, 45000);
  }, [finish]);
  const handleIncomingInvite = useCallback(({roomId, from, signal: data}: SignalEvent) => {
    if (!data?.callId || from === auth?.user?.username) return;
    const existing = current.current;
    if (existing) {
      if (existing.id !== data.callId) {
        emitSignal({...existing, id: data.callId, roomId, group: !!data.group}, {kind: 'busy', to: from});
      }
      callKeepAlive?.dismissIncomingCall(data.callId);
      return;
    }
    const participants = normalizeParticipants(data.participants);
    setRemoteMuted(Object.fromEntries(participants.filter(item => item.id !== auth?.user?.username).map(item => [item.id, item.muted === true])));
    const incoming: Call = {
      id: data.callId,
      roomId,
      peer: participants.find(item => item.id === from)?.name || from,
      video: !!data.video,
      localVideoIntent: !!data.video,
      group: !!data.group,
      joined: false,
      phase: 'incoming',
      participants,
    };
    update(incoming);
    expire(incoming);
    callAudio?.showIncomingCall?.(incoming.peer, incoming.video, AppState.currentState !== 'active', auth?.user?.username);
    callAudio?.start('incoming');
    callKeepAlive?.dismissIncomingCall(incoming.id);
  }, [auth?.user?.username, emitSignal, expire, update]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (!auth?.token || !auth.user?.username) {
      // The call presence service belongs to the authenticated session, not to
      // the React screen lifecycle. Stop it only when the user actually logs out.
      callKeepAlive?.stop();
      return;
    }
    let active = true;
    const startPresence = async () => {
      try {
        if (Number(Platform.Version) >= 33) {
          const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
          if (!(await PermissionsAndroid.check(permission))) await PermissionsAndroid.request(permission);
        }
        if (!active) return;
        await callKeepAlive?.start(auth.token, auth.user.username, JSON.stringify(auth));
        await callKeepAlive?.requestBackgroundCallExemption();
        const firebaseToken = await callKeepAlive?.getFirebaseToken();
        if (active && firebaseToken) {
          void fetch(constants.API_URLS.PUSH_TOKEN, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}`},
            body: JSON.stringify({token: firebaseToken, platform: 'android'}),
          }).catch(error => console.warn('Unable to register background call notifications', error));
        }
        callKeepAlive?.setAppActive(AppState.currentState === 'active');
      } catch (error) {
        console.warn('Unable to start background call presence', error);
      }
    };
    const consumePending = async () => {
      try {
        const json = await callKeepAlive?.consumePendingIncomingCall();
        if (active && json) handleIncomingInvite(JSON.parse(json) as SignalEvent);
      } catch (error) {
        console.warn('Unable to resume incoming call notification', error);
      }
    };
    const appStateSubscription = AppState.addEventListener('change', state => {
      callKeepAlive?.setAppActive(state === 'active');
      if (state === 'active') void consumePending();
    });
    void startPresence();
    if (AppState.currentState === 'active') void consumePending();
    return () => {
      active = false;
      appStateSubscription.remove();
    };
  }, [auth?.token, auth?.user?.username, handleIncomingInvite]);

  const requestMedia = useCallback(async (video: boolean) => {
    if (Platform.OS === 'android') {
      const audio = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      const camera = video
        ? await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA)
        : PermissionsAndroid.RESULTS.GRANTED;
      if (audio !== PermissionsAndroid.RESULTS.GRANTED || camera !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('Cần quyền micro và camera để thực hiện cuộc gọi.');
      }
    }
    return mediaDevices.getUserMedia({audio: true, video});
  }, []);
  const ensureLocal = useCallback(async (c: Call) => {
    if (localRef.current) return localRef.current;
    if (!localPromise.current) localPromise.current = requestMedia(c.localVideoIntent ?? c.video);
    const stream = await localPromise.current;
    if (current.current?.id !== c.id) { stream.getTracks().forEach(track => track.stop()); throw new Error('Cuộc gọi đã kết thúc.'); }
    localRef.current = stream;
    localPromise.current = null;
    if (mounted.current) setLocal(stream);
    return stream;
  }, [requestMedia]);
  const ensurePeer = useCallback(async (c: Call, participant: Participant): Promise<PeerState> => {
    const existing = peerConnections.current.get(participant.id);
    if (existing) return existing;
    const stream = await ensureLocal(c);
    if (current.current?.id !== c.id) throw new Error('Cuộc gọi đã kết thúc.');
    const raced = peerConnections.current.get(participant.id);
    if (raced) return raced;
    const connection = new RTCPeerConnection({iceServers}) as any;
    const peer: PeerState = {
      connection,
      remoteReady: false,
      pendingCandidates: [],
      makingOffer: false,
      isSettingRemoteAnswerPending: false,
      ignoreOffer: false,
      polite: String(auth?.user?.username || '').localeCompare(participant.id) > 0,
      negotiationRevision: 0,
      negotiatedRevision: 0,
    };
    peerConnections.current.set(participant.id, peer);
    stream.getTracks().forEach(track => connection.addTrack(track, stream));
    connection.onicecandidate = (event: any) => {
      if (event.candidate && current.current?.id === c.id) emitSignal(c, {kind: 'candidate', to: participant.id, candidate: event.candidate});
    };
    connection.ontrack = (event: any) => {
      const remote = event.streams?.[0];
      if (remote && current.current?.id === c.id) {
        if (mounted.current) setRemoteStreams(items => [...items.filter(item => item.id !== participant.id), {id: participant.id, stream: remote}]);
        if (timeout.current) clearTimeout(timeout.current);
        const active = current.current;
        if (active?.id === c.id) update({...active, phase: 'connected'});
      }
    };
    connection.oniceconnectionstatechange = () => {
      if (connection.iceConnectionState === 'failed' && current.current?.id === c.id) closePeer(participant.id);
    };
    connection.onsignalingstatechange = () => {
      const active = current.current;
      if (canStartPeerOffer(peer, connection.signalingState) && active?.id === c.id) {
        setTimeout(() => {
          const latest = current.current;
          if (latest?.id === c.id) void createPeerOffer(latest, participant.id, peer, callId => current.current?.id === callId, emitSignal, false);
        }, 0);
      }
    };
    return peer;
  }, [auth?.user?.username, closePeer, emitSignal, ensureLocal, update]);
  const negotiateWithParticipants = useCallback(async (c: Call, participants: Participant[]) => {
    const myId = auth?.user?.username;
    if (!myId) return;
    for (const participant of participants) {
      if (participant.id === myId || myId.localeCompare(participant.id) >= 0) continue;
      try {
        const peer = await ensurePeer(c, participant);
        await createPeerOffer(c, participant.id, peer, callId => current.current?.id === callId, emitSignal);
      } catch (error) {
        console.warn('Unable to start participant connection', participant.id, error);
      }
    }
  }, [auth?.user?.username, emitSignal, ensurePeer]);
  const flushCandidates = useCallback(async (peer: PeerState) => {
    const queued = peer.pendingCandidates.splice(0);
    for (const candidate of queued) await peer.connection.addIceCandidate(new RTCIceCandidate(candidate));
  }, []);
  const accept = async () => {
    const c = current.current;
    if (!c || c.phase !== 'incoming' || c.joined) return;
    callAudio?.stop();
    callAudio?.dismissIncomingCall?.();
    const connecting: Call = {...c, phase: 'connecting', joined: true};
    update(connecting); expire(connecting);
    try {
      await ensureLocal(connecting);
      if (current.current?.id !== c.id) return;
      emitSignal(connecting, {kind: 'accept'}, (error, result) => {
        if (current.current?.id !== c.id) return;
        if (error || !result?.success) {
          finish('decline');
          Alert.alert('Không thể nhận cuộc gọi', result?.error || 'Không thể tham gia cuộc gọi.');
          return;
        }
        const participants = normalizeParticipants(result.participants);
        setRemoteMuted(Object.fromEntries(participants.filter(item => item.id !== auth?.user?.username).map(item => [item.id, item.muted === true])));
        const joined = {...current.current!, participants, phase: 'connecting' as Phase};
        update(joined);
        void negotiateWithParticipants(joined, participants);
      });
    } catch (error: any) {
      if (current.current?.id === c.id) {
        finish('decline');
        Alert.alert('Không thể nhận cuộc gọi', error?.message || 'Không thể mở micro hoặc camera.');
      }
    }
  };
  const start: StartCall = (roomId, peerName, video, roomType) => {
    if (current.current) { Alert.alert('Đang có cuộc gọi', 'Hãy kết thúc cuộc gọi hiện tại trước.'); return; }
    if (!auth?.token || !auth.user?.username) return;
    const s = connectSocket(auth.user.username, auth.token);
    if (!s.connected) { Alert.alert('Chưa kết nối', 'Vui lòng kiểm tra mạng rồi thử lại.'); return; }
    const myParticipant = {id: auth.user.username, name: auth.user.name || auth.user.username};
    const c: Call = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      roomId,
      peer: peerName,
      video,
      localVideoIntent: video,
      group: roomType === 'group',
      joined: true,
      phase: 'ringing',
      peerOnline: undefined,
      participants: [myParticipant],
    };
    // Show the call screen immediately, but wait for server presence before
    // choosing online ringback versus the offline connection tone.
    update(c); expire(c);
    const sendInvite = () => emitSignal(c, {kind: 'invite', video, group: c.group}, (error, result) => {
      if (current.current?.id !== c.id || current.current.phase !== 'ringing') return;
      if (error || !result?.success) {
        release();
        Alert.alert('Kh\u00f4ng th\u1ec3 g\u1ecdi', result?.error || 'Kh\u00f4ng th\u1ec3 k\u1ebft n\u1ed1i \u0111\u1ec3 g\u1ecdi.');
        return;
      }
      const participants = normalizeParticipants(result.participants);
      setRemoteMuted(Object.fromEntries(participants.filter(item => item.id !== auth?.user?.username).map(item => [item.id, item.muted === true])));
      const peerOnline = !!result.peerOnline;
      callAudio?.start(peerOnline ? 'outgoing_online' : 'outgoing_offline');
      update({...current.current, peerOnline, participants});
    });
    if (video) {
      void ensureLocal(c).then(() => {
        if (current.current?.id === c.id) sendInvite();
      }).catch((error: any) => {
        if (current.current?.id !== c.id) return;
        release();
        Alert.alert('Không mở được camera', error?.message || 'Hãy cấp quyền camera và micro rồi thử gọi lại.');
      });
    } else sendInvite();
  };

  useEffect(() => {
    mounted.current = true;
    if (!auth?.token || !auth.user?.username) return;
    const username = auth.user.username;
    const myId = auth.user.username;
    const s = connectSocket(username, auth.token);
    const handle = async ({roomId, from, signal: data}: SignalEvent) => {
      if (!data?.callId || from === myId) return;
      let c = current.current;

      if (data.kind === 'invite') {
        handleIncomingInvite({roomId, from, signal: data});
        return;
      }
      if (!c || c.id !== data.callId || c.roomId !== roomId) return;
      if (data.to && data.to !== myId) return;

      if (data.kind === 'camera') {
        setRemoteCameraEnabled(previous => ({...previous, [from]: data.video !== false}));
        return;
      }
      if (data.kind === 'microphone') {
        setRemoteMuted(previous => ({...previous, [from]: data.muted === true}));
        if (Array.isArray(data.participants)) update({...c, participants: normalizeParticipants(data.participants)});
        return;
      }

      if (data.kind === 'end') {
        release();
        Alert.alert('Cuộc gọi kết thúc', 'Người gọi đã kết thúc cuộc gọi.');
        return;
      }
      if (data.kind === 'member-left') {
        closePeer(from);
        const participants = normalizeParticipants(data.participants).filter(item => item.id !== from);
        update({...c, participants});
        return;
      }
      if (data.kind === 'decline' || data.kind === 'busy') {
        if (!c.group) {
          release();
          Alert.alert('Cuộc gọi kết thúc', data.kind === 'busy' ? 'Người nhận đang bận.' : 'Người nhận đã từ chối.');
        }
        return;
      }

      try {
        if (data.kind === 'accept') {
          const participants = normalizeParticipants(data.participants);
          if (c.phase === 'ringing') callAudio?.stop();
          const next: Call = {...c, participants, phase: c.phase === 'ringing' ? 'connecting' : c.phase};
          update(next);
          if (next.joined) void negotiateWithParticipants(next, participants);
        } else if (data.kind === 'offer' && data.sdp) {
          if (typeof data.sdp.sdp === 'string' && /(?:^|\r?\n)m=video [1-9]/.test(data.sdp.sdp) && !c.video) {
            c = {...c, video: true};
            update(c);
          }
          const participant = normalizeParticipants(c.participants).find(item => item.id === from) || {id: from, name: from};
          const peer = await ensurePeer(c, participant);
          const readyForOffer = !peer.makingOffer && (peer.connection.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
          const offerCollision = data.sdp.type === 'offer' && !readyForOffer;
          peer.ignoreOffer = !peer.polite && offerCollision;
          if (peer.ignoreOffer) return;
          if (offerCollision) {
            requestPeerNegotiation(peer);
            await peer.connection.setLocalDescription({type: 'rollback'});
          }
          peer.isSettingRemoteAnswerPending = data.sdp.type === 'answer';
          await peer.connection.setRemoteDescription(new RTCSessionDescription(data.sdp));
          peer.isSettingRemoteAnswerPending = false;
          peer.ignoreOffer = false;
          peer.remoteReady = true;
          await flushCandidates(peer);
          const answer = await peer.connection.createAnswer();
          await peer.connection.setLocalDescription(answer);
          if (current.current?.id === c.id) emitSignal(c, {kind: 'answer', to: from, sdp: answer});
          // If this peer rolled back its offer (or changed tracks while the
          // incoming offer was being applied), carry those still-pending
          // media changes in a follow-up offer after answering.
          if (hasPendingPeerNegotiation(peer)) {
            await createPeerOffer(c, from, peer, callId => current.current?.id === callId, emitSignal, false);
          }
        } else if (data.kind === 'answer' && data.sdp) {
          const peer = peerConnections.current.get(from);
          if (!peer) return;
          peer.isSettingRemoteAnswerPending = true;
          await peer.connection.setRemoteDescription(new RTCSessionDescription(data.sdp));
          peer.isSettingRemoteAnswerPending = false;
          peer.remoteReady = true;
          await flushCandidates(peer);
          if (hasPendingPeerNegotiation(peer)) {
            await createPeerOffer(c, from, peer, callId => current.current?.id === callId, emitSignal, false);
          }
        } else if (data.kind === 'candidate' && data.candidate) {
          const peer = peerConnections.current.get(from);
          if (peer?.ignoreOffer) return;
          if (peer && peer.remoteReady) await peer.connection.addIceCandidate(new RTCIceCandidate(data.candidate));
          else if (peer) peer.pendingCandidates.push(data.candidate);
          else {
            const participant = normalizeParticipants(c.participants).find(item => item.id === from) || {id: from, name: from};
            const created = await ensurePeer(c, participant);
            created.pendingCandidates.push(data.candidate);
          }
        }
      } catch (error) {
        console.warn('Call negotiation failed', error);
        if (current.current?.id === c.id) {
          closePeer(from);
          Alert.alert('Kết nối bị lỗi', 'Không thể thiết lập kết nối với thành viên.');
        }
      }
    };
    const onCallTimeout = ({roomId}: {roomId?: string}) => {
      const active = current.current;
      if (!active || String(active.roomId) !== String(roomId) || !['incoming', 'ringing'].includes(active.phase)) return;
      release();
      Alert.alert('Cuộc gọi nhỡ', 'Người nhận chưa trả lời cuộc gọi.');
    };
    const onCallError = ({roomId, error}: {roomId?: string; error?: string}) => {
      const active = current.current;
      if (!active || String(active.roomId) !== String(roomId)) return;
      release();
      Alert.alert('Cuộc gọi không thể tiếp tục', error || 'Quyền truy cập phòng chat đã hết hạn.');
    };
    const onHiddenRoomAccessEnded = ({roomId}: {roomId?: string}) => {
      const active = current.current;
      if (!active || String(active.roomId) !== String(roomId)) return;
      release();
      Alert.alert('Cuộc gọi đã kết thúc', 'Quyền truy cập trò chuyện ẩn đã hết hạn.');
    };
    const disconnect = () => {
      if (current.current) { release(); Alert.alert('Cuộc gọi kết thúc', 'Kết nối mạng bị gián đoạn.'); }
    };
    s.on('webrtc-signal', handle); s.on('call:timeout', onCallTimeout); s.on('call:error', onCallError);
    s.on('hiddenChatAccessExpired', onHiddenRoomAccessEnded); s.on('hiddenChatAccessRevoked', onHiddenRoomAccessEnded); s.on('disconnect', disconnect);
    return () => {
      const active = current.current;
      if (active && s.connected) emitSignal(active, {kind: active.phase === 'incoming' ? 'decline' : 'end'});
      mounted.current = false; s.off('webrtc-signal', handle); s.off('call:timeout', onCallTimeout); s.off('call:error', onCallError);
      s.off('hiddenChatAccessExpired', onHiddenRoomAccessEnded); s.off('hiddenChatAccessRevoked', onHiddenRoomAccessEnded); s.off('disconnect', disconnect); release();
    };
  }, [auth?.token, auth?.user?.id, auth?.user?.username, closePeer, emitSignal, ensurePeer, expire, flushCandidates, handleIncomingInvite, negotiateWithParticipants, release, update]);

  const toggleMute = () => {
    const next = !muted;
    localRef.current?.getAudioTracks().forEach(track => { track.enabled = !next; });
    setMuted(next);
    const active = current.current;
    if (active) emitSignal(active, {kind: 'microphone', muted: next});
  };
  const toggleSpeaker = async () => {
    const next = !speakerOn;
    const routed = await callAudio?.setSpeakerphone?.(next);
    if (routed === false) {
      Alert.alert('Không đổi được loa', 'Windows không cho phép SOF CHAT chuyển thiết bị phát âm. Hãy chọn loa trong cài đặt âm thanh của Windows.');
      return;
    }
    setSpeakerOn(next);
  };
  const enableCameraDuringAudioCall = async () => {
    const active = current.current;
    const stream = localRef.current;
    if (!active || !stream) return;
    try {
      const existingTrack = stream.getVideoTracks().find(track => track.readyState !== 'ended');
      if (existingTrack) {
        existingTrack.enabled = true;
        const upgraded = {...active, video: true, localVideoIntent: true};
        update(upgraded);
        setCameraEnabled(true);
        emitSignal(upgraded, {kind: 'camera', video: true});
        return;
      }
      if (Platform.OS === 'android') {
        const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
        if (result !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Cần cấp quyền camera để bật hình trong cuộc gọi.');
      }
      const cameraStream = await mediaDevices.getUserMedia({audio: false, video: {facingMode: 'user'}});
      const track = cameraStream.getVideoTracks()[0];
      if (!track || current.current?.id !== active.id) {
        cameraStream.getTracks().forEach(item => item.stop());
        return;
      }
      stream.addTrack(track);
      const upgraded = {...current.current!, video: true, localVideoIntent: true};
      update(upgraded);
      setLocal(stream);
      setCameraEnabled(true);
      emitSignal(upgraded, {kind: 'camera', video: true});

      for (const [participantId, peer] of peerConnections.current.entries()) {
        try {
          const videoTransceiver = peer.connection.getTransceivers?.()
            ?.find((item: any) => item.receiver?.track?.kind === 'video');
          const videoSender = peer.connection.getSenders?.()
            ?.find((item: any) => item.track?.kind === 'video') || videoTransceiver?.sender;
          if (videoSender?.replaceTrack) {
            await videoSender.replaceTrack(track);
            if (videoTransceiver) videoTransceiver.direction = 'sendrecv';
          } else {
            peer.connection.addTrack(track, stream);
          }
          await createPeerOffer(upgraded, participantId, peer, callId => current.current?.id === callId, emitSignal);
        } catch (error) {
          console.warn('Unable to add camera to call with participant', participantId, error);
        }
      }
    } catch (error: any) {
      Alert.alert('Không bật được camera', error?.message || 'Hãy cấp quyền camera rồi thử lại.');
    }
  };
  const toggleCamera = () => {
    const localVideoTrack = localRef.current?.getVideoTracks().find(track => track.readyState !== 'ended');
    if (!localVideoTrack) {
      void enableCameraDuringAudioCall();
      return;
    }
    const next = !cameraEnabled;
    localRef.current?.getVideoTracks().forEach(track => { track.enabled = next; });
    setCameraEnabled(next);
    if (current.current) emitSignal(current.current, {kind: 'camera', video: next});
  };
  const switchCamera = () => {
    localRef.current?.getVideoTracks().forEach(track => (track as any)._switchCamera?.());
  };
  const participantName = (id: string) => call?.participants.find(item => item.id === id)?.name || 'Thành viên';
  const participantAvatar = (id: string, isSelf: boolean) => resolveAvatarUri(
    isSelf ? auth?.user?.avatar : call?.participants.find(item => item.id === id)?.avatar,
  );
  const participantMuted = (id: string) => Boolean(remoteMuted[id] ?? call?.participants.find(item => item.id === id)?.muted);
  const remoteAudioMuted = Boolean(!call?.group && call?.participants.some(item => item.id !== auth?.user?.username && participantMuted(item.id)));
  const audioPeer = call?.participants.find(item => item.id !== auth?.user?.username);
  const audioPeerAvatarUri = audioPeer?.avatar ? resolveAvatarUri(audioPeer.avatar) : undefined;
  const localHasVideoTrack = Boolean(local?.getVideoTracks?.().some(track => track.readyState !== 'ended'));
  const localCameraIsVisible = localHasVideoTrack && cameraEnabled;

  const statusText = call?.phase === 'incoming' ? `Cuộc gọi ${call.video ? 'video' : 'thoại'} đến` :
    call?.phase === 'ringing' ? (call.peerOnline === undefined ? 'Đang gọi…' : call.peerOnline ? 'Đang đổ chuông…' : 'Đang kết nối…') :
    call?.phase === 'connecting' ? 'Đang kết nối…' : 'Đang trò chuyện';
  const videoParticipants = call?.participants || [];
  const renderParticipantVideo = (participantId: string, name: string, group: boolean, groupSolo = false) => {
    const isSelf = participantId === auth?.user?.username;
    const stream = isSelf ? local : remoteStreams.find(item => item.id === participantId)?.stream;
    const avatarUri = participantAvatar(participantId, isSelf);
    const hasVideoTrack = Boolean(stream?.getVideoTracks?.().some(track => track.readyState !== 'ended'));
    const cameraOn = Boolean(stream && hasVideoTrack && (isSelf ? cameraEnabled : remoteCameraEnabled[participantId] !== false));
    return <View key={participantId} style={group ? groupSolo ? styles.groupSoloTile : styles.groupTile : styles.remoteTile}>
      {cameraOn && stream ? <RTCView streamURL={stream.toURL()} style={styles.remote} objectFit="cover" mirror={isSelf} /> :
        <View style={styles.participantPlaceholder}>
          <View style={styles.participantAvatar}>
            {avatarUri ? <Image source={{uri: avatarUri}} style={styles.participantAvatarImage} /> : <Text style={styles.participantAvatarText}>{(isSelf ? 'B' : name.trim().slice(0, 1)).toUpperCase()}</Text>}
          </View>
          <Text style={styles.placeholderName}>{isSelf ? 'Bạn' : name}</Text>
          {!stream && <Text style={styles.placeholderStatus}>{call?.phase === 'ringing' ? 'Đang chờ tham gia…' : 'Đang bật camera…'}</Text>}
          {!!stream && !isSelf && remoteCameraEnabled[participantId] === false && <Text style={styles.placeholderStatus}>Đã tắt camera</Text>}
        </View>}
      {!isSelf && participantMuted(participantId) && <View style={styles.mutedBadge}><Icon name="microphone-slash" size={13} color="#fff" /><Text style={styles.mutedBadgeText}>Tắt mic</Text></View>}
      {group && <Text numberOfLines={1} style={styles.tileName}>{isSelf ? 'Bạn' : name}</Text>}
    </View>;
  };

  return <CallContext.Provider value={start}>
    {children}
    {!call?.video && remoteStreams.map(item => <RTCView key={`audio-${item.id}`} streamURL={item.stream.toURL()} style={styles.hiddenAudio} />)}
    <Modal visible={!!call} animationType="fade" onRequestClose={() => finish(call?.phase === 'incoming' && !call.joined ? 'decline' : 'end')}>
      <View style={styles.screen}>
        <View style={styles.callHeader}>
          <View style={styles.callHeaderCopy}>
            <Text numberOfLines={1} style={styles.name}>{call?.group ? call.peer : call?.peer}</Text>
            <Text style={styles.status}>{statusText}</Text>
          </View>
          <View style={[styles.connectionDot, call?.phase === 'connected' && styles.connectionDotActive]} />
        </View>
        {call?.group && <>
          <Text style={styles.participantCount}>{call.participants.length} người tham gia</Text>
          <View style={styles.participantStrip}>
            {call.participants.slice(0, 5).map(item => <View key={item.id} style={styles.participantPill}>
              <View style={styles.participantInitialWrap}>
                {item.avatar ? <Image source={{uri: resolveAvatarUri(item.avatar)}} style={styles.participantInitialImage} /> : <Text style={styles.participantInitial}>{item.name.trim().slice(0, 1).toUpperCase()}</Text>}
                {participantMuted(item.id) && <View style={styles.participantMutedIcon}><Icon name="microphone-slash" size={9} color="#fff" /></View>}
              </View>
              <Text numberOfLines={1} style={styles.participantName}>{item.id === auth?.user?.username ? 'Bạn' : item.name}</Text>
            </View>)}
            {call.participants.length > 5 && <Text style={styles.moreParticipants}>+{call.participants.length - 5}</Text>}
          </View>
        </>}
        {call?.video && <View style={[styles.videoArea, call.group && styles.groupVideoArea]}>
          {call.group ? videoParticipants.map(participant => renderParticipantVideo(participant.id, participant.name, true, videoParticipants.length === 1)) :
            remoteStreams.length ? <>
              {remoteStreams.slice(0, 1).map(item => renderParticipantVideo(item.id, participantName(item.id), false))}
              {local && <View style={styles.localTile}>
                {localCameraIsVisible ? <RTCView streamURL={local.toURL()} style={styles.remote} objectFit="cover" mirror /> : <View style={styles.cameraOff}>
                  {participantAvatar(auth?.user?.username || '', true)
                    ? <Image source={{uri: participantAvatar(auth?.user?.username || '', true)}} style={styles.cameraOffAvatar} />
                    : <Icon name="user" size={24} color="#dbe5ef" />}
                </View>}
                <Text style={styles.localLabel}>Bạn</Text>
              </View>}
            </> : renderParticipantVideo(auth?.user?.username || 'self', 'Bạn', false)}
        </View>}
        {!call?.video && <View style={styles.audioStage}>
          <View style={styles.audioAvatarWrap}>
            <View style={styles.audioAvatar}>
              {audioPeerAvatarUri ? <Image source={{uri: audioPeerAvatarUri}} style={styles.audioAvatarImage} /> : <Icon name="user" size={42} color="#dcecff" />}
            </View>
            {remoteAudioMuted && <View style={styles.audioMuteBadge}><Icon name="microphone-slash" size={15} color="#fff" /></View>}
          </View>
          <Text style={styles.audioPeer}>{call?.peer}</Text>
          <Text style={styles.audioHint}>{call?.phase === 'connected' ? 'Cuộc gọi thoại đang diễn ra' : statusText}</Text>
        </View>}
        <View style={styles.controls}>
          {call?.phase === 'incoming' && !call.joined ? <>
            <TouchableOpacity accessibilityLabel="Từ chối cuộc gọi" style={[styles.action, styles.end]} onPress={() => finish('decline')}><Icon name="phone" size={25} color="#fff" /><Text style={styles.label}>Từ chối</Text></TouchableOpacity>
            <TouchableOpacity accessibilityLabel="Nhận cuộc gọi" style={[styles.action, styles.accept]} onPress={accept}><Icon name="phone" size={25} color="#fff" /><Text style={styles.label}>Nhận</Text></TouchableOpacity>
          </> : <>
            {local && <TouchableOpacity accessibilityLabel={muted ? 'Bật micro' : 'Tắt micro'} style={[styles.action, styles.secondary]} onPress={toggleMute}><Icon name={muted ? 'microphone-slash' : 'microphone'} size={25} color="#fff" /><Text style={styles.label}>{muted ? 'Bật micro' : 'Tắt micro'}</Text></TouchableOpacity>}
            {local && <TouchableOpacity accessibilityLabel={speakerOn ? 'Tắt loa ngoài' : 'Bật loa ngoài'} style={[styles.action, styles.secondary]} onPress={toggleSpeaker}><Icon name={speakerOn ? 'volume-up' : 'volume-off'} size={23} color="#fff" /><Text style={styles.label}>{speakerOn ? 'Tắt loa' : 'Mở loa'}</Text></TouchableOpacity>}
            {local && <TouchableOpacity accessibilityLabel={localCameraIsVisible ? 'Tắt camera' : 'Mở camera'} style={[styles.action, styles.secondary]} onPress={toggleCamera}><Icon name={localCameraIsVisible ? 'video-camera' : 'ban'} size={23} color="#fff" /><Text style={styles.label}>{localCameraIsVisible ? 'Tắt camera' : 'Mở camera'}</Text></TouchableOpacity>}
            {local && localHasVideoTrack && <TouchableOpacity accessibilityLabel="Đổi camera" style={[styles.action, styles.secondary]} onPress={switchCamera}><Icon name="refresh" size={23} color="#fff" /><Text style={styles.label}>Đổi camera</Text></TouchableOpacity>}
            <TouchableOpacity accessibilityLabel="Kết thúc cuộc gọi" style={[styles.action, styles.end]} onPress={() => finish()}><Icon name="phone" size={25} color="#fff" /><Text style={styles.label}>Kết thúc</Text></TouchableOpacity>
          </>}
        </View>
      </View>
    </Modal>
  </CallContext.Provider>;
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#0b1015', paddingTop: 52},
  callHeader: {height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20},
  callHeaderCopy: {flex: 1},
  name: {fontSize: 19, fontWeight: '700', color: '#fff'},
  status: {fontSize: 13, color: '#c2d4e6', marginTop: 4},
  connectionDot: {width: 9, height: 9, borderRadius: 5, backgroundColor: '#e5a53a', marginLeft: 12},
  connectionDotActive: {backgroundColor: '#3bd38b'},
  participantCount: {fontSize: 13, color: '#c2d4e6', marginTop: 6},
  participantStrip: {height: 58, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, marginTop: 6},
  participantPill: {flexDirection: 'row', alignItems: 'center', maxWidth: 118, marginRight: 7, borderRadius: 18, paddingVertical: 5, paddingHorizontal: 8, backgroundColor: '#1b2630'},
  participantInitialWrap: {position: 'relative'},
  participantInitial: {width: 24, height: 24, borderRadius: 12, overflow: 'hidden', textAlign: 'center', textAlignVertical: 'center', color: '#fff', backgroundColor: '#2878d0', fontSize: 13, fontWeight: '700'},
  participantInitialImage: {width: 24, height: 24, borderRadius: 12, backgroundColor: '#2878d0'},
  participantMutedIcon: {position: 'absolute', right: -3, bottom: -2, width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#df424c', borderWidth: 1, borderColor: '#1b2630'},
  participantName: {color: '#eef3f8', fontSize: 12, marginLeft: 6, maxWidth: 74},
  moreParticipants: {color: '#b9c4ce', fontSize: 12, paddingHorizontal: 4},
  videoArea: {flex: 1, alignSelf: 'stretch', marginTop: 8, backgroundColor: '#101820', overflow: 'hidden'},
  groupVideoArea: {flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', justifyContent: 'center', padding: 6},
  remoteTile: {flex: 1},
  groupTile: {width: '48%', height: '46%', margin: '1%', backgroundColor: '#20384e', borderRadius: 14, overflow: 'hidden'},
  groupSoloTile: {width: '94%', height: '82%', margin: '1%', backgroundColor: '#20384e', borderRadius: 16, overflow: 'hidden'},
  remote: {flex: 1},
  localTile: {position: 'absolute', right: 14, top: 14, width: 104, height: 146, backgroundColor: '#293e52', borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: '#ffffff55'},
  localLabel: {position: 'absolute', left: 8, bottom: 7, color: '#fff', fontSize: 11, backgroundColor: '#0008', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 8},
  participantPlaceholder: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#17232e'},
  participantAvatar: {width: 66, height: 66, borderRadius: 33, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2c77c7', overflow: 'hidden'},
  participantAvatarImage: {width: 66, height: 66},
  participantAvatarText: {fontSize: 26, color: '#fff', fontWeight: '700'},
  placeholderName: {fontSize: 14, fontWeight: '600', color: '#fff', marginTop: 12},
  placeholderStatus: {fontSize: 11, color: '#aebdca', marginTop: 5},
  tileName: {position: 'absolute', left: 8, bottom: 6, color: '#fff', fontSize: 12, backgroundColor: '#0008', paddingHorizontal: 5, borderRadius: 4},
  mutedBadge: {position: 'absolute', top: 10, right: 10, flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: '#202a34dd'},
  mutedBadgeText: {fontSize: 10, color: '#fff', marginLeft: 5, fontWeight: '600'},
  cameraOff: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#35434f'},
  cameraOffAvatar: {width: 84, height: 84, borderRadius: 42},
  hiddenAudio: {position: 'absolute', width: 1, height: 1, opacity: 0},
  audioStage: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  audioAvatarWrap: {position: 'relative'},
  audioAvatar: {width: 118, height: 118, borderRadius: 59, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2878d0', borderWidth: 5, borderColor: '#ffffff22', overflow: 'hidden'},
  audioAvatarImage: {width: 118, height: 118},
  audioMuteBadge: {position: 'absolute', right: -2, bottom: 2, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#dd3d46', borderWidth: 2, borderColor: '#0b1015'},
  audioPeer: {fontSize: 22, color: '#fff', fontWeight: '700', marginTop: 22},
  audioHint: {fontSize: 13, color: '#c2d4e6', marginTop: 8},
  controls: {minHeight: 142, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, paddingBottom: 26, paddingTop: 12},
  action: {width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', marginHorizontal: 5},
  end: {backgroundColor: '#e74747'}, accept: {backgroundColor: '#26a869'}, secondary: {backgroundColor: '#526b82'}, label: {fontSize: 11, color: '#fff', marginTop: 3},
});
