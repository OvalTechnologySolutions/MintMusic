'use client';

import Image from 'next/image';
import { useState } from 'react';

export function CoverArt({ releaseId, coverUrl }: { releaseId: string; coverUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  let seed = 2166136261;
  for (const character of releaseId) {
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  return <>
    <span className={"cover-print print-" + seed % 4} style={{ filter: 'hue-rotate(' + seed % 360 + 'deg)' }} aria-hidden="true">
      <span style={{ transform: 'rotate(' + (seed >>> 8) % 140 + 'deg)' }} />
    </span>
    {coverUrl && coverUrl !== failedUrl && <Image key={coverUrl} src={coverUrl} alt="" fill unoptimized
      draggable={false} style={{ objectFit: 'cover', pointerEvents: 'none' }} onError={() => setFailedUrl(coverUrl)} />}
  </>;
}
