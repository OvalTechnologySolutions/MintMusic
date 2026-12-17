import type { CSSProperties } from 'react';

import Image from 'next/image';

export function MintMusicMark({
  size = 40,
  className,
  style,
  title = 'MintMusic',
}: {
  size?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
}) {
  return <Image loading="eager" src="/brand/disc-core.png" alt={title} unoptimized width={size} height={size}
    className={className} style={style} />;
}
