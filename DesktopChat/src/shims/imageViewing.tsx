import React from 'react';
import {createPortal} from 'react-dom';

export default function ImageViewing({images = [], imageIndex = 0, visible, onRequestClose}: any) {
  if (!visible || !images.length) return null;
  const image = images[Math.min(imageIndex, images.length - 1)];
  return createPortal(<div className="dc-image-viewer" onClick={onRequestClose} role="presentation">
    <button className="dc-image-close" onClick={onRequestClose} aria-label="Đóng ảnh">×</button>
    <img src={image.uri} alt="Ảnh đã gửi" onClick={event => event.stopPropagation()} />
  </div>, document.body);
}
