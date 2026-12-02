import jsQR from 'jsqr';

const MAX_IMAGE_DIMENSION = 2200;

export function decodeQrImage(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      try {
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d', {willReadFrequently: true});
        if (!context) throw new Error('Trình đọc ảnh không khởi tạo được.');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const result = jsQR(pixels.data, pixels.width, pixels.height, {inversionAttempts: 'attemptBoth'});
        if (!result?.data?.trim()) throw new Error('Ảnh không có mã QR đọc được. Hãy thử ảnh rõ hơn hoặc chụp lại mã QR.');
        resolve(result.data.trim());
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Định dạng ảnh này không được hỗ trợ.'));
    };
    image.src = objectUrl;
  });
}

export function pickAndDecodeQrImage(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    let settled = false;
    const settle = (value: string | null, error?: unknown) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('focus', onWindowFocus);
      if (error) reject(error);
      else resolve(value);
    };
    const onWindowFocus = () => {
      window.setTimeout(() => {
        if (!input.files?.length) settle(null);
      }, 250);
    };
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/bmp,image/svg+xml';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) { settle(null); return; }
      void decodeQrImage(file).then(value => settle(value), error => settle(null, error));
    };
    input.oncancel = () => settle(null);
    window.addEventListener('focus', onWindowFocus, {once: true});
    input.click();
  });
}
