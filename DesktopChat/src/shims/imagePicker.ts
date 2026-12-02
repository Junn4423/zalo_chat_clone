import {rememberPickedFile} from './mediaRegistry';

export type Asset = {uri?: string; fileName?: string; type?: string; fileSize?: number; base64?: string; [key: string]: any};
type Options = {mediaType?: string; selectionLimit?: number; includeBase64?: boolean; [key: string]: any};
function chooseFiles(options: Options, capture = false): Promise<{didCancel?: boolean; assets?: Asset[]; errorCode?: string; errorMessage?: string}> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = options.mediaType === 'photo' ? 'image/*' : options.mediaType === 'video' ? 'video/*' : 'image/*,video/*';
    input.multiple = (options.selectionLimit || 1) !== 1;
    if (capture) input.capture = 'environment';
    input.onchange = async () => {
      const selected = Array.from(input.files || []).slice(0, Math.max(1, options.selectionLimit || 1));
      if (!selected.length) { resolve({didCancel: true}); return; }
      const assets = await Promise.all(selected.map(async file => {
        const uri = URL.createObjectURL(file);
        rememberPickedFile(uri, file);
        const asset: Asset = {uri, fileName: file.name, type: file.type || 'application/octet-stream', fileSize: file.size};
        if (options.includeBase64) asset.base64 = await new Promise<string>(done => { const reader = new FileReader(); reader.onload = () => done(String(reader.result).split(',')[1] || ''); reader.readAsDataURL(file); });
        return asset;
      }));
      resolve({assets});
    };
    input.oncancel = () => resolve({didCancel: true});
    input.click();
  });
}
export function launchImageLibrary(options: Options, callback?: (response: any) => void) {
  const result = chooseFiles(options);
  if (callback) void result.then(callback);
  return result;
}
export function launchCamera(options: Options, callback?: (response: any) => void) {
  const result = captureFromCamera(options);
  if (callback) void result.then(callback);
  return result;
}

function captureFromCamera(options: Options): Promise<{didCancel?: boolean; assets?: Asset[]; errorCode?: string; errorMessage?: string}> {
  return new Promise(resolve => {
    let settled = false;
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let recordingChunks: BlobPart[] = [];
    let recording = false;
    const videoMode = options.mediaType === 'video';
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {position: 'fixed', inset: '0', zIndex: '99999', background: '#101820', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '24px', gap: '20px', fontFamily: 'Segoe UI, Arial, sans-serif'});
    const title = document.createElement('div');
    title.textContent = videoMode ? 'Quay video' : 'Chụp ảnh';
    Object.assign(title.style, {color: '#fff', fontSize: '18px', fontWeight: '600'});
    const preview = document.createElement('video');
    preview.autoplay = true;
    preview.playsInline = true;
    preview.muted = true;
    Object.assign(preview.style, {width: 'min(100%, 960px)', maxHeight: '70vh', objectFit: 'contain', borderRadius: '16px', background: '#000'});
    const controls = document.createElement('div');
    Object.assign(controls.style, {display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px'});
    const button = (label: string, primary = false) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = label;
      Object.assign(element.style, {border: '0', borderRadius: '12px', padding: '12px 22px', color: primary ? '#fff' : '#d6e2f0', background: primary ? '#087bfa' : '#263544', fontSize: '14px', fontWeight: '600', cursor: 'pointer'});
      return element;
    };
    const captureButton = button(videoMode ? 'Bắt đầu quay' : 'Chụp ảnh', true);
    const cancelButton = button('Hủy');
    controls.append(captureButton, cancelButton);
    overlay.append(title, preview, controls);
    document.body.append(overlay);

    const finish = (result: {didCancel?: boolean; assets?: Asset[]; errorCode?: string; errorMessage?: string}) => {
      if (settled) return;
      settled = true;
      stream?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
      overlay.remove();
      resolve(result);
    };
    const emitAsset = async (blob: Blob, suffix: string) => {
      const extension = blob.type.includes('webm') ? 'webm' : blob.type.includes('png') ? 'png' : blob.type.includes('mp4') ? 'mp4' : 'jpg';
      const file = new File([blob], `camera-${Date.now()}.${extension}`, {type: blob.type || 'application/octet-stream'});
      const uri = URL.createObjectURL(file);
      rememberPickedFile(uri, file);
      const asset: Asset = {uri, fileName: file.name, type: file.type || 'application/octet-stream', fileSize: file.size};
      if (options.includeBase64) asset.base64 = await new Promise<string>(done => { const reader = new FileReader(); reader.onload = () => done(String(reader.result).split(',')[1] || ''); reader.readAsDataURL(file); });
      finish({assets: [asset]});
    };

    captureButton.onclick = () => {
      if (videoMode) {
        if (recording && recorder?.state === 'recording') { recorder.stop(); return; }
        if (typeof MediaRecorder === 'undefined' || !stream) { finish({errorCode: 'camera_unavailable', errorMessage: 'Thiết bị này không hỗ trợ quay video.'}); return; }
        recordingChunks = [];
        try {
          recorder = new MediaRecorder(stream);
          recorder.ondataavailable = event => { if (event.data.size) recordingChunks.push(event.data); };
          recorder.onstop = () => void emitAsset(new Blob(recordingChunks, {type: recorder?.mimeType || 'video/webm'}), 'video');
          recorder.start();
          recording = true;
          captureButton.textContent = 'Dừng quay';
          captureButton.style.background = '#dc3545';
        } catch (error: any) { finish({errorCode: 'camera_unavailable', errorMessage: error?.message || 'Không thể bắt đầu quay video.'}); }
        return;
      }
      if (!preview.videoWidth || !preview.videoHeight) { finish({errorCode: 'camera_unavailable', errorMessage: 'Camera chưa sẵn sàng.'}); return; }
      const canvas = document.createElement('canvas');
      canvas.width = preview.videoWidth;
      canvas.height = preview.videoHeight;
      const context = canvas.getContext('2d');
      if (!context) { finish({errorCode: 'camera_unavailable', errorMessage: 'Không thể chụp ảnh từ camera.'}); return; }
      context.drawImage(preview, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => blob ? void emitAsset(blob, 'photo') : finish({errorCode: 'camera_unavailable', errorMessage: 'Không thể tạo ảnh.'}), 'image/jpeg', 0.9);
    };
    cancelButton.onclick = () => finish({didCancel: true});

    void navigator.mediaDevices?.getUserMedia({video: {facingMode: 'environment'}, audio: videoMode}).then(value => {
      if (settled) { value.getTracks().forEach(track => track.stop()); return; }
      stream = value;
      preview.srcObject = value;
    }).catch((error: any) => finish({errorCode: 'camera_unavailable', errorMessage: error?.message || 'Không thể truy cập camera.'}));
    if (!navigator.mediaDevices?.getUserMedia) finish({errorCode: 'camera_unavailable', errorMessage: 'Thiết bị này không hỗ trợ camera trong ứng dụng.'});
  });
}
