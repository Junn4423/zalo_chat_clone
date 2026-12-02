import React from 'react';

export default function Video({source, src, style, controls = true, resizeMode, onLoad, onEnd, onError, paused, repeat, ...props}: any) {
  const url = src || source?.uri || source;
  const flattenStyle = (value: any): Record<string, unknown> => {
    if (Array.isArray(value)) return Object.assign({}, ...value.map(flattenStyle));
    return value && typeof value === 'object' ? value : {};
  };
  const videoStyle = {
    objectFit: resizeMode === 'contain' ? 'contain' : 'cover',
    ...flattenStyle(style),
  };

  return <video src={url} style={videoStyle} controls={controls} autoPlay={!paused} loop={repeat} playsInline onLoadedMetadata={onLoad} onEnded={onEnd} onError={onError} {...props} />;
}
