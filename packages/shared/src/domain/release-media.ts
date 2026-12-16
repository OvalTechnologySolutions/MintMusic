export const mediaProviders = {
  youtubeUrl: { label: 'YouTube', hosts: ['youtube.com', 'youtu.be'] },
  spotifyUrl: { label: 'Spotify', hosts: ['open.spotify.com', 'spotify.link', 'spotify.app.link'] },
  soundcloudUrl: { label: 'SoundCloud', hosts: ['soundcloud.com'] },
  appleMusicUrl: { label: 'Apple Music', hosts: ['music.apple.com'] },
} as const;

export type ProviderKey = keyof typeof mediaProviders;
export const providerKeys = Object.keys(mediaProviders) as ProviderKey[];
export type ReleaseMedia = Partial<Record<ProviderKey | 'videoUrl', string | null>>;
export const uploadLimits = { cover: 10 * 1024 * 1024, video: 100 * 1024 * 1024 };
export const localAudioLimit = 200 * 1024 * 1024;

export function validMediaLink(provider: ProviderKey, value: string) {
  try {
    const url = new URL(value);
    return value.length <= 2048 && url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      url.pathname.length > 1 && mediaProviders[provider].hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host));
  } catch {
    return false;
  }
}
