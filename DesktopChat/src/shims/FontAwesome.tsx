import React from 'react';
import glyphs from 'react-native-vector-icons/glyphmaps/FontAwesome.json';

type Props = {name: string; size?: number; color?: string; style?: React.CSSProperties; accessibilityLabel?: string};
export default function FontAwesome({name, size = 16, color = 'currentColor', style, accessibilityLabel}: Props) {
  const glyph = (glyphs as Record<string, number>)[name];
  if (typeof glyph !== 'number') return <span aria-label={accessibilityLabel} style={{display: 'inline-block', width: size, color, fontSize: size, textAlign: 'center', ...style}}>•</span>;
  return <span aria-label={accessibilityLabel} role={accessibilityLabel ? 'img' : undefined} style={{display: 'inline-block', width: size, color, fontFamily: 'SOFFontAwesome', fontSize: size, lineHeight: 1, textAlign: 'center', ...style}}>{String.fromCodePoint(glyph)}</span>;
}
