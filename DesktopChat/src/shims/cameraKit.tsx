import React, {useEffect, useRef} from 'react';
import jsQR from 'jsqr';

export function Camera({style, onReadCode, onError, scanBarcode}: any) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!scanBarcode || !navigator.mediaDevices?.getUserMedia) return;
    let active = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}});
        if (!active) { stream.getTracks().forEach(track => track.stop()); return; }
        if (video.current) video.current.srcObject = stream;
        const detector = 'BarcodeDetector' in window ? new (window as any).BarcodeDetector({formats: ['qr_code']}) : null;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', {willReadFrequently: true});
        const scan = async () => {
          if (!active || !video.current || video.current.readyState < 2) { timer = setTimeout(scan, 500); return; }
          try {
            let value: string | undefined;
            if (detector) {
              const codes = await detector.detect(video.current);
              value = codes?.[0]?.rawValue;
            } else if (context && video.current.videoWidth > 0 && video.current.videoHeight > 0) {
              canvas.width = video.current.videoWidth;
              canvas.height = video.current.videoHeight;
              context.drawImage(video.current, 0, 0, canvas.width, canvas.height);
              const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
              value = jsQR(pixels.data, pixels.width, pixels.height, {inversionAttempts: 'dontInvert'})?.data;
            }
            if (value) onReadCode?.({nativeEvent: {codeStringValue: value}});
          } catch (error) { onError?.(error); }
          if (active) timer = setTimeout(scan, 500);
        };
        void scan();
      } catch (error) { onError?.(error); }
    };
    void read();
    return () => { active = false; if (timer) clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); };
  }, [scanBarcode, onReadCode, onError]);
  return <video ref={video} autoPlay playsInline style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', ...(style || {})}} />;
}
