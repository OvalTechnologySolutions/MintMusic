import type { CSSProperties } from 'react';
import Image from 'next/image';
import { MintMusicMark } from './MintMusicMark';

/**
 * MintMusicLogo — the horizontal lockup: vinyl mark + lowercase wordmark.
 * `mint` renders in mint green; `music` renders near-white on dark surfaces
 * and near-black on light surfaces. Never distort or recolor arbitrarily.
 */
export function MintMusicLogo({
  size = 28,
  variant = 'dark',
  showMark = true,
  className,
  style,
}: {
  size?: number;
  variant?: 'dark' | 'light';
  showMark?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const width = Math.round(size * 3.55);
  return <span className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: size * .17, ...style }}>
    {showMark && <MintMusicMark size={size} title="" />}
    <Image loading="eager" unoptimized src={`/brand/wordmark-core-${variant}.png`} alt="mintmusic"
      width={width} height={Math.round(width * 166 / 1037)} style={{ height: 'auto' }} />
  </span>;
}
