import React from 'react';

export default function Video({source, src, style, controls = true, resizeMode, onLoad, onEnd, onError, paused, repeat, ...props}: any) {
  const url = src || source?.uri || source;
  return <video src={url} style={[{objectFit: resizeMode === 'contain' ? 'contain' : 'cover'}, style]} controls={controls} autoPlay={!paused} loop={repeat} playsInline onLoadedMetadata={onLoad} onEnded={onEnd} onError={onError} {...props} />;
}
