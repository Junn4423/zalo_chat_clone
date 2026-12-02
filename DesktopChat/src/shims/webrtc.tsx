import React, {useEffect, useRef} from 'react';
import {View} from 'react-native-web';
import {registerCallOutputElement} from './callAudio';

declare global {
  interface MediaStream { toURL: () => string; }
}

const streams = new Map<string, MediaStream>();
const Stream = window.MediaStream;
if (Stream && !(Stream.prototype as any).toURL) {
  Object.defineProperty(Stream.prototype, 'toURL', {value(this: MediaStream) { streams.set(this.id, this); return `stream://${this.id}`; }});
}

export const mediaDevices = navigator.mediaDevices;
export const MediaStream = window.MediaStream;
export const RTCPeerConnection = window.RTCPeerConnection;
export const RTCIceCandidate = window.RTCIceCandidate;
export const RTCSessionDescription = window.RTCSessionDescription;
export function RTCView({streamURL, style, objectFit, mirror, ...props}: any) {
  const ref = useRef<HTMLVideoElement>(null);
  const stream = streams.get(String(streamURL || '').replace('stream://', ''));
  useEffect(() => { if (ref.current && stream) ref.current.srcObject = stream; }, [stream]);
  useEffect(() => ref.current ? registerCallOutputElement(ref.current) : undefined, []);
  return <View style={[{overflow: 'hidden'}, style]} {...props}>
    <video ref={ref} autoPlay playsInline muted={mirror} style={{width: '100%', height: '100%', objectFit: objectFit === 'contain' ? 'contain' : 'cover', transform: mirror ? 'scaleX(-1)' : undefined}} />
  </View>;
}
