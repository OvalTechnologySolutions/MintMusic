'use client';

import { mediaProviders, providerKeys, validMediaLink, type ReleaseMedia } from '@mintmusic/shared';

function youtubeId(link: string) {
  const url = new URL(link);
  const parts = url.pathname.split('/');
  const value = url.hostname === 'youtu.be' ? parts[1] :
    ['shorts', 'embed', 'live'].includes(parts[1]) ? parts[2] : url.searchParams.get('v');
  return value && /^[\w-]{11}$/.test(value) ? value : null;
}

export function ReleaseExtras({ media, stop }: { media: ReleaseMedia; stop: () => void }) {
  const links = providerKeys.filter(key => media[key] && validMediaLink(key, media[key]!));
  if (!links.length && !media.videoUrl) return null;
  const youtube = links.includes('youtubeUrl') ? youtubeId(media.youtubeUrl!) : null;
  return <details className="release-extras">
    <summary>{media.videoUrl || youtube ? 'Watch & listen' : 'Streaming links'}</summary>
    {media.videoUrl && <video src={media.videoUrl} controls playsInline preload="none" onPlay={stop} aria-label="Music video" />}
    {youtube && <iframe title="YouTube music video" loading="lazy" allowFullScreen
      src={'https://www.youtube-nocookie.com/embed/' + youtube} />}
    <div className="alpha-row">{links.map(key =>
      <a key={key} href={media[key]!} target="_blank" rel="noopener noreferrer">{mediaProviders[key].label} ↗</a>)}</div>
  </details>;
}
